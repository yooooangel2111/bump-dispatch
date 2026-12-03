import test from 'node:test';
import assert from 'node:assert/strict';
import { recommend } from '../src/dispatch.js';
import { readModel } from '../src/service.js';
import { memoryDb } from './helpers.js';

function fixture(t) {
  const model=readModel(memoryDb(t));
  return {model,rec:(target='A',qty=1,crossOnly=false)=>recommend(model.devices,model.wards,model.distances,target,qty,crossOnly)};
}

test('初始設定：3 病房、10 台、每病房保留 1；A 跳過僅剩備機的 B，向 C 借',t=>{
  const {model,rec}=fixture(t),r=rec();
  assert.equal(model.wards.length,3);assert.equal(model.devices.length,10);
  assert.ok(model.wards.every(w=>w.minReserve===1));
  assert.equal(r.pick.w,'C');assert.deepEqual(r.devices,['P07']);
  assert.equal(r.cands[0].w,'B');assert.equal(r.cands[0].ok,false);
});
test('本病房優先，允許自用最後一台；跨病房模式排除本病房',t=>{
  const {rec}=fixture(t);
  assert.equal(rec('B').local,true);assert.deepEqual(rec('B').devices,['P04']);
  assert.equal(rec('B',1,true).pick.w,'C');assert.equal(rec('B',1,true).local,false);
});
test('最近且足量的來源優先、設備編號排序穩定',t=>{
  const {model,rec}=fixture(t);
  const p05=model.devices.find(x=>x.id==='P05');p05.status='avail';p05.usedBy=null;
  assert.equal(rec().pick.w,'B');assert.deepEqual(rec().devices,['P04']);
});
test('數量正好達到外借上限；超過上限就失敗',t=>{
  const {rec}=fixture(t);
  assert.deepEqual(rec('A',2).devices,['P07','P08']);
  assert.equal(rec('A',3).ok,false);assert.equal(rec('A',3).total,2);
});
test('不拆單：合計足夠但單一來源不足仍拒絕',t=>{
  const {model,rec}=fixture(t);
  const p05=model.devices.find(x=>x.id==='P05');p05.status='avail';p05.usedBy=null;
  const r=rec('A',3);assert.equal(r.total,3);assert.equal(r.ok,false);
});
test('可用但位置不符的設備不納入來源；預約、借用、清潔、維修均排除',t=>{
  const {model,rec}=fixture(t);
  model.devices.find(x=>x.id==='P07').loc='走廊';
  assert.equal(rec('A',2).ok,false);assert.deepEqual(rec().devices,['P08']);
  model.devices.find(x=>x.id==='P08').status='reserved';
  assert.equal(rec().ok,false);
});
test('位置符合也不等於 BLE 已確認；所有初始設備都標示教學來源',t=>{
  const {model}=fixture(t);
  assert.ok(model.devices.every(d=>d.locSource==='teaching_seed'&&d.bleConfirmed===false&&d.isDemo===1));
});
