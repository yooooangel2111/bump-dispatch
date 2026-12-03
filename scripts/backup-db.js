import { DatabaseSync,backup } from 'node:sqlite';
import { existsSync,mkdirSync,writeFileSync } from 'node:fs';
import { dirname,resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export async function backupDatabase(sourcePath,destination){
  if(resolve(sourcePath)===resolve(destination)||existsSync(destination))throw new Error('備份目的地已存在或等同來源；拒絕覆寫。');
  mkdirSync(dirname(resolve(destination)),{recursive:true});
  const source=new DatabaseSync(sourcePath,{readOnly:true});
  try{await backup(source,destination);}finally{source.close();}
  const verify=new DatabaseSync(destination,{readOnly:true});
  try{
    const integrity=verify.prepare('PRAGMA integrity_check').get().integrity_check;
    const foreignKeys=verify.prepare('PRAGMA foreign_key_check').all();
    if(integrity!=='ok'||foreignKeys.length)throw new Error('備份完整性檢查失敗。');
    return {destination:resolve(destination),method:'SQLite online backup API',integrity,foreignKeys};
  }finally{verify.close();}
}
if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url)){
  const root=resolve(dirname(fileURLToPath(import.meta.url)),'..');
  const filename=`pump-dispatch-${new Date().toISOString().replace(/[:.]/g,'-')}.sqlite`;
  const report=await backupDatabase(process.env.DB_PATH||resolve(root,'data','pump-dispatch.sqlite'),resolve(root,'backups',filename));
  writeFileSync(report.destination+'.json',JSON.stringify(report,null,2));
  console.log(JSON.stringify(report,null,2));
}
