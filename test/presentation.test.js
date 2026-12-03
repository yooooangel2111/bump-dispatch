import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createApp } from '../src/server.js';
import { openDatabase } from '../src/db.js';
import { SCENARIOS,GATEWAYS,estimatePosition,openPresentationDatabase,getPresentation,controlPresentation } from '../src/presentation.js';
import { httpApp,client,temporaryDb } from './helpers.js';

const admin={id:'admin'};
function simulation(t){const db=openPresentationDatabase(':memory:');t.after(()=>db.close());return db;}
function command(db,action='next',scenarioId){return controlPresentation(db,{action,expectedVersion:getPresentation(db).version,...(scenarioId?{scenarioId}:{})},admin);}
const business=db=>Object.fromEntries(['devices','manual_locations','events','reservations','ble_observations','metadata'].map(table=>[table,db.prepare('SELECT * FROM '+table).all()]));

test('模擬夾具：固定情境、三閘道、有效RSSI；不以亂數冒充量測',()=>{
  assert.deepEqual(GATEWAYS,['GW-A','GW-B','GW-C']);assert.deepEqual(Object.keys(SCENARIOS),['stationary','move','lost']);
  for(const scenario of Object.values(SCENARIOS))for(const frame of scenario.frames){if(frame===null)continue;assert.equal(frame.length,3);assert.ok(frame.every(n=>Number.isInteger(n)&&n>=-127&&n<=0));}
  assert.ok(Object.isFrozen(SCENARIOS.move.frames[0]));
});
test('教學推估需連續三筆穩定，單筆強訊號不足以確認位置',()=>{
  assert.equal(estimatePosition(SCENARIOS.stationary.frames,-1).status,'waiting');
  assert.equal(estimatePosition(SCENARIOS.stationary.frames,0).ward,null);
  assert.equal(estimatePosition(SCENARIOS.stationary.frames,1).ward,null);
  assert.equal(estimatePosition(SCENARIOS.stationary.frames,2).ward,'C');
});
test('移動情境先不確定，累積穩定後才顯示A；弱訊號或接近皆不選病房',()=>{
  assert.equal(estimatePosition(SCENARIOS.move.frames,2).ward,'C');
  assert.equal(estimatePosition(SCENARIOS.move.frames,5).status,'uncertain');
  assert.equal(estimatePosition(SCENARIOS.move.frames,8).ward,null);
  assert.equal(estimatePosition(SCENARIOS.move.frames,9).ward,'A');
  assert.equal(estimatePosition([[-90,-100,-110],[-90,-100,-110],[-90,-100,-110]],2).ward,null);
});
test('沒有觀測不補值，三個情境秒逾時即未知，不保留舊病房',()=>{
  assert.equal(estimatePosition(SCENARIOS.lost.frames,4).ward,'C');
  assert.equal(estimatePosition(SCENARIOS.lost.frames,5).status,'uncertain');
  assert.deepEqual([estimatePosition(SCENARIOS.lost.frames,7).status,estimatePosition(SCENARIOS.lost.frames,7).ward],['unknown',null]);
});
test('模擬只寫獨立simulation表，人工位置、業務狀態與BLE表完全不變',t=>{
  const db=simulation(t),before=business(db);
  command(db,'select','move');for(let i=0;i<SCENARIOS.move.frames.length;i++)command(db);
  const state=getPresentation(db);assert.equal(state.prediction.ward,'A');assert.equal(state.device.manualArea,'C 病房');assert.equal(state.bleConfirmed,false);
  assert.equal(state.samples.length,SCENARIOS.move.frames.length*3);assert.ok(state.samples.every(s=>s.source==='teaching_simulation'));
  assert.deepEqual(business(db),before);
});
test('展示版本與無效參數檢查不留下部分觀測；操作保存人員與時間',t=>{
  const db=simulation(t);const saved=command(db);
  assert.equal(saved.run.actorName,'展示管理員');assert.ok(!Number.isNaN(Date.parse(saved.run.updatedAt)));
  assert.throws(()=>controlPresentation(db,{action:'next',expectedVersion:0},admin),e=>e.status===409);
  assert.throws(()=>controlPresentation(db,{action:'select',scenarioId:'unknown',expectedVersion:saved.version},admin),e=>e.status===400);
  assert.throws(()=>controlPresentation(db,{action:'next',rssi:-40,expectedVersion:saved.version},admin),e=>e.status===400);
  assert.deepEqual(getPresentation(db),saved);
});
test('訊號消失情境不建立假樣本；播完不持續新增或重播',t=>{
  const db=simulation(t);command(db,'select','lost');for(let i=0;i<SCENARIOS.lost.frames.length;i++)command(db);
  const finished=getPresentation(db);assert.equal(finished.samples.length,15);assert.equal(finished.prediction.status,'unknown');
  assert.deepEqual(command(db),finished);
});
test('展示資料重開保留進度，恢復後由使用者決定播放；拒絕使用原有普通資料庫',t=>{
  const path=temporaryDb(t);let db=openPresentationDatabase(path);command(db,'select','move');command(db);const before=getPresentation(db);db.close();
  db=openPresentationDatabase(path);assert.deepEqual(getPresentation(db),before);db.close();
  const ordinary=temporaryDb(t),normal=openDatabase(ordinary);normal.close();const bytes=readFileSync(ordinary);
  assert.throws(()=>openPresentationDatabase(ordinary),/不可使用日常資料庫/);assert.deepEqual(readFileSync(ordinary),bytes);
  assert.throws(()=>createApp({presentationMode:true}),/不可使用主資料庫/);
});
test('重播另建教學輪次，最多保存20輪及其樣本',t=>{
  const db=simulation(t);
  for(let i=0;i<25;i++){command(db,'reset');command(db);}
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM simulation_runs').get().n,20);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM simulation_samples').get().n,60);
  assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(),[]);
});
test('日常模式沒有模擬API或資料表，BLE接收仍停用',async t=>{
  const app=await httpApp(t);
  assert.equal((await app.request('/api/presentation')).status,404);
  assert.equal((await app.request('/api/presentation/control',{action:'next',expectedVersion:0})).status,404);
  assert.equal(app.db.prepare("SELECT COUNT(*) AS n FROM sqlite_master WHERE name LIKE 'simulation_%'").get().n,0);
  assert.equal((await app.request('/api/health')).body.presentationMode,false);
});
test('模擬API仍需登入與CSRF；護理可看但不能控制，亦不可輸入假實測來源',async t=>{
  const app=await httpApp(t,':memory:',{server:{presentationMode:true}});
  assert.equal((await fetch(app.base+'/api/presentation')).status,401);
  assert.equal((await fetch(app.base+'/api/presentation/control',{method:'POST',headers:{'Content-Type':'application/json',Cookie:app.credentials.cookie},body:'{"action":"next","expectedVersion":0}'})).status,403);
  const nurse=client(app.base);await nurse.login('nurse-a');assert.equal((await nurse.request('/api/presentation')).body.user.ward,'A');
  assert.equal((await nurse.request('/api/presentation/control',{action:'next',expectedVersion:0})).status,403);
  assert.equal((await app.request('/api/presentation/control',{action:'next',expectedVersion:0,source:'ble'})).status,400);
  assert.equal((await app.request('/api/ble/observations',{testFixture:true})).status,501);
});
test('日常與展示Cookie分開，兩邊登入或登出不互相取代',async t=>{
  const ordinary=await httpApp(t),presentation=await httpApp(t,':memory:',{server:{presentationMode:true}});
  assert.match(ordinary.credentials.cookie,/^pump_session=/);assert.match(presentation.credentials.cookie,/^pump_presentation_session=/);
  assert.equal((await fetch(presentation.base+'/api/presentation',{headers:{Cookie:ordinary.credentials.cookie}})).status,401);
  assert.equal((await fetch(ordinary.base+'/api/state',{headers:{Cookie:presentation.credentials.cookie}})).status,401);
  await presentation.request('/api/auth/logout',{});assert.equal((await ordinary.request('/api/state')).status,200);
});
test('兩個展示用戶端同時推進只有一次成功，另一個409，不重複存觀測',async t=>{
  const app=await httpApp(t,':memory:',{server:{presentationMode:true}}),other=client(app.base);await other.login();
  const results=await Promise.all([app.request('/api/presentation/control',{action:'next',expectedVersion:0}),other.request('/api/presentation/control',{action:'next',expectedVersion:0})]);
  assert.deepEqual(results.map(r=>r.status).sort(),[200,409]);assert.equal((await other.request('/api/presentation')).body.samples.length,3);
});
test('展示session過期後不得繼續推進，靜態頁使用功能名稱並移除講稿區塊',async t=>{
  let now=10000;const app=await httpApp(t,':memory:',{server:{presentationMode:true,now:()=>now,sessionTtlMs:1000}});
  now=11000;assert.equal((await app.request('/api/presentation/control',{action:'next',expectedVersion:0})).status,401);
  assert.equal(app.db.prepare('SELECT COUNT(*) AS n FROM simulation_samples').get().n,0);
  const html=await (await fetch(app.base+'/presentation')).text();assert.match(html,/訊號模擬模式/);assert.match(html,/模擬專用資料庫/);assert.match(html,/presentation\.js/);
  assert.doesNotMatch(html,/報告時可以這樣說|class="talk"|教學模擬，非 BLE 實測|資料來源|BLE 位置確認/);
  assert.doesNotMatch(html,/三個閘道收到的資料，現在由固定教學情境重播|最強訊號至少|這些門檻未經實地校準|實際定位仍需硬體測試/);
  assert.equal((await fetch(app.base+'/presentation.css')).status,200);
});
