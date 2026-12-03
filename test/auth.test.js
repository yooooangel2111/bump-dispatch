import test from 'node:test';
import assert from 'node:assert/strict';
import { httpApp,client,selected,version,memoryDb } from './helpers.js';
import { reserveDevices } from '../src/service.js';
import { verifyPassword } from '../src/auth.js';

async function demandFor(app,target='A'){
  const {body:r}=await app.request(`/api/recommendation?target=${target}&qty=1`);
  return {target,qty:1,crossOnly:false,devices:r.selection};
}
test('四個教學帳號皆可登入；錯誤密碼、未知及停用帳號均拒絕，資料庫只有獨立 salt 雜湊',async t=>{
  const app=await httpApp(t,':memory:',{login:false});
  for(const name of ['admin','nurse-a','nurse-b','nurse-c']){
    const result=await app.login(name);assert.equal(result.status,200);
    assert.equal(result.body.user.username,name);assert.ok(!('token' in result.body));
    assert.ok(!('password_hash' in result.body.user));
  }
  assert.equal((await app.login('admin','wrong')).status,401);
  assert.equal((await app.login('nobody','PumpDemo2026!')).body.error.code,'INVALID_CREDENTIALS');
  app.db.prepare("UPDATE users SET active=0 WHERE id='nurse-a'").run();
  assert.equal((await app.login('nurse-a')).status,401);
  const hashes=app.db.prepare('SELECT password_hash FROM users').all().map(x=>x.password_hash);
  assert.equal(new Set(hashes).size,4);
  assert.ok(hashes.every(h=>h.startsWith('scrypt$32768$8$3$')&&!h.includes('PumpDemo2026!')));
  assert.equal(await verifyPassword('wrong',hashes[0]),false);
});
test('Cookie 為 HttpOnly、SameSite；SQLite 不保存原始 session token；偽造及固定 session 均失效',async t=>{
  const app=await httpApp(t,':memory:',{login:false});
  const result=await app.login();assert.match(result.headers.get('set-cookie'),/HttpOnly/);assert.match(result.headers.get('set-cookie'),/SameSite=Strict/);
  const old=app.credentials.cookie,token=old.split('=')[1];
  const row=app.db.prepare('SELECT * FROM sessions').get();assert.notEqual(row.token_hash,token);assert.equal(row.token_hash.length,64);
  const fresh=await app.login();assert.equal(fresh.status,200);assert.notEqual(app.credentials.cookie,old);
  assert.equal((await app.request('/api/state',undefined,{headers:{Cookie:old}})).status,401);
  assert.equal((await app.request('/api/state',undefined,{headers:{Cookie:'pump_session='+ 'a'.repeat(43)}})).status,401);
});
test('登出後即使重送舊 Cookie 也不能讀取或寫入',async t=>{
  const app=await httpApp(t),cookie=app.credentials.cookie,csrf=app.credentials.csrfToken;
  assert.equal((await app.request('/api/auth/logout',{})).status,200);
  assert.equal(app.db.prepare('SELECT COUNT(*) AS n FROM sessions').get().n,0);
  assert.equal((await app.request('/api/state',undefined,{headers:{Cookie:cookie}})).status,401);
  assert.equal((await app.request('/api/demo/reset',{expectedRevision:0},{headers:{Cookie:cookie,'X-CSRF-Token':csrf}})).status,401);
});
test('伺服器 session 過期後拒絕讀寫，不依賴前端時鐘',async t=>{
  let time=Date.now();const app=await httpApp(t,':memory:',{server:{now:()=>time,sessionTtlMs:1000}});
  const cookie=app.credentials.cookie,csrf=app.credentials.csrfToken;
  time+=1001;
  assert.equal((await app.request('/api/auth/session')).status,401);
  assert.equal((await app.request('/api/reservations',{target:'A',qty:1,devices:[{id:'P07',version:0}]},{headers:{Cookie:cookie,'X-CSRF-Token':csrf}})).status,401);
  assert.equal(app.db.prepare('SELECT COUNT(*) AS n FROM reservations').get().n,0);
});
test('未登入者只能取得靜態登入畫面及健康狀態，所有資料與寫入 API 皆受保護',async t=>{
  const app=await httpApp(t,':memory:',{login:false});
  for(const path of ['/api/state','/api/recommendation','/api/events','/api/reservations','/api/ble/contract'])assert.equal((await app.request(path)).status,401,path);
  for(const path of ['/api/reservations','/api/demo/reset','/api/devices/P01/actions/return','/api/devices/P07/manual-location'])assert.equal((await app.request(path,{})).status,401,path);
  assert.equal((await app.request('/api/health')).status,200);
  assert.equal((await fetch(app.base+'/')).status,200);
});
test('護理人員可看全部病房，但不能以參數或偽造角色替別的病房預約',async t=>{
  const app=await httpApp(t,':memory:',{login:false});await app.login('nurse-a');
  const s=(await app.request('/api/state')).body;assert.equal(s.wards.length,3);
  const request=await demandFor(app,'B');
  assert.equal((await app.request('/api/reservations',{...request,role:'admin',user:{id:'admin'}})).status,403);
  assert.equal((await app.request('/api/reservations',await demandFor(app))).status,201);
  assert.equal(app.db.prepare('SELECT created_by,creator_name FROM reservations').get().created_by,'nurse-a');
});
test('護理人員僅可取件、取消及歸還自己病房的設備，歸還目的地可依實際流程選既有病房',async t=>{
  const app=await httpApp(t,':memory:',{login:false});await app.login('nurse-a');
  await app.request('/api/reservations',await demandFor(app));
  const b=client(app.base);await b.login('nurse-b');
  for(const action of ['pickup','cancel'])assert.equal((await b.request(`/api/devices/P07/actions/${action}`,{version:version(app.db,'P07')})).status,403);
  assert.equal((await app.request('/api/devices/P07/actions/pickup',{version:version(app.db,'P07')})).status,200);
  assert.equal((await b.request('/api/devices/P07/actions/return',{version:version(app.db,'P07'),ward:'B'})).status,403);
  assert.equal((await app.request('/api/devices/P07/actions/return',{version:version(app.db,'P07'),ward:'C'})).status,200);
});
test('護理人員可以取消所屬病房預約，不能歸還他病房原有借用',async t=>{
  const app=await httpApp(t,':memory:',{login:false});await app.login('nurse-a');
  await app.request('/api/reservations',await demandFor(app));
  assert.equal((await app.request('/api/devices/P07/actions/cancel',{version:version(app.db,'P07')})).status,200);
  assert.equal((await app.request('/api/devices/P05/actions/return',{version:0,ward:'A'})).status,403);
});
test('清潔、送修、維修完成、人工位置、重設僅管理員可操作',async t=>{
  const app=await httpApp(t,':memory:',{login:false});await app.login('nurse-c');
  for(const [path,body] of [
    ['/api/devices/P10/actions/clean',{version:0}],['/api/devices/P04/actions/torepair',{version:0}],
    ['/api/devices/P06/actions/fixed',{version:0}],['/api/devices/P07/manual-location',{version:0,area:'A 病房'}],
    ['/api/demo/reset',{expectedRevision:0}]
  ])assert.equal((await app.request(path,body)).status,403,path);
  assert.equal(app.db.prepare("SELECT value FROM metadata WHERE key='revision'").get().value,'0');
});
test('操作者與時間保存於每種業務事件，重設後帳號、歷史及建立者仍在',async t=>{
  const app=await httpApp(t,':memory:',{login:false});await app.login('nurse-a');
  await app.request('/api/reservations',await demandFor(app));
  await app.request('/api/devices/P07/actions/cancel',{version:version(app.db,'P07')});
  await app.request('/api/reservations',await demandFor(app));
  await app.request('/api/devices/P07/actions/pickup',{version:version(app.db,'P07')});
  await app.request('/api/devices/P07/actions/return',{version:version(app.db,'P07'),ward:'A'});
  await app.login('admin');
  for(const [id,action] of [['P07','clean'],['P04','torepair'],['P04','fixed']])await app.request(`/api/devices/${id}/actions/${action}`,{version:version(app.db,id)});
  await app.request('/api/devices/P07/manual-location',{version:version(app.db,'P07'),area:'A 病房'});
  const before=(await app.request('/api/state')).body;
  await app.request('/api/demo/reset',{expectedRevision:before.revision});
  const events=(await app.request('/api/events')).body.items;
  for(const kind of ['預約','取消','取件','歸還','清潔','維修','人工位置']){
    const e=events.find(e=>e.kind===kind);assert.ok(e?.actorId,kind);assert.ok(e.actorName);assert.ok(Number.isFinite(Date.parse(e.t)));
  }
  assert.equal(events[0].actorId,'admin');
  assert.equal(app.db.prepare('SELECT COUNT(*) AS n FROM users').get().n,4);
  assert.equal(app.db.prepare('SELECT COUNT(*) AS n FROM reservations').get().n,2);
  assert.ok(app.db.prepare('SELECT created_by FROM reservations').all().every(r=>r.created_by==='nurse-a'));
  assert.equal(app.db.prepare("SELECT actor_id FROM manual_locations WHERE source='manual'").get().actor_id,'admin');
});
test('CSRF 缺少或錯誤、跨來源均被拒絕；不會建立資料',async t=>{
  const app=await httpApp(t),input=await demandFor(app);
  assert.equal((await app.request('/api/reservations',input,{headers:{'X-CSRF-Token':''}})).status,403);
  assert.equal((await app.request('/api/reservations',input,{headers:{'X-CSRF-Token':'x'.repeat(43)}})).status,403);
  assert.equal((await app.request('/api/auth/login',{username:'admin',password:'PumpDemo2026!'},{headers:{Origin:'http://other.invalid'}})).status,403);
  assert.equal(app.db.prepare('SELECT COUNT(*) AS n FROM reservations').get().n,0);
});
test('session 存在期間停用或更換角色，下一個請求立即以資料庫權限處理',async t=>{
  const app=await httpApp(t);app.db.prepare("UPDATE users SET role='nurse',ward_id='A' WHERE id='admin'").run();
  assert.equal((await app.request('/api/demo/reset',{expectedRevision:0})).status,403);
  app.db.prepare("UPDATE users SET active=0 WHERE id='admin'").run();assert.equal((await app.request('/api/state')).status,401);
});
test('登入失敗達上限回 429，過窗口後可再登入；Secure Cookie 可設定',async t=>{
  let time=Date.now();const app=await httpApp(t,':memory:',{login:false,server:{now:()=>time,secureCookies:true}});
  for(let i=0;i<10;i++)assert.equal((await app.login('admin','bad')).status,401);
  assert.equal((await app.login()).status,429);time+=60_001;
  const result=await app.login();assert.equal(result.status,200);assert.match(result.headers.get('set-cookie'),/; Secure/);
});
test('直接呼叫業務函式也需要有效操作者，不能以空身分繞過權限',t=>{
  const db=memoryDb(t);assert.throws(()=>reserveDevices(db,selected(db)),e=>e.status===401);
  assert.throws(()=>reserveDevices(db,selected(db),{id:'nurse-b',role:'admin'}),e=>e.status===403);
});
