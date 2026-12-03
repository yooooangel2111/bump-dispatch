import { resolve,dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createApp } from '../src/server.js';

const root=resolve(dirname(fileURLToPath(import.meta.url)),'..');
const port=Number(process.env.PORT??3001);
if(!Number.isInteger(port)||port<1||port>65535)throw new Error('PORT 必須是 1 至 65535。');
const dbPath=process.env.PRESENTATION_DB_PATH||resolve(root,'data','presentation.sqlite');
const app=createApp({dbPath,presentationMode:true});
app.server.on('error',error=>{console.error(`展示啟動失敗：${error.message}`);app.db.close();process.exitCode=1;});
app.server.listen(port,'127.0.0.1',()=>{
  console.log(`報告展示：http://127.0.0.1:${port}/presentation`);
  console.log(`獨立教學資料庫：${resolve(dbPath)}\n所有訊號均為教學情境資料，非 BLE 實測；不寫入日常資料。`);
});
const stop=()=>app.server.close(()=>{app.db.close();process.exitCode=0;});
process.on('SIGINT',stop);process.on('SIGTERM',stop);
