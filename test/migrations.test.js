import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { readFileSync } from 'node:fs';
import { dirname,join } from 'node:path';
import { openDatabase,SEED_DEVICES } from '../src/db.js';
import { listEvents } from '../src/service.js';
import { temporaryDb } from './helpers.js';
import { backupDatabase } from '../scripts/backup-db.js';

const tables=['wards','ward_distances','devices','reservations','reservation_items','manual_locations','events','metadata'];
function legacy(path){
  const db=new DatabaseSync(path);db.exec(readFileSync(new URL('./fixtures/schema-v1.sql',import.meta.url),'utf8'));
  for(const id of ['A','B','C'])db.prepare('INSERT INTO wards(id,name,min_reserve) VALUES (?,?,1)').run(id,id+' 病房');
  for(const [a,b,n] of [['A','B',1],['B','C',2],['A','C',3]]){db.prepare('INSERT INTO ward_distances VALUES (?,?,?)').run(a,b,n);db.prepare('INSERT INTO ward_distances VALUES (?,?,?)').run(b,a,n);}
  for(const [id,w,status] of SEED_DEVICES){
    db.prepare('INSERT INTO devices(id,ward_id,status,used_by) VALUES (?,?,?,?)').run(id,w,status,status==='inuse'?w:null);
    db.prepare("INSERT INTO manual_locations(device_id,area,source,recorded_at) VALUES (?,?,'teaching_seed','2026-11-01T00:00:00Z')").run(id,w+' 病房');
  }
  db.exec(`INSERT INTO metadata VALUES ('revision','7'),('request_sequence','9'),('seeded','1');
    INSERT INTO reservations(id,target_ward,source_ward,quantity,cross_only,created_at) VALUES ('R-009','A','C',1,0,'2026-11-02T00:00:00Z');
    UPDATE devices SET status='reserved',used_by='A',source_ward='C',current_request='R-009',version=7 WHERE id='P07';
    INSERT INTO reservation_items VALUES ('R-009','P07','reserved','2026-11-02T00:00:00Z');
    INSERT INTO events(kind,text,created_at) VALUES ('預約','原始舊事件','2026-11-02T00:00:00Z');`);
  return db;
}
test('從真正舊版 schema 遷移，所有舊欄位、借用、單號、位置與事件逐筆保留，未知操作者不虛構',t=>{
  const path=temporaryDb(t),old=legacy(path),before=Object.fromEntries(tables.map(name=>[name,old.prepare(`SELECT * FROM ${name}`).all().map(row=>({...row}))]));old.close();
  const db=openDatabase(path);
  try{
    for(const [name,rows] of Object.entries(before)){
      const after=db.prepare(`SELECT * FROM ${name}`).all();
      assert.equal(after.length,rows.length,name);
      assert.deepEqual(after.map((row,i)=>Object.fromEntries(Object.keys(rows[i]).map(k=>[k,row[k]]))),rows,name);
    }
    assert.equal(db.prepare('SELECT created_by FROM reservations').get().created_by,null);
    assert.equal(listEvents(db)[0].actorName,'舊版紀錄');assert.equal(listEvents(db)[0].actorId,null);
    assert.equal(db.prepare('SELECT COUNT(*) AS n FROM users').get().n,4);
    assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(),[]);
  }finally{db.close();}
});
test('遷移可重複執行，不重設帳號、既有 session 或操作者資料',t=>{
  const path=temporaryDb(t);let db=openDatabase(path);
  db.prepare("UPDATE users SET active=0,display_name='已停用展示管理員' WHERE id='admin'").run();
  db.prepare("INSERT INTO sessions VALUES ('hash','nurse-a','csrf',1,9999999999999)").run();
  const before=db.prepare('SELECT * FROM users ORDER BY id').all();db.close();db=openDatabase(path);
  try{
    assert.deepEqual(db.prepare('SELECT * FROM users ORDER BY id').all(),before);
    assert.equal(db.prepare('SELECT COUNT(*) AS n FROM sessions').get().n,1);
    assert.equal(db.prepare('SELECT COUNT(*) AS n FROM schema_migrations').get().n,1);
    assert.equal(db.prepare('PRAGMA user_version').get().user_version,2);
  }finally{db.close();}
});
test('online backup 收錄仍在 WAL 的已提交事件，來源持續開啟也能取得完整一致備份',async t=>{
  const path=temporaryDb(t),db=legacy(path),destination=join(dirname(path),'backup.sqlite');
  db.exec("PRAGMA journal_mode=WAL; PRAGMA wal_autocheckpoint=0; INSERT INTO events(kind,text,created_at) VALUES ('系統','WAL 中的已提交資料','2026-11-03T00:00:00Z');");
  try{
    const report=await backupDatabase(path,destination);assert.equal(report.integrity,'ok');
    const copy=new DatabaseSync(destination,{readOnly:true});
    try{assert.equal(copy.prepare('SELECT COUNT(*) AS n FROM events').get().n,2);assert.equal(copy.prepare('SELECT text FROM events ORDER BY id DESC LIMIT 1').get().text,'WAL 中的已提交資料');}finally{copy.close();}
    await assert.rejects(()=>backupDatabase(path,destination),/拒絕覆寫/);
  }finally{db.close();}
});
