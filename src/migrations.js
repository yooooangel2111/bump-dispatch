// 公開教學密碼見 README；這裡只保存各帳號獨立 salt 的 scrypt 雜湊。
export const DEMO_USERS = [
  ['admin','展示管理員','admin',null,'scrypt$32768$8$3$5e08c63a9c0767d34344ee2b22c3f04f$5f643d0d5cb6da06adb97f882d04043370f6db9e4370b471cd954abd0e14307cc9d2ca0b26d5f482fd55b7ebc8ca9098c7e132f92ed031a77972aa8740f7fbfc'],
  ['nurse-a','A 病房護理員','nurse','A','scrypt$32768$8$3$2e225a7845019932d169e4e79a896c63$c73437fe78c25d687cd67c7ff81bd52b14f21e7ce6569be2bbac378907f86829c5d08c8a1a56ce0f9197c9e8a957306f0fe33fd2b39d9300f03e5bb330e10d6f'],
  ['nurse-b','B 病房護理員','nurse','B','scrypt$32768$8$3$e6154d840ff567b109407f6d857c3985$426569ac8810c316c4a2378f5a0fe5e32833aa7c32e61d8cabce1572e0a31b5eb91b4fea7166a80a5b92724369abdefd97a4be2af965903e221dc7d728b2eca4'],
  ['nurse-c','C 病房護理員','nurse','C','scrypt$32768$8$3$51d885c231ca2500d3ab8041e2478a02$3c51b49610830b95caeac4eff955c9591a89b1a37513cfcdf1d1ad51977ec417a91331452dbcd6be7bb7e8bf270f96e3180f26bb7f67efc67f71ee9447b30223']
];

// 由 db.js 的同一交易執行；只新增表與可空欄位，絕不覆寫舊紀錄。
export function migrate(db) {
  db.exec('CREATE TABLE IF NOT EXISTS schema_migrations(version INTEGER PRIMARY KEY, applied_at TEXT NOT NULL) STRICT');
  if(db.prepare('SELECT version FROM schema_migrations WHERE version=2').get())return;
  db.exec(`CREATE TABLE IF NOT EXISTS users(
    id TEXT PRIMARY KEY, username TEXT NOT NULL UNIQUE, display_name TEXT NOT NULL,
    role TEXT NOT NULL CHECK(role IN ('admin','nurse')), ward_id TEXT REFERENCES wards(id),
    password_hash TEXT NOT NULL, active INTEGER NOT NULL DEFAULT 1 CHECK(active IN (0,1)),
    is_demo INTEGER NOT NULL DEFAULT 1 CHECK(is_demo=1),
    CHECK((role='admin' AND ward_id IS NULL) OR (role='nurse' AND ward_id IS NOT NULL))
  ) STRICT;
  CREATE TABLE IF NOT EXISTS sessions(
    token_hash TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id),
    csrf_token TEXT NOT NULL, created_at INTEGER NOT NULL, expires_at INTEGER NOT NULL
  ) STRICT;
  CREATE INDEX IF NOT EXISTS session_expiry ON sessions(expires_at);`);
  for(const [table,columns] of [
    ['reservations',[['created_by','TEXT REFERENCES users(id)'],['creator_name','TEXT']]],
    ['events',[['actor_id','TEXT REFERENCES users(id)'],['actor_name','TEXT']]],
    ['manual_locations',[['actor_id','TEXT REFERENCES users(id)'],['actor_name','TEXT']]]
  ]){
    const existing=new Set(db.prepare(`PRAGMA table_info(${table})`).all().map(c=>c.name));
    for(const [column,type] of columns)if(!existing.has(column))db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${type}`);
  }
  for(const [id,name,role,ward,hash] of DEMO_USERS)
    db.prepare('INSERT OR IGNORE INTO users(id,username,display_name,role,ward_id,password_hash) VALUES (?,?,?,?,?,?)')
      .run(id,id,name,role,ward,hash);
  db.prepare('INSERT INTO schema_migrations VALUES (2,?)').run(new Date().toISOString());
  db.exec('PRAGMA user_version=2');
}
