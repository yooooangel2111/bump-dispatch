import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import assert from 'node:assert/strict';
import { after } from 'node:test';
import { openDatabase } from '../src/db.js';
import { getState,reserveDevices as reserve,transitionDevice as transition,recordManualLocation as location,resetDemo as reset } from '../src/service.js';
import { createApp } from '../src/server.js';

export const demand = {target:'A',qty:1,crossOnly:false};
export function memoryDb(t) { const db=openDatabase(':memory:');t.after(()=>db.close());return db; }
export function state(db, input=demand) { return getState(db,input); }
export function selected(db, input=demand) {
  const s=state(db,input);
  return {...input,devices:s.recommendation.devices.map(id=>({id,version:s.devices.find(d=>d.id===id).version}))};
}
export function version(db,id) { return db.prepare('SELECT version FROM devices WHERE id=?').get(id).version; }
// 舊有業務測試仍走真實權限檢查，明確使用已建立的管理員身分。
export const reserveDevices=(db,input)=>reserve(db,input,{id:'admin'});
export const transitionDevice=(db,id,action,input)=>transition(db,id,action,input,{id:'admin'});
export const recordManualLocation=(db,id,input)=>location(db,id,input,{id:'admin'});
export const resetDemo=(db,input)=>reset(db,input,{id:'admin'});
const temporaryDirectories=new Set();
// 在檔案最外層登記 hook，等所有個別測試的連線清理完才刪除暫存目錄。
after(()=>{
  for(const dir of temporaryDirectories){
    // 只清除本測試建立的暫存子目錄，先驗證絕對路徑邊界。
    assert.equal(dirname(resolve(dir)),resolve(tmpdir()));
    assert.ok(resolve(dir).startsWith(join(resolve(tmpdir()),'pump-dispatch-test-')));
    rmSync(dir,{recursive:true,force:true});
  }
});
export function temporaryDb(t) {
  const dir=mkdtempSync(join(tmpdir(),'pump-dispatch-test-'));
  temporaryDirectories.add(dir);
  return join(dir,'test.sqlite');
}
export async function httpApp(t,dbPath=':memory:',options={}) {
  const app=createApp({dbPath,...options.server});
  await new Promise((resolve,reject)=>{app.server.once('error',reject);app.server.listen(0,'127.0.0.1',resolve);});
  let closed=false;
  const close=async()=>{
    if(closed)return;closed=true;
    if(app.server.listening)await new Promise(resolve=>{app.server.close(resolve);app.server.closeAllConnections();});
    app.db.close();
  };
  t.after(close);
  const base=`http://127.0.0.1:${app.server.address().port}`;
  const session=client(base);
  if(options.login!==false)assert.equal((await session.login()).status,200);
  return {...app,base,...session,close};
}
export function client(base){
  const credentials={cookie:'',csrfToken:''};
  const request=async(path,body,options={})=>{
    const response=await fetch(base+path,{method:body===undefined?'GET':'POST',
      body:body===undefined?undefined:JSON.stringify(body),...options,
      headers:{...(body===undefined?{}:{'Content-Type':'application/json'}),
        ...(credentials.cookie?{Cookie:credentials.cookie}:{}),
        ...(credentials.csrfToken?{'X-CSRF-Token':credentials.csrfToken}:{}),...options.headers}});
    const result=await response.json(),cookie=response.headers.get('set-cookie');
    if(cookie)credentials.cookie=cookie.split(';')[0];
    if(result.csrfToken)credentials.csrfToken=result.csrfToken;
    return {status:response.status,body:result,headers:response.headers};
  };
  const login=(username='admin',password='PumpDemo2026!')=>request('/api/auth/login',{username,password});
  return {request,login,credentials};
}
