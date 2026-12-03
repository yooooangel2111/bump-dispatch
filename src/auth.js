import { randomBytes,createHash,scrypt,timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';
import { ApiError } from './errors.js';
import { DEMO_USERS } from './migrations.js';

const derive=promisify(scrypt);
export const COOKIE='pump_session';
export const SESSION_TTL=8*60*60*1000;
const tokenHash=token=>createHash('sha256').update(token).digest('hex');

export async function verifyPassword(password, encoded) {
  const [kind,n,r,p,salt,hex]=encoded.split('$');
  if(kind!=='scrypt'||n!=='32768'||r!=='8'||p!=='3'||!/^[a-f0-9]{32}$/.test(salt)||!/^[a-f0-9]{128}$/.test(hex))return false;
  const actual=await derive(password,salt,64,{N:Number(n),r:Number(r),p:Number(p),maxmem:64*1024*1024});
  return timingSafeEqual(actual,Buffer.from(hex,'hex'));
}
const publicUser=u=>({id:u.id,username:u.username,displayName:u.display_name,role:u.role,ward:u.ward_id,isDemo:!!u.is_demo});
export function sessionCookie(token, ttl=SESSION_TTL, secure=false, cookieName=COOKIE) {
  return `${cookieName}=${token}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${Math.max(0,Math.floor(ttl/1000))}${secure?'; Secure':''}`;
}
function cookieToken(req,cookieName=COOKIE) {
  const value=(req.headers.cookie||'').split(';').map(s=>s.trim()).find(s=>s.startsWith(cookieName+'='))?.slice(cookieName.length+1);
  return value&&/^[A-Za-z0-9_-]{43}$/.test(value)?value:null;
}
export function authenticate(db,req,now=Date.now(),cookieName=COOKIE) {
  const token=cookieToken(req,cookieName);
  const row=token?db.prepare(`SELECT s.token_hash,s.csrf_token,s.expires_at,u.* FROM sessions s JOIN users u ON u.id=s.user_id WHERE s.token_hash=? AND u.active=1 AND s.expires_at>?`).get(tokenHash(token),now):null;
  if(!row){
    if(token)db.prepare('DELETE FROM sessions WHERE token_hash=? AND expires_at<=?').run(tokenHash(token),now);
    throw new ApiError(401,'AUTH_REQUIRED','登入已失效，請重新登入。');
  }
  return {user:publicUser(row),csrfToken:row.csrf_token,expiresAt:row.expires_at,tokenHash:row.token_hash};
}
export function checkCsrf(req,session) {
  const supplied=req.headers['x-csrf-token'];
  if(typeof supplied!=='string'||!/^[A-Za-z0-9_-]{43}$/.test(supplied)||!timingSafeEqual(Buffer.from(supplied),Buffer.from(session.csrfToken)))
    throw new ApiError(403,'CSRF_REJECTED','操作驗證失敗，請重新整理後重試。');
}
export async function login(db,input,req,{now=Date.now,ttl=SESSION_TTL,cookieName=COOKIE}={}) {
  if(typeof input.username!=='string'||typeof input.password!=='string'||input.username.length>64||!input.username.length||input.password.length>256||!input.password.length)
    throw new ApiError(400,'INVALID_LOGIN','請輸入有效的帳號及密碼。');
  const user=db.prepare('SELECT * FROM users WHERE username=? AND active=1').get(input.username);
  const valid=await verifyPassword(input.password,user?.password_hash||DEMO_USERS[0][4]);
  // await 後重新讀取，避免驗證期間被停用的帳號仍取得 session。
  const current=user?db.prepare('SELECT * FROM users WHERE id=? AND active=1 AND password_hash=?').get(user.id,user.password_hash):null;
  if(!valid||!current)throw new ApiError(401,'INVALID_CREDENTIALS','帳號或密碼錯誤。');
  const timestamp=now(),token=randomBytes(32).toString('base64url'),csrfToken=randomBytes(32).toString('base64url');
  const previous=cookieToken(req,cookieName);
  if(previous)db.prepare('DELETE FROM sessions WHERE token_hash=?').run(tokenHash(previous));
  db.prepare('DELETE FROM sessions WHERE expires_at<=?').run(timestamp);
  db.prepare('INSERT INTO sessions VALUES (?,?,?,?,?)').run(tokenHash(token),user.id,csrfToken,timestamp,timestamp+ttl);
  return {token,user:publicUser(current),csrfToken,expiresAt:timestamp+ttl};
}
