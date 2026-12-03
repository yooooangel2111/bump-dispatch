import { cpSync,existsSync,lstatSync,mkdirSync,mkdtempSync,readdirSync,readFileSync,writeFileSync } from 'node:fs';
import { dirname,join,resolve,relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';
import { openDatabase } from '../src/db.js';

const ROOT=resolve(dirname(fileURLToPath(import.meta.url)),'..');
// 韌體採逐檔白名單；config.h、工具鏈、編譯產物或意外新增的私人檔案不會進入交付。
const FIRMWARE_FILES=[
  'README.md','versions.json','setup-tools.ps1','build.ps1',
  'ble_tag/ble_tag.ino','ble_tag/config.example.h',
  'ble_gateway/ble_gateway.ino','ble_gateway/config.example.h',
  'libraries/PumpProtocol/library.properties','libraries/PumpProtocol/src/PumpProtocol.h',
  'tests/protocol_checks.cpp','verification/build-results.json','verification/BUILD-REPORT.md'
];
export function copyFirmware(source,destination){
  for(const name of FIRMWARE_FILES){
    const input=join(source,name);
    if(!existsSync(input))continue;
    // 不跟隨連結，避免白名單路徑間接指向私人檔案。
    if(lstatSync(input).isSymbolicLink())throw new Error('Firmware delivery cannot contain symbolic links');
    mkdirSync(dirname(join(destination,name)),{recursive:true});
    cpSync(input,join(destination,name));
  }
}
export function prepareRelease(parent=resolve(ROOT,'..','output','release')){
  mkdirSync(parent,{recursive:true});
  const build=mkdtempSync(join(parent,'build-')),project=join(build,'pump-dispatch');
  mkdirSync(project);
  // 只取程式與文件，不讀取使用中的 data、backups、.git 或環境設定。
  for(const name of ['public','src','test','docs','reference','scripts','README.md','package.json','.gitignore','.gitattributes','啟動網站.cmd','報告展示.cmd'])
    cpSync(join(ROOT,name),join(project,name),{recursive:true});
  copyFirmware(join(ROOT,'firmware'),join(project,'firmware'));
  const db=openDatabase(join(project,'data','pump-dispatch.sqlite'));
  let database;
  try{
    database={wards:db.prepare('SELECT COUNT(*) AS n FROM wards').get().n,
      devices:db.prepare('SELECT COUNT(*) AS n FROM devices').get().n,
      users:db.prepare('SELECT username,role,ward_id AS ward FROM users ORDER BY username').all(),
      sessions:db.prepare('SELECT COUNT(*) AS n FROM sessions').get().n,
      reservations:db.prepare('SELECT COUNT(*) AS n FROM reservations').get().n,
      manualLocations:db.prepare('SELECT COUNT(*) AS n FROM manual_locations').get().n,
      events:db.prepare('SELECT COUNT(*) AS n FROM events').get().n,
      bleObservations:db.prepare('SELECT COUNT(*) AS n FROM ble_observations').get().n,
      integrity:db.prepare('PRAGMA integrity_check').get().integrity_check};
    if(database.sessions||database.reservations||database.bleObservations||database.wards!==3||database.devices!==10||database.users.length!==4||database.events!==1||database.integrity!=='ok')throw new Error('交付資料不是乾淨教學資料。');
  }finally{db.close();}
  const files={};
  const walk=dir=>{for(const item of readdirSync(dir,{withFileTypes:true})){
    const path=join(dir,item.name);if(item.isDirectory())walk(path);
    else files[relative(project,path).replaceAll('\\','/')]=createHash('sha256').update(readFileSync(path)).digest('hex');
  }};walk(project);
  const {version}=JSON.parse(readFileSync(join(ROOT,'package.json'),'utf8'));
  writeFileSync(join(project,'RELEASE-MANIFEST.json'),JSON.stringify({version,createdAt:new Date().toISOString(),database,files},null,2));
  return {project,build,database,fileCount:Object.keys(files).length+1};
}
if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url))console.log(JSON.stringify(prepareRelease()));
