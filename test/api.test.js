import test from 'node:test';
import assert from 'node:assert/strict';
import { httpApp, temporaryDb } from './helpers.js';

async function reserveInput(app){
  const {body:r}=await app.request('/api/recommendation?target=A&qty=1');
  return {target:'A',qty:1,crossOnly:false,devices:r.selection};
}
test('HTTP API：兩個瀏覽器同時預約／取件，一個成功另一個 409',async t=>{
  const app=await httpApp(t),input=await reserveInput(app);
  const reservations=await Promise.all([app.request('/api/reservations',input),app.request('/api/reservations',input)]);
  assert.deepEqual(reservations.map(r=>r.status).sort(),[201,409]);
  const {body:s}=await app.request('/api/state');
  const d=s.devices.find(x=>x.id==='P07');
  const pickups=await Promise.all([0,1].map(()=>app.request('/api/devices/P07/actions/pickup',{version:d.version})));
  assert.deepEqual(pickups.map(r=>r.status).sort(),[200,409]);
  const {body:history}=await app.request('/api/reservations');
  assert.equal(history.items.length,1);assert.equal(history.items[0].items[0].status,'inuse');
});
test('不同伺服器／瀏覽器讀相同檔案，刷新取得已提交資料，不用重啟',async t=>{
  const dbPath=temporaryDb(t);
  // 暫存目錄在所有連線關閉後再清理。
  const a=await httpApp(t,dbPath),b=await httpApp(t,dbPath);
  const input=await reserveInput(a);assert.equal((await a.request('/api/reservations',input)).status,201);
  const {body:s}=await b.request('/api/state');
  assert.equal(s.devices.find(d=>d.id==='P07').status,'reserved');
  assert.equal(s.revision,1);assert.deepEqual(s.recommendation.devices,['P08']);
});
test('HTTP 重新啟動後仍讀同一 SQLite 檔案，不會重新載入初始狀態',async t=>{
  const dbPath=temporaryDb(t),app=await httpApp(t,dbPath);
  await app.request('/api/reservations',await reserveInput(app));
  await app.close();
  const restarted=await httpApp(t,dbPath),{body:s}=await restarted.request('/api/state');
  assert.equal(s.devices.find(d=>d.id==='P07').status,'reserved');assert.equal(s.eventCount,2);
});
test('BLE 僅提供契約、接收回 501；人工 API 不得冒充 BLE',async t=>{
  const app=await httpApp(t);
  const contract=await app.request('/api/ble/contract');assert.equal(contract.status,200);assert.equal(contract.body.enabled,false);
  assert.equal((await app.request('/api/ble/observations',{deviceId:'P07',rssi:-50})).status,501);
  assert.equal((await app.request('/api/devices/P07/manual-location',{version:0,area:'A 病房',bleConfirmed:true})).status,400);
  const saved=await app.request('/api/devices/P07/manual-location',{version:0,area:'A 病房'});
  assert.equal(saved.status,201);assert.equal(saved.body.bleConfirmed,false);
  assert.equal(app.db.prepare('SELECT COUNT(*) AS n FROM ble_observations').get().n,0);
});
test('韌體預留的 Bearer 機器驗證不會繞過現有 session／CSRF，BLE 仍不接收資料',async t=>{
  const app=await httpApp(t);
  // 明確的拒絕測試夾具；只送到獨立記憶體資料庫的測試伺服器，不是實測觀測。
  const body={testFixture:true};
  const unauthenticated=await fetch(app.base+'/api/ble/observations',{
    method:'POST',headers:{'Content-Type':'application/json',Authorization:'Bearer TEST_ONLY_NOT_A_REAL_KEY'},body:JSON.stringify(body)
  });
  assert.equal(unauthenticated.status,401);
  const noCsrf=await fetch(app.base+'/api/ble/observations',{
    method:'POST',headers:{'Content-Type':'application/json',Cookie:app.credentials.cookie},body:JSON.stringify(body)
  });
  assert.equal(noCsrf.status,403);
  assert.equal((await app.request('/api/ble/observations',body)).status,501);
  assert.equal(app.db.prepare('SELECT COUNT(*) AS n FROM ble_observations').get().n,0);
  const {body:health}=await app.request('/api/health');assert.equal(health.bleEnabled,false);
});

test('HTTP 輸入、內容型別與跨來源防護；未知資源不洩漏檔案',async t=>{
  const app=await httpApp(t);
  assert.equal((await app.request('/api/state?qty=0')).status,400);
  assert.equal((await app.request('/api/state?crossOnly=yes')).status,400);
  assert.equal((await app.request('/api/events?limit=201')).status,400);
  assert.equal((await app.request('/api/no-such-route')).status,404);
  assert.equal((await app.request('/api/demo/reset',{}, {headers:{'Content-Type':'text/plain'}})).status,415);
  assert.equal((await app.request('/api/demo/reset',{}, {body:'{' })).status,400);
  assert.equal((await app.request('/api/demo/reset',{}, {headers:{'Content-Type':'application/json',Origin:'http://untrusted.invalid'}})).status,403);
  assert.equal((await app.request('/api/demo/reset',{text:'x'.repeat(17000)})).status,413);
  assert.equal((await fetch(app.base+'/src/schema.sql')).status,404);
  assert.equal((await fetch(app.base+'/data/pump-dispatch.sqlite')).status,404);
});
test('事件分頁可讀到完整歷史，重設保留前後紀錄',async t=>{
  const app=await httpApp(t);await app.request('/api/reservations',await reserveInput(app));
  const {body:s}=await app.request('/api/state');
  assert.equal((await app.request('/api/demo/reset',{expectedRevision:s.revision})).status,200);
  const {body:first}=await app.request('/api/events?limit=1');
  const {body:second}=await app.request('/api/events?limit=1&before='+first.nextBefore);
  assert.ok(first.items[0].id>second.items[0].id);assert.equal(second.items[0].kind,'預約');
  assert.equal((await app.request('/api/state')).body.eventCount,3);
});
test('靜態頁沿用原稿設計、載入 API 客戶端與自然功能名稱',async t=>{
  const app=await httpApp(t);
  const response=await fetch(app.base+'/');assert.equal(response.status,200);
  const html=await response.text();
  assert.match(html,/病房輸液幫浦調度台/);assert.match(html,/--band:light-dark\(#0b3d66/);
  assert.match(html,/訊號模擬/);assert.match(html,/人工登錄位置/);assert.match(html,/src="\/app.js"/);
  assert.doesNotMatch(html,/報告展示專用資料庫|尚未完成 BLE 定位|非實測|教學帳號/);
  assert.equal((await fetch(app.base+'/app.js')).status,200);
});
