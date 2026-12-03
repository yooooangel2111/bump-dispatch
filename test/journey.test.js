// 全部使用隔離的測試資料庫與固定模擬資料，沒有 BLE 收發或正式資料寫入。
import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { openPresentationDatabase,getPresentation,controlPresentation } from '../src/presentation.js';
import { getState,reserveDevices,resetDemo } from '../src/service.js';
import { httpApp,client,temporaryDb } from './helpers.js';
const admin={id:'admin'};
function memory(t){const db=openPresentationDatabase(':memory:');t.after(()=>db.close());return db;}
function command(db,action,scenarioId){const s=getPresentation(db);return controlPresentation(db,{action,expectedVersion:s.version,expectedRevision:s.businessRevision,...(scenarioId?{scenarioId}:{})},admin);}
function select(db,id='loan-a'){return command(db,'select',id);}
function loan(db,id='loan-a'){select(db,id);command(db,'recommend');command(db,'reserve');return command(db,'pickup');}
function finish(db){let state=getPresentation(db);while(!state.complete)state=command(db,'next');return state;}
const table=(db,name)=>db.prepare('SELECT * FROM '+name).all();

test('整合借還：推薦C→預約→取件→搬運A→回程C→歸還清潔，保存原業務事件',t=>{
  const db=memory(t),manual=table(db,'manual_locations');select(db);
  let s=command(db,'recommend');assert.equal(s.journey.recommendation.pick.w,'C');assert.deepEqual(s.journey.recommendation.devices,['P07']);
  s=command(db,'reserve');const request=s.journey.requestId;assert.equal(s.device.status,'reserved');
  command(db,'pickup');s=finish(db);assert.equal(s.prediction.ward,'A');assert.equal(s.device.status,'inuse');
  command(db,'returnTrip');s=finish(db);assert.equal(s.prediction.ward,'C');
  s=command(db,'return');assert.equal(s.device.status,'cleaning');s=command(db,'clean');
  assert.equal(s.journey.phase,'complete');assert.equal(s.device.status,'avail');
  assert.deepEqual(table(db,'manual_locations'),manual);assert.equal(table(db,'ble_observations').length,0);
  const events=db.prepare('SELECT * FROM events WHERE reservation_id=? OR device_id=? ORDER BY id').all(request,'P07');
  assert.deepEqual(events.map(e=>e.kind),['預約','取件','歸還','清潔']);
  assert.ok(events.every(e=>e.actor_id==='admin'&&e.actor_name==='展示管理員'&&Number.isFinite(Date.parse(e.created_at))));
  assert.equal(db.prepare('SELECT created_by FROM reservations WHERE id=?').get(request).created_by,'admin');
  assert.equal(db.prepare('SELECT COUNT(*) n FROM simulation_samples WHERE run_id=?').get(s.run.id).n,84);
});
test('未預約／未取件不得播放；去程未完不能開始歸還或略過回程確認歸還',t=>{
  const db=memory(t);select(db);assert.throws(()=>command(db,'next'),e=>e.code==='JOURNEY_NOT_MOVING');
  assert.throws(()=>command(db,'pickup'),e=>e.code==='INVALID_JOURNEY_STEP');command(db,'recommend');command(db,'reserve');
  assert.throws(()=>command(db,'next'),e=>e.code==='JOURNEY_NOT_MOVING');command(db,'pickup');
  assert.throws(()=>command(db,'returnTrip'),e=>e.code==='JOURNEY_NOT_ARRIVED');finish(db);
  assert.throws(()=>command(db,'return'),e=>e.code==='JOURNEY_NOT_RETURNED');assert.equal(table(db,'reservations').length,1);
});
test('借2台同行：使用真實推薦P07/P08；C保留P09，兩台觀測分開保存',t=>{
  const db=memory(t);loan(db,'loan-two');const s=finish(db);
  assert.deepEqual(s.journey.deviceIds,['P07','P08']);assert.equal(s.samples.length,84);
  assert.deepEqual([...new Set(s.samples.map(x=>x.deviceId))],['P07','P08']);
  const model=getState(db,{target:'A',qty:1});assert.equal(model.recommendation.ok,false);
  assert.deepEqual(model.summaries.find(w=>w.w==='C').availableIds,['P09']);
});
test('B跨病房借用依推薦走C→B，不把GW-A固定當作終點或拿走本病房P04',t=>{
  const db=memory(t);loan(db,'loan-b');const s=finish(db);
  assert.equal(s.journey.source,'C');assert.equal(s.journey.target,'B');assert.equal(s.prediction.ward,'B');
  assert.equal(db.prepare("SELECT status FROM devices WHERE id='P04'").get().status,'avail');
});
test('借用既有資料改變後，使用實際推薦P08；不硬編碼P07或覆寫原有預約',t=>{
  const db=memory(t);let state=getState(db,{target:'A',qty:1});
  reserveDevices(db,{target:'A',qty:1,devices:[{id:'P07',version:state.devices.find(d=>d.id==='P07').version}]},admin);
  loan(db);const s=finish(db);assert.deepEqual(s.journey.deviceIds,['P08']);assert.equal(s.deviceId,'P08');
  assert.ok(s.samples.every(row=>row.deviceId==='P08'));assert.equal(table(db,'reservations').length,2);
});
test('搬運中斷三秒後位置未知，不補樣本、不釋出借用，恢復三筆穩定後抵達A',t=>{
  const db=memory(t);loan(db,'loan-interrupted');for(let i=0;i<9;i++)command(db,'next');
  let s=getPresentation(db);assert.equal(s.prediction.status,'unknown');assert.equal(s.currentRssi,null);assert.equal(s.samples.length,18);
  assert.equal(s.device.status,'inuse');s=finish(db);assert.equal(s.prediction.ward,'A');assert.equal(s.samples.length,42);
});
test('A需3台時供應不足：不能預約或播放，無預約、無樣本、無設備變動',t=>{
  const db=memory(t),before=table(db,'devices');select(db,'loan-shortage');const s=command(db,'recommend');
  assert.equal(s.journey.phase,'shortage');assert.equal(s.journey.recommendation.total,2);
  assert.throws(()=>command(db,'reserve'),e=>e.status===409);assert.throws(()=>command(db,'next'),e=>e.status===409);
  assert.deepEqual(table(db,'devices'),before);assert.equal(table(db,'reservations').length,0);assert.equal(s.samples.length,0);
});
test('取消／重播／還原各有明確範圍：重播不重借；還原保留帳號與歷史',t=>{
  const db=memory(t);select(db);command(db,'recommend');command(db,'reserve');command(db,'cancel');
  assert.equal(getPresentation(db).device.status,'avail');loan(db);finish(db);
  const count=table(db,'reservations').length;command(db,'reset');finish(db);assert.equal(table(db,'reservations').length,count);
  const users=table(db,'users'),events=table(db,'events').length;const s=command(db,'resetDevices');
  assert.equal(s.journey.phase,'new');assert.deepEqual(table(db,'users'),users);assert.ok(table(db,'events').length>events);
  assert.equal(table(db,'reservations').length,count);assert.equal(s.device.status,'avail');
});
test('整合流程交易原子性：第二台取件失敗，第一台與操作紀錄／展示版本一起回復',t=>{
  const db=memory(t);select(db,'loan-two');command(db,'recommend');command(db,'reserve');
  const before=getPresentation(db),events=table(db,'events');
  db.exec("CREATE TRIGGER test_fail_pickup BEFORE UPDATE ON devices WHEN NEW.id='P08' AND NEW.status='inuse' BEGIN SELECT RAISE(ABORT,'test fixture failure'); END");
  assert.throws(()=>command(db,'pickup'),/test fixture failure/);
  assert.deepEqual(getPresentation(db),before);assert.deepEqual(table(db,'events'),events);
  db.exec('DROP TRIGGER test_fail_pickup');assert.equal(command(db,'pickup').device.status,'inuse');
});
test('舊模擬樣本遷移及重複開啟保留資料；借用中重啟保留單號、去回程與進度',t=>{
  const path=temporaryDb(t);let db=openPresentationDatabase(path);command(db,'select','move');command(db,'next');const before=getPresentation(db);db.close();
  const old=new DatabaseSync(path);old.exec(`ALTER TABLE simulation_samples RENAME TO samples_new;
    CREATE TABLE simulation_samples(run_id INTEGER,frame_index INTEGER,gateway_id TEXT,device_id TEXT CHECK(device_id='P07'),rssi INTEGER,offset_seconds INTEGER,source TEXT,PRIMARY KEY(run_id,frame_index,gateway_id));
    INSERT INTO simulation_samples SELECT run_id,frame_index,gateway_id,device_id,rssi,offset_seconds,source FROM samples_new;
    DROP TABLE samples_new;DELETE FROM metadata WHERE key='presentation_schema_v2';`);old.close();
  db=openPresentationDatabase(path);assert.deepEqual(getPresentation(db),before);loan(db,'loan-b');command(db,'next');const moving=getPresentation(db);db.close();
  db=openPresentationDatabase(path);assert.deepEqual(getPresentation(db),moving);db.close();
});
test('一般借還頁改變借用／重設後，整合播放會拒絕，不沿用失效的借用',t=>{
  const db=memory(t);loan(db);command(db,'next');const before=getPresentation(db);
  resetDemo(db,{expectedRevision:before.businessRevision},admin);
  assert.equal(getPresentation(db).journey.blocked,true);assert.throws(()=>command(db,'next'),e=>e.status===409);
  assert.equal(getPresentation(db).samples.length,before.samples.length);
});
test('整合API：登入、CSRF、角色與參數均檢查；設備版本衝突不重送；並行預約僅一筆成功',async t=>{
  const app=await httpApp(t,':memory:',{server:{presentationMode:true}}),other=client(app.base);await other.login();
  const post=(client,action,s,extra={})=>client.request('/api/presentation/control',{action,expectedVersion:s.version,expectedRevision:s.businessRevision,...extra});
  assert.equal((await fetch(app.base+'/api/presentation/control',{method:'POST',headers:{'Content-Type':'application/json'},body:'{}'})).status,401);
  const nurse=client(app.base);await nurse.login('nurse-a');let s=(await app.request('/api/presentation')).body;
  assert.equal((await post(nurse,'select',s,{scenarioId:'loan-a'})).status,403);
  assert.equal((await post(app,'select',s,{scenarioId:'loan-a',target:'B'})).status,400);
  s=(await post(app,'select',s,{scenarioId:'loan-a'})).body;s=(await post(app,'recommend',s)).body;
  const external=getState(app.db,{target:'B',qty:1});reserveDevices(app.db,{target:'B',qty:1,devices:[{id:'P04',version:external.devices.find(d=>d.id==='P04').version}]},admin);
  assert.equal((await post(app,'reserve',s)).status,409);assert.equal(table(app.db,'reservations').length,1);
  s=(await app.request('/api/presentation')).body;s=(await post(app,'recommend',s)).body;
  const results=await Promise.all([post(app,'reserve',s),post(other,'reserve',s)]);
  assert.deepEqual(results.map(r=>r.status).sort(),[200,409]);assert.equal(table(app.db,'reservations').length,2);
  assert.equal((await app.request('/api/ble/observations',{})).status,501);
});
