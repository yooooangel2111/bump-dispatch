import test from 'node:test';
import assert from 'node:assert/strict';
import { Worker } from 'node:worker_threads';
import { readFileSync } from 'node:fs';
import { openDatabase } from '../src/db.js';
import { temporaryDb, state, selected, version,reserveDevices,transitionDevice,recordManualLocation } from './helpers.js';

test('真實 SQLite 檔案：關閉重開後設備、病房、位置、預約、事件與單號仍存在',t=>{
  const path=temporaryDb(t);
  let db=openDatabase(path);
  try{
    reserveDevices(db,selected(db));
    transitionDevice(db,'P07','pickup',{version:version(db,'P07')});
    recordManualLocation(db,'P07',{version:version(db,'P07'),area:'A 病房'});
    const before=state(db),events=db.prepare('SELECT COUNT(*) AS n FROM events').get().n;
    db.close();db=openDatabase(path);
    const after=state(db);
    assert.deepEqual(after.devices,before.devices);assert.deepEqual(after.wards,before.wards);
    assert.equal(after.revision,before.revision);assert.equal(after.eventCount,events);
    assert.equal(db.prepare('SELECT status FROM reservation_items').get().status,'inuse');
    assert.equal(reserveDevices(db,selected(db)).requestId,'R-002');
    assert.equal(db.prepare('PRAGMA integrity_check').get().integrity_check,'ok');
    assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(),[]);
  }finally{db.close();}
  assert.equal(readFileSync(path).subarray(0,16).toString(),'SQLite format 3\0');
});

test('真正並行：兩個 worker／獨立 SQLite 連線同時搶同一設備，只有一筆成功',{timeout:15000},async t=>{
  const dbPath=temporaryDb(t),db=openDatabase(dbPath);
  const input=selected(db);db.close();
  const barrier=new SharedArrayBuffer(4),flag=new Int32Array(barrier);
  const workers=[0,1].map(()=>new Worker(new URL('./fixtures/reserve-worker.js',import.meta.url),{workerData:{dbPath,input,barrier}}));
  const ready=[],results=[],exits=[];
  for(const worker of workers){
    let onReady,onResult;
    ready.push(new Promise((resolve,reject)=>{onReady=resolve;worker.once('error',reject);}));
    results.push(new Promise((resolve,reject)=>{onResult=resolve;worker.once('error',reject);}));
    exits.push(new Promise((resolve,reject)=>worker.once('exit',code=>code?reject(new Error(`worker exit ${code}`)):resolve())));
    worker.on('message',message=>{if(message.ready)onReady();else onResult(message);});
  }
  t.after(async()=>{await Promise.all(workers.map(w=>w.terminate()));});
  await Promise.all(ready);Atomics.store(flag,0,1);Atomics.notify(flag,0,2);
  const settled=await Promise.all(results);await Promise.all(exits);
  assert.equal(settled.filter(r=>r.ok).length,1);
  assert.equal(settled.filter(r=>r.code==='STALE_DEVICE').length,1);
  const verify=openDatabase(dbPath);
  try{
    assert.equal(verify.prepare('SELECT COUNT(*) AS n FROM reservations').get().n,1);
    assert.equal(verify.prepare("SELECT COUNT(*) AS n FROM reservation_items WHERE device_id='P07' AND status='reserved'").get().n,1);
    assert.equal(verify.prepare('PRAGMA integrity_check').get().integrity_check,'ok');
  }finally{verify.close();}
});
