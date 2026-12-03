import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync,mkdirSync,readdirSync,readFileSync,writeFileSync } from 'node:fs';
import { dirname,join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { createHash } from 'node:crypto';
import { prepareRelease,copyFirmware } from '../scripts/prepare-release.js';
import { temporaryDb } from './helpers.js';

test('交付包從全新資料庫產生，只有教學帳號與初始設備，沒有 session、備份或私人操作紀錄',t=>{
  const result=prepareRelease(dirname(temporaryDb(t))),root=result.project;
  assert.equal(result.database.sessions,0);assert.equal(result.database.reservations,0);
  assert.equal(existsSync(join(root,'backups')),false);assert.equal(existsSync(join(root,'.git')),false);
  assert.equal(existsSync(join(root,'.env')),false);
  assert.deepEqual(readdirSync(join(root,'data')),['pump-dispatch.sqlite']);
  const db=new DatabaseSync(join(root,'data','pump-dispatch.sqlite'),{readOnly:true});
  try{
    assert.equal(db.prepare('SELECT COUNT(*) AS n FROM users').get().n,4);
    assert.ok(db.prepare('SELECT is_demo FROM users').all().every(u=>u.is_demo===1));
    assert.equal(db.prepare('SELECT actor_name FROM events').get().actor_name,'系統初始化');
    assert.equal(db.prepare("SELECT COUNT(*) AS n FROM manual_locations WHERE source='manual'").get().n,0);
  }finally{db.close();}
  const manifest=JSON.parse(readFileSync(join(root,'RELEASE-MANIFEST.json'),'utf8'));
  assert.ok(manifest.files['docs/版本更新簡介.pdf']);assert.ok(manifest.files['src/auth.js']);
  assert.ok(manifest.files['test/auth.test.js']);assert.equal(manifest.database.sessions,0);
  assert.ok(manifest.files['firmware/ble_tag/ble_tag.ino']);
  assert.ok(manifest.files['firmware/ble_gateway/ble_gateway.ino']);
  assert.ok(manifest.files['firmware/libraries/PumpProtocol/src/PumpProtocol.h']);
  assert.ok(manifest.files['firmware/versions.json']);
  assert.ok(manifest.files['啟動網站.cmd']);
  assert.ok(manifest.files['docs/完整專案與程式碼圖解.pdf']);
  assert.ok(manifest.files['public/presentation.js']);assert.ok(manifest.files['src/presentation.js']);
  assert.ok(manifest.files['test/presentation.test.js']);assert.ok(manifest.files['報告展示.cmd']);
  assert.ok(manifest.files['src/journey.js']);assert.ok(manifest.files['test/journey.test.js']);
  assert.ok(manifest.files['docs/assets/ui/09-loan-journey.jpg']);
  assert.ok(manifest.files['.gitattributes']);
  assert.ok(manifest.files['docs/pump-dispatch-專案製作簡介摘要.pdf']);
  const summary=JSON.parse(readFileSync(join(root,'docs','SUMMARY-COVERAGE.json'),'utf8'));
  assert.equal(summary.version,manifest.version);assert.equal(summary.sections.length,6);
  assert.ok(summary.iotPages.length>=summary.contentPages/2);
  for(const snippet of summary.codeFigures)assert.equal(createHash('sha256').update(readFileSync(join(root,snippet.file))).digest('hex'),snippet.sourceSha256,snippet.file+' 摘要程式來源');
  for(const [name,hash] of Object.entries(manifest.files))assert.equal(createHash('sha256').update(readFileSync(join(root,name))).digest('hex'),hash,name+' 新版交付雜湊');
  const coverage=JSON.parse(readFileSync(join(root,'docs','GUIDE-COVERAGE.json'),'utf8'));
  // 使用者要求完整圖解先凍結：保留原版來源核對，不能把舊書當成新版完整覆蓋。
  let documentedFiles={...manifest.files,'RELEASE-MANIFEST.json':null};
  if(coverage.version!==manifest.version){
    const status=JSON.parse(readFileSync(join(root,'docs','GUIDE-STATUS.json'),'utf8'));
    assert.equal(status.pendingUpdate,true);assert.equal(status.reason,'user_requested_freeze');
    assert.equal(status.currentProjectVersion,manifest.version);assert.equal(status.pdfVersion,coverage.version);
    assert.equal(createHash('sha256').update(readFileSync(join(root,'docs','完整專案與程式碼圖解.pdf'))).digest('hex'),status.pdfSha256);
    documentedFiles=status.baselineFiles;
    const changedCode=Object.keys(manifest.files).filter(name=>{
      const code=/\.(js|html|css|sql|ino|cpp|h|cmd|ps1)$/.test(name)||['package.json','.gitignore','firmware/versions.json','firmware/libraries/PumpProtocol/library.properties'].includes(name);
      return code&&coverage.files[name]?.sourceSha256!==manifest.files[name];
    }).sort();
    assert.deepEqual(status.uncoveredCodeFiles.sort(),changedCode);
  }
  assert.deepEqual(Object.keys(coverage.files).sort(),Object.keys(documentedFiles).sort());
  for(const [name,item] of Object.entries(coverage.files)){
    assert.ok(item.page>=1&&item.page<=coverage.pdfPages,name);
    if(item.type!=='code')continue;
    assert.equal(item.sourceSha256,documentedFiles[name],name+' 圖解必須對應其標示版本的原始碼');
    let next=1;
    for(const section of item.sections){assert.equal(section.startLine,next,name);assert.ok(section.endLine>=section.startLine);assert.ok(section.pages.length>0);next=section.endLine+1;}
    assert.equal(next,item.sourceLines+1,name+' 必須完整涵蓋每一行');
  }
  for(const name of Object.keys(manifest.files)){
    if(/\.(js|html|css|sql|ino|cpp|h|cmd|ps1)$/.test(name)||['package.json','.gitignore','.gitattributes','firmware/versions.json','firmware/libraries/PumpProtocol/library.properties'].includes(name))assert.equal(coverage.files[name]?.type,'code',name+' 不可漏掉程式圖解');
  }
  assert.equal(manifest.version,JSON.parse(readFileSync(new URL('../package.json',import.meta.url),'utf8')).version);
});

test('韌體交付只含公開範本及原始碼，排除真實設定、金鑰、工具鏈及大型編譯產物',t=>{
  const parent=dirname(temporaryDb(t)),source=join(parent,'source'),destination=join(parent,'delivery');
  const samples={
    'ble_gateway/ble_gateway.ino':'sketch',
    'ble_gateway/config.example.h':'public-template',
    'ble_gateway/config.h':'PRIVATE_WIFI_PASSWORD',
    'ble_gateway/pump_gateway_config.h':'PRIVATE_GATEWAY_TOKEN',
    'ble_tag/pump_tag_config.h':'PRIVATE_TAG_CONFIG',
    'ble_tag/secrets.h':'PRIVATE_KEY',
    'build/ble_gateway/firmware.bin':'compiled-binary',
    '.arduino-tools/compiler.exe':'toolchain',
    'verification/private.log':'PRIVATE_TOKEN'
  };
  for(const [name,content] of Object.entries(samples)){
    mkdirSync(dirname(join(source,name)),{recursive:true});writeFileSync(join(source,name),content);
  }
  copyFirmware(source,destination);
  assert.equal(readFileSync(join(destination,'ble_gateway/config.example.h'),'utf8'),'public-template');
  assert.equal(readFileSync(join(destination,'ble_gateway/ble_gateway.ino'),'utf8'),'sketch');
  for(const name of Object.keys(samples).filter(name=>!['ble_gateway/ble_gateway.ino','ble_gateway/config.example.h'].includes(name)))assert.equal(existsSync(join(destination,name)),false,name);
});
