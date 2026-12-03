import { DatabaseSync } from 'node:sqlite';
import { mkdirSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { migrate } from './migrations.js';

export const AREAS = ['A 病房', 'B 病房', 'C 病房', '走廊', '清潔室', '維修室'];
export const SEED_DEVICES = [
  ['P01','A','inuse'], ['P02','A','inuse'], ['P03','A','inuse'],
  ['P04','B','avail'], ['P05','B','inuse'], ['P06','B','repair'],
  ['P07','C','avail'], ['P08','C','avail'], ['P09','C','avail'], ['P10','C','cleaning']
];

const transactionDepth = new WeakMap();
export function transaction(db, work, mode = 'IMMEDIATE') {
  // 整合流程沿用既有業務函式；子交易以 SAVEPOINT 參與同一筆原子交易。
  const depth=transactionDepth.get(db)||0, savepoint=`pump_nested_${depth}`;
  db.exec(depth?`SAVEPOINT ${savepoint}`:mode === 'DEFERRED' ? 'BEGIN' : 'BEGIN IMMEDIATE');
  transactionDepth.set(db,depth+1);
  try {
    const result = work(); // 交易內全部同步執行，不能放 await 或網路請求。
    db.exec(depth?`RELEASE ${savepoint}`:'COMMIT');
    return result;
  } catch (error) {
    db.exec(depth?`ROLLBACK TO ${savepoint}; RELEASE ${savepoint}`:'ROLLBACK');
    throw error;
  } finally { transactionDepth.set(db,depth); }
}

export function addEvent(db, kind, text, deviceId = null, reservationId = null, actor = null) {
  db.prepare('INSERT INTO events(kind,text,device_id,reservation_id,created_at,actor_id,actor_name) VALUES (?,?,?,?,?,?,?)')
    .run(kind,text,deviceId,reservationId,new Date().toISOString(),actor?.id??null,actor?.displayName??null);
}

export function revision(db) {
  return Number(db.prepare("SELECT value FROM metadata WHERE key = 'revision'").get().value);
}

export function nextRevision(db) {
  db.prepare("UPDATE metadata SET value = CAST(value AS INTEGER) + 1 WHERE key = 'revision'").run();
  return revision(db);
}

export function seed(db, version = 0) {
  const now = new Date().toISOString();
  const ward = db.prepare('INSERT INTO wards(id, name, min_reserve) VALUES (?,?,1)');
  for (const id of ['A','B','C']) ward.run(id, `${id} 病房`);
  const distance = db.prepare('INSERT INTO ward_distances VALUES (?,?,?)');
  for (const [a,b,n] of [['A','B',1],['B','C',2],['A','C',3]]) {
    distance.run(a,b,n); distance.run(b,a,n);
  }
  const device = db.prepare('INSERT INTO devices(id, ward_id, status, used_by, version) VALUES (?,?,?,?,?)');
  const location = db.prepare('INSERT INTO manual_locations(device_id, area, source, recorded_at) VALUES (?,?,?,?)');
  for (const [id, w, status] of SEED_DEVICES) {
    device.run(id, w, status, status === 'inuse' ? w : null, version);
    location.run(id, `${w} 病房`, 'teaching_seed', now);
  }
  addEvent(db, '系統', '【教學展示資料】A 借用中 3 台；B 可用 1、借用中 1、維修中 1；C 可用 3、待清潔 1。初始位置為教學種子資料，未經 BLE 實測。',null,null,{displayName:'系統初始化'});
}

export function openDatabase(filename) {
  if (filename !== ':memory:') mkdirSync(dirname(resolve(filename)), { recursive: true });
  const db = new DatabaseSync(filename);
  try {
    db.exec('PRAGMA busy_timeout = 5000; PRAGMA foreign_keys = ON; PRAGMA journal_mode = WAL;');
    transaction(db, () => {
      db.exec('PRAGMA defer_foreign_keys=ON'); // 新資料庫同筆交易建立病房及教學帳號，COMMIT 時統一檢查。
      db.exec(readFileSync(new URL('./schema.sql', import.meta.url), 'utf8'));
      db.prepare("INSERT OR IGNORE INTO metadata VALUES ('revision','0')").run();
      db.prepare("INSERT OR IGNORE INTO metadata VALUES ('request_sequence','0')").run();
      migrate(db);
      // 只在第一次建立資料庫時載入；重啟伺服器絕不覆寫既有資料。
      if (!db.prepare("SELECT value FROM metadata WHERE key = 'seeded'").get()) {
        seed(db);
        db.prepare("INSERT INTO metadata VALUES ('seeded','1')").run();
      }
    });
    return db;
  } catch (error) {
    db.close();
    throw error;
  }
}
