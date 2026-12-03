import test from 'node:test';
import assert from 'node:assert/strict';
import { revision } from '../src/db.js';
import { TRANSITIONS } from '../src/service.js';
import { memoryDb, state, selected, version,reserveDevices,transitionDevice,recordManualLocation,resetDemo } from './helpers.js';

const act=(db,id,action,extra={})=>transitionDevice(db,id,action,{version:version(db,id),...extra});
const errorCode=code=>e=>e.code===code;

test('完整流程：預約 → 取件 → 歸還 → 清潔，借用歷史持續保存',t=>{
  const db=memoryDb(t),r=reserveDevices(db,selected(db));
  assert.equal(r.requestId,'R-001');assert.equal(state(db).devices.find(d=>d.id==='P07').status,'reserved');
  act(db,'P07','pickup');act(db,'P07','return',{ward:'A'});
  let d=state(db).devices.find(d=>d.id==='P07');
  assert.equal(d.status,'cleaning');assert.equal(d.ward,'A');assert.equal(d.loc,'C 病房');assert.equal(d.req,null);
  act(db,'P07','clean');
  assert.ok(!state(db).summaries.find(w=>w.w==='A').availableIds.includes('P07'));
  recordManualLocation(db,'P07',{version:version(db,'P07'),area:'A 病房'});
  d=state(db).devices.find(d=>d.id==='P07');assert.equal(d.status,'avail');assert.equal(d.locSource,'manual');
  assert.ok(state(db).summaries.find(w=>w.w==='A').availableIds.includes('P07'));
  assert.equal(db.prepare('SELECT status FROM reservation_items').get().status,'returned');
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM reservations').get().n,1);
});
test('取消後可重新預約同一台，原預約明細保留且單號遞增',t=>{
  const db=memoryDb(t);reserveDevices(db,selected(db));act(db,'P07','cancel');
  assert.equal(reserveDevices(db,selected(db)).requestId,'R-002');
  assert.deepEqual(db.prepare('SELECT status FROM reservation_items ORDER BY reservation_id').all().map(r=>r.status),['cancelled','reserved']);
});
test('送修 → 維修完成 → 待清潔 → 清潔完成',t=>{
  const db=memoryDb(t);act(db,'P04','torepair');
  assert.equal(act(db,'P04','fixed').status,'cleaning');
  assert.equal(act(db,'P04','clean').status,'avail');
});

for(const [action,rule] of Object.entries(TRANSITIONS)){
  test(`狀態守衛 ${action}：只接受 ${rule.from}，拒絕其他四種狀態`,t=>{
    const db=memoryDb(t);reserveDevices(db,selected(db));
    const ids={avail:'P04',reserved:'P07',inuse:'P01',cleaning:'P10',repair:'P06'};
    for(const [status,id] of Object.entries(ids)){
      if(status===rule.from)continue;
      const before=revision(db),logs=state(db).eventCount;
      assert.throws(()=>act(db,id,action,{ward:'B'}),errorCode('INVALID_TRANSITION'));
      assert.equal(revision(db),before);assert.equal(state(db).eventCount,logs);
    }
  });
}
test('重複預約與重複取件被拒絕，失敗不新增預約或事件',t=>{
  const db=memoryDb(t),input=selected(db);reserveDevices(db,input);
  const before=state(db);
  assert.throws(()=>reserveDevices(db,input),errorCode('STALE_DEVICE'));
  assert.equal(state(db).eventCount,before.eventCount);
  const oldVersion=version(db,'P07');act(db,'P07','pickup');
  assert.throws(()=>transitionDevice(db,'P07','pickup',{version:oldVersion}),errorCode('STALE_DEVICE'));
  assert.throws(()=>act(db,'P07','pickup'),errorCode('INVALID_TRANSITION'));
});
test('伺服器重新計算最低保留量；不能繞過推薦外借 B 的最後一台',t=>{
  const db=memoryDb(t);
  assert.throws(()=>reserveDevices(db,{target:'A',qty:1,crossOnly:false,devices:[{id:'P04',version:0}]}),errorCode('RECOMMENDATION_CHANGED'));
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM reservations').get().n,0);
});
test('推薦後位置或來源改變，舊選擇失效；多台預約失敗時全數回滾',t=>{
  const db=memoryDb(t),input=selected(db,{target:'A',qty:2,crossOnly:false});
  recordManualLocation(db,'P08',{area:'走廊',version:0});
  assert.throws(()=>reserveDevices(db,input),errorCode('STALE_DEVICE'));
  assert.equal(state(db).devices.find(d=>d.id==='P07').status,'avail');
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM reservations').get().n,0);
});
test('交易中途資料庫錯誤會回滾整筆多台預約、單號、版本與事件',t=>{
  const db=memoryDb(t),input=selected(db,{target:'A',qty:2,crossOnly:false}),before=state(db);
  db.exec("CREATE TRIGGER reject_second BEFORE INSERT ON reservation_items WHEN NEW.device_id='P08' BEGIN SELECT RAISE(ABORT,'test rollback'); END;");
  assert.throws(()=>reserveDevices(db,input),/test rollback/);
  assert.equal(revision(db),before.revision);assert.equal(state(db).eventCount,before.eventCount);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM reservations').get().n,0);
  assert.equal(state(db).devices.find(d=>d.id==='P07').status,'avail');
  db.exec('DROP TRIGGER reject_second');assert.equal(reserveDevices(db,input).requestId,'R-001');
});
test('人工位置與 BLE 分離：不改狀態、不產生 BLE 觀測，也不能冒充來源',t=>{
  const db=memoryDb(t),before=state(db).devices.find(d=>d.id==='P01');
  recordManualLocation(db,'P01',{area:'走廊',version:before.version});
  const after=state(db).devices.find(d=>d.id==='P01');
  assert.equal(after.status,before.status);assert.equal(after.usedBy,before.usedBy);assert.equal(after.bleConfirmed,false);
  assert.equal(after.locSource,'manual');assert.equal(db.prepare('SELECT COUNT(*) AS n FROM ble_observations').get().n,0);
  assert.throws(()=>recordManualLocation(db,'P01',{area:'A 病房',version:after.version,source:'ble'}),errorCode('INVALID_LOCATION_SOURCE'));
});
test('輸入驗證：非法病房、數量、版本、操作、位置與重複設備均拒絕',t=>{
  const db=memoryDb(t);
  for(const input of [{target:'Z',qty:1},{target:'A',qty:0},{target:'A',qty:1.5},{target:'A',qty:6},{target:'A',qty:1,crossOnly:'true'}])
    assert.throws(()=>reserveDevices(db,input),e=>e.status===400);
  assert.throws(()=>transitionDevice(db,'P04','torepair',{}),errorCode('VERSION_REQUIRED'));
  assert.throws(()=>transitionDevice(db,'P04','toString',{version:0}),errorCode('INVALID_ACTION'));
  assert.throws(()=>act(db,'P01','return',{ward:'D'}),errorCode('INVALID_WARD'));
  assert.throws(()=>recordManualLocation(db,'P04',{area:'未知',version:0}),errorCode('INVALID_AREA'));
  assert.throws(()=>reserveDevices(db,{target:'A',qty:2,devices:[{id:'P07',version:0},{id:'P07',version:0}]}),errorCode('INVALID_SELECTION'));
});
test('資料庫 partial unique index 即使繞過服務層也阻止一台兩筆有效預約',t=>{
  const db=memoryDb(t);reserveDevices(db,selected(db));
  db.prepare("INSERT INTO reservations(id,target_ward,source_ward,quantity,cross_only,created_at) VALUES ('R-other','A','C',1,0,?)").run(new Date().toISOString());
  assert.throws(()=>db.prepare("INSERT INTO reservation_items VALUES ('R-other','P07','reserved',?)").run(new Date().toISOString()),/UNIQUE constraint failed/);
});
test('重設保留歷史與單號、結束有效借用，舊畫面不可再次修改設備',t=>{
  const db=memoryDb(t),input=selected(db);reserveDevices(db,input);act(db,'P07','pickup');
  const oldVersion=version(db,'P07');
  assert.throws(()=>resetDemo(db,{expectedRevision:0}),errorCode('STALE_STATE'));
  resetDemo(db,{expectedRevision:revision(db)});
  assert.equal(state(db).devices.find(d=>d.id==='P07').status,'avail');
  assert.equal(db.prepare('SELECT status FROM reservation_items').get().status,'returned');
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM reservations').get().n,1);
  assert.throws(()=>transitionDevice(db,'P07','torepair',{version:oldVersion}),errorCode('STALE_DEVICE'));
  assert.equal(reserveDevices(db,selected(db)).requestId,'R-002');
});
