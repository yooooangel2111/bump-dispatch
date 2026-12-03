import { createServer } from 'node:http';
import { readFileSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { openDatabase, transaction } from './db.js';
import { authenticate,checkCsrf,login,sessionCookie,SESSION_TTL,COOKIE } from './auth.js';
import { openPresentationDatabase,getPresentation,controlPresentation } from './presentation.js';
import { ApiError, BLE_CONTRACT, getState, listEvents, reserveDevices, transitionDevice,
  recordManualLocation, resetDemo } from './service.js';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)),'..');
const MAX_BODY = 16 * 1024;
const VERSION=JSON.parse(readFileSync(resolve(ROOT,'package.json'),'utf8')).version;

function json(res, status, value) {
  res.writeHead(status, {'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store'});
  res.end(JSON.stringify(value));
}

async function readBody(req) {
  if (req.headers['content-type']?.split(';')[0].trim() !== 'application/json')
    throw new ApiError(415,'JSON_REQUIRED','請使用 application/json。');
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > MAX_BODY) throw new ApiError(413,'BODY_TOO_LARGE','請求內容過大。');
    chunks.push(chunk);
  }
  try {
    const body = JSON.parse(Buffer.concat(chunks).toString('utf8'));
    if (body === null || Array.isArray(body) || typeof body !== 'object') throw new Error();
    return body;
  } catch { throw new ApiError(400,'INVALID_JSON','請提供有效的 JSON 物件。'); }
}

function demandFrom(url) {
  const mode = url.searchParams.get('crossOnly') ?? 'false';
  if (!['true','false'].includes(mode)) throw new ApiError(400,'INVALID_MODE','crossOnly 必須為 true 或 false。');
  return { target:url.searchParams.get('target') ?? 'A', qty:Number(url.searchParams.get('qty') ?? 1), crossOnly:mode === 'true' };
}

function pagination(url) {
  const before = url.searchParams.has('before') ? Number(url.searchParams.get('before')) : null;
  const limit = Number(url.searchParams.get('limit') ?? 200);
  if ((before !== null && (!Number.isSafeInteger(before)||before<1)) || !Number.isSafeInteger(limit)||limit<1||limit>200)
    throw new ApiError(400,'INVALID_PAGINATION','before 必須為正整數，limit 為 1 至 200。');
  return {before,limit};
}

export function createApp({ dbPath = resolve(ROOT,'data','pump-dispatch.sqlite'), now=Date.now, sessionTtlMs=SESSION_TTL, secureCookies=false, presentationMode=false } = {}) {
  if(!Number.isSafeInteger(sessionTtlMs)||sessionTtlMs<1000)throw new Error('sessionTtlMs 必須至少 1000');
  if(presentationMode&&dbPath!==':memory:'&&resolve(dbPath)===resolve(ROOT,'data','pump-dispatch.sqlite'))throw new Error('報告展示不可使用主資料庫。');
  const db = presentationMode?openPresentationDatabase(dbPath):openDatabase(dbPath);
  const cookieName=presentationMode?'pump_presentation_session':COOKIE;
  const authenticateRequest=req=>authenticate(db,req,now(),cookieName);
  const cookie=(token,ttl=sessionTtlMs)=>sessionCookie(token,ttl,secureCookies,cookieName);
  const loginAttempts=new Map();
  const staticFiles = {
    '/':['public/index.html','text/html; charset=utf-8'],
    '/index.html':['public/index.html','text/html; charset=utf-8'],
    '/pump-dispatch.html':['public/index.html','text/html; charset=utf-8'],
    '/app.js':['public/app.js','text/javascript; charset=utf-8'],
    '/presentation':['public/presentation.html','text/html; charset=utf-8'],
    '/presentation.js':['public/presentation.js','text/javascript; charset=utf-8'],
    '/presentation.css':['public/presentation.css','text/css; charset=utf-8']
  };
  const server = createServer(async(req,res)=>{
    res.setHeader('X-Content-Type-Options','nosniff');
    res.setHeader('Referrer-Policy','same-origin');
    res.setHeader('X-Frame-Options','DENY');
    try {
      const url = new URL(req.url,'http://localhost');
      const path = url.pathname;
      if (req.method === 'GET' && Object.hasOwn(staticFiles,path)) {
        const [file,type] = staticFiles[path];
        res.writeHead(200,{'Content-Type':type,'Cache-Control':'no-cache'});
        res.end(readFileSync(resolve(ROOT,file))); return;
      }
      if (req.method === 'GET' && path === '/favicon.ico') { res.writeHead(204); res.end(); return; }
      if (!path.startsWith('/api/')) throw new ApiError(404,'NOT_FOUND','找不到此頁面。');
      if (req.method === 'GET') {
        if (path === '/api/health') return json(res,200,{ok:true,database:'sqlite',isDemo:true,bleEnabled:false,authRequired:true,version:VERSION,presentationMode});
        const session=authenticateRequest(req);
        if (path === '/api/auth/session') return json(res,200,{user:session.user,csrfToken:session.csrfToken,expiresAt:session.expiresAt});
        if (path === '/api/state') return json(res,200,{...getState(db,demandFrom(url)),user:session.user,sessionExpiresAt:session.expiresAt,presentationMode});
        if (path === '/api/presentation'&&presentationMode) return json(res,200,{...getPresentation(db),user:session.user,sessionExpiresAt:session.expiresAt});
        if (path === '/api/recommendation') {
          const state = getState(db,demandFrom(url));
          return json(res,200,{...state.recommendation,revision:state.revision,
            selection:state.recommendation.ok ? state.recommendation.devices.map(id=>{
              const d=state.devices.find(x=>x.id===id); return {id,version:d.version};
            }) : []});
        }
        if (path === '/api/events') {
          const {before,limit} = pagination(url);
          const items = listEvents(db,before,limit);
          return json(res,200,{items,nextBefore:items.length===limit?items.at(-1).id:null});
        }
        if (path === '/api/reservations') {
          const {before,limit} = pagination(url);
          const result = transaction(db,()=>{
            // 使用持久化單號數字作游標，由新到舊讀取。
            const items = db.prepare(`SELECT *, CAST(substr(id,3) AS INTEGER) AS sequence FROM reservations
              WHERE (? IS NULL OR CAST(substr(id,3) AS INTEGER) < ?) ORDER BY sequence DESC LIMIT ?`)
              .all(before,before,limit).map(r=>({...r,creatorName:r.creator_name??'舊版紀錄',items:db.prepare('SELECT device_id AS deviceId,status,updated_at AS updatedAt FROM reservation_items WHERE reservation_id=? ORDER BY device_id').all(r.id)}));
            return {items,nextBefore:items.length===limit?items.at(-1).sequence:null};
          },'DEFERRED');
          return json(res,200,result);
        }
        if (path === '/api/ble/contract') return json(res,200,BLE_CONTRACT);
        throw new ApiError(404,'NOT_FOUND','找不到此 API。');
      }
      if (req.method !== 'POST') throw new ApiError(405,'METHOD_NOT_ALLOWED','此 API 不支援此方法。');
      // 同源 JSON 寫入；教學版本沒有開放跨來源寫入或 CORS。
      const origin = req.headers.origin;
      if (origin && origin !== `http://${req.headers.host}`)
        throw new ApiError(403,'ORIGIN_REJECTED','不接受跨來源寫入。');
      if(path==='/api/auth/login'){
        const body=await readBody(req),timestamp=now(),key=req.socket.remoteAddress;
        for(const [ip,entry] of loginAttempts)if(entry.until<=timestamp)loginAttempts.delete(ip);
        const entry=loginAttempts.get(key);
        if(entry?.count>=10)throw new ApiError(429,'LOGIN_RATE_LIMIT','登入失敗次數過多，請一分鐘後再試。');
        try{
          const result=await login(db,body,req,{now,ttl:sessionTtlMs,cookieName});
          loginAttempts.delete(key);
          res.setHeader('Set-Cookie',cookie(result.token));
          return json(res,200,{user:result.user,csrfToken:result.csrfToken,expiresAt:result.expiresAt});
        }catch(error){
          if(error.code==='INVALID_CREDENTIALS')loginAttempts.set(key,{count:(entry?.count||0)+1,until:entry?.until||timestamp+60_000});
          throw error;
        }
      }
      authenticateRequest(req);
      const body=await readBody(req);
      // 讀取 body 之後再次檢查，確保期間登出／過期的 session 不能繼續寫入。
      const session=authenticateRequest(req);checkCsrf(req,session);
      if(path==='/api/auth/logout'){
        db.prepare('DELETE FROM sessions WHERE token_hash=?').run(session.tokenHash);
        res.setHeader('Set-Cookie',cookie('',0));
        return json(res,200,{message:'已登出。'});
      }
      if (path === '/api/ble/observations')
        throw new ApiError(501,'BLE_NOT_IMPLEMENTED',BLE_CONTRACT.message);
      if (path === '/api/presentation/control'&&presentationMode) return json(res,200,controlPresentation(db,body,session.user));
      if (path === '/api/reservations') return json(res,201,reserveDevices(db,body,session.user));
      if (path === '/api/demo/reset') return json(res,200,resetDemo(db,body,session.user));
      const action = /^\/api\/devices\/([^/]+)\/actions\/([^/]+)$/.exec(path);
      if (action) return json(res,200,transitionDevice(db,decodeURIComponent(action[1]),action[2],body,session.user));
      const location = /^\/api\/devices\/([^/]+)\/manual-location$/.exec(path);
      if (location) return json(res,201,recordManualLocation(db,decodeURIComponent(location[1]),body,session.user));
      throw new ApiError(404,'NOT_FOUND','找不到此 API。');
    } catch (error) {
      if (res.destroyed || res.writableEnded) return;
      let status = error instanceof ApiError ? error.status : 500;
      let code = error instanceof ApiError ? error.code : 'INTERNAL_ERROR';
      let message = error instanceof ApiError ? error.message : '伺服器處理失敗，請稍後再試。';
      if (error.errcode === 5 || error.errcode === 6) {
        status=503; code='DATABASE_BUSY'; message='資料庫忙碌，請稍後重新整理並重試。';
      }
      if (status === 500) console.error(error);
      if(code==='AUTH_REQUIRED')res.setHeader('Set-Cookie',cookie('',0));
      json(res,status,{error:{code,message}});
    }
  });
  server.requestTimeout = 15_000;
  server.headersTimeout = 10_000;
  return { server, db, dbPath };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const port = Number(process.env.PORT ?? 3000), host = process.env.HOST ?? '127.0.0.1';
  if (!Number.isInteger(port)||port<1||port>65535) throw new Error('PORT 必須是 1 至 65535。');
  const app = createApp({ dbPath:process.env.DB_PATH || resolve(ROOT,'data','pump-dispatch.sqlite'),secureCookies:process.env.COOKIE_SECURE==='1' });
  app.server.on('error',error=>{ console.error(`無法啟動：${error.message}`); app.db.close(); process.exitCode=1; });
  app.server.listen(port,host,()=>{
    console.log(`病房輸液幫浦調度台：http://${host}:${port}`);
    console.log(`SQLite：${resolve(app.dbPath)}\n教學展示資料；BLE 接收與定位尚未實作。`);
  });
  const shutdown = ()=>app.server.close(()=>{app.db.close();process.exitCode=0;});
  process.on('SIGINT',shutdown);
  process.on('SIGTERM',shutdown);
}
