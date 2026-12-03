// 只播放後端固定教學情境；不產生 BLE 訊號、不自行挑選真實設備位置。
const $=id=>document.getElementById(id);
let user=null,csrf='',snapshot=null,busy=false,playing=false,timer=null,epoch=0,enabled=false,expiresAt=0;
const stateNames={avail:'可用',reserved:'已預約',inuse:'借用中',cleaning:'待清潔',repair:'維修中'};
const message=text=>{$('presentationMessage').textContent=text;};
function pause(){playing=false;clearTimeout(timer);timer=null;renderControls();}
function loginScreen(text=''){
  epoch++;pause();user=null;csrf='';snapshot=null;
  $('presentationWorkspace').hidden=true;$('presentationLogin').hidden=!enabled;
  $('presentationPassword').value='';$('presentationPassword').type='password';
  $('presentationShowPassword').textContent='顯示';$('presentationShowPassword').setAttribute('aria-pressed','false');message(text);
}
async function api(path,body){
  const response=await fetch(path,{method:body===undefined?'GET':'POST',credentials:'same-origin',cache:'no-store',
    headers:body===undefined?{}:{'Content-Type':'application/json','X-CSRF-Token':csrf},
    body:body===undefined?undefined:JSON.stringify(body),signal:AbortSignal.timeout(8000)});
  const data=await response.json();
  if(!response.ok){const error=new Error(data.error?.message||'無法取得模擬資料');error.status=response.status;throw error;}
  return data;
}
function renderControls(){
  const admin=user?.role==='admin';
  const canMove=!snapshot?.journey||(snapshot.journey.phase==='inuse'&&!snapshot.journey.blocked);
  for(const button of document.querySelectorAll('[data-scenario],#journeyRestore,#journeyActions button'))button.disabled=!admin||busy||!snapshot;
  for(const id of ['presentationPlay','presentationNext','presentationReset'])$(id).disabled=!admin||busy||!snapshot||!canMove;
  $('presentationNext').disabled||=!!snapshot?.complete;
  $('presentationPlay').textContent=playing?'暫停':snapshot?.complete?'重新播放':'播放情境';
  $('presentationLogout').disabled=busy;
  for(const button of document.querySelectorAll('[data-scenario]'))button.setAttribute('aria-pressed',String(button.dataset.scenario===snapshot?.scenarioId));
}
function drawChart(){
  const {samples,totalFrames,cursor}=snapshot;
  const x=frame=>47+frame*490/(totalFrames-1),y=rssi=>30+(-40-rssi)*2.2;
  const colors=['#1766a0','#ba7905','#248160'];
  let svg=[-40,-70,-100].map(value=>`<line x1="47" x2="537" y1="${y(value)}" y2="${y(value)}" stroke="#d8e3ec"/><text x="5" y="${y(value)+5}" fill="#60758a" font-size="13">${value}</text>`).join('');
  snapshot.gateways.forEach((gateway,index)=>{
    const rows=samples.filter(row=>row.gatewayId===gateway&&row.deviceId===snapshot.deviceId);
    let segments=[],segment=[];
    for(const row of rows){if(segment.length&&row.frame!==segment.at(-1).frame+1){segments.push(segment);segment=[];}segment.push(row);}
    if(segment.length)segments.push(segment);
    for(const segment of segments)svg+=`<polyline points="${segment.map(row=>`${x(row.frame)},${y(row.rssi)}`).join(' ')}" fill="none" stroke="${colors[index]}" stroke-width="3"${index===1?' stroke-dasharray="7 3"':''}/>`;
    svg+=rows.map(row=>`<circle cx="${x(row.frame)}" cy="${y(row.rssi)}" r="3.2" fill="${colors[index]}"/>`).join('');
  });
  if(cursor>=0)svg+=`<line x1="${x(cursor)}" x2="${x(cursor)}" y1="15" y2="184" stroke="#60758a" stroke-dasharray="3 4"/>`;
  svg+=`<text x="47" y="220" fill="#60758a" font-size="13">1 秒</text><text x="478" y="220" fill="#60758a" font-size="13">${totalFrames} 秒</text>`;
  $('rssiChart').innerHTML=svg;
}
function render(){
  if(!snapshot)return;
  $('presentationLogin').hidden=true;$('presentationWorkspace').hidden=false;
  $('presentationIdentity').textContent=`${user.displayName} · ${user.role==='admin'?'管理員，可操作情境':'護理人員，僅觀看'} · 訊號模擬模式`;
  const prediction=snapshot.prediction;
  $('predictionLabel').textContent=prediction.label;$('predictionReason').textContent=prediction.reason;
  $('predictionState').textContent=prediction.status==='estimate'?'訊號穩定':prediction.status==='unknown'?'無訊號':'等待訊號';
  $('predictionState').className='badge '+(prediction.status==='estimate'?'':prediction.status==='uncertain'?'uncertain':'neutral');
  for(const ward of ['A','B','C'])$('mapWard'+ward).classList.toggle('active',prediction.ward===ward);
  const positions={A:[133,125],B:[419,125],C:[705,125]};
  const point=positions[prediction.ward]||[419,222];
  $('positionMarker').setAttribute('transform',`translate(${point[0]},${point[1]})`);
  const selected=!snapshot.journey||snapshot.journey.recommendation?.ok;
  $('positionMarkerLabel').textContent=selected?(snapshot.deviceIds.length>1?`${snapshot.deviceIds.length} 台`:snapshot.deviceId)+' · '+(prediction.ward||'?'):'—';
  $('signalDevices').textContent=selected?'設備 '+snapshot.deviceIds.join('、'):'尚未選定設備';
  $('signalTitle').textContent=snapshot.journey?.source?`${snapshot.journey.direction==='return'?snapshot.journey.target:snapshot.journey.source} → ${snapshot.journey.direction==='return'?snapshot.journey.source:snapshot.journey.target} 病房`:'設備訊號';
  $('manualLocation').textContent=selected?snapshot.device.manualArea:'—';
  $('businessState').textContent=selected?(stateNames[snapshot.device.status]||snapshot.device.status):'—';
  for(let i=0;i<3;i++){
    const rssi=snapshot.currentRssi?.[i];$('rssi'+i).textContent=rssi===undefined?'無新觀測':`${rssi} dBm`;
    $('meter'+i).style.width=rssi===undefined?'0%':`${Math.max(0,Math.min(100,(rssi+100)/70*100))}%`;
  }
  $('scenarioDescription').textContent=snapshot.description;
  $('presentationProgress').textContent=snapshot.journey&&snapshot.journey.phase!=='inuse'&&snapshot.cursor<0?'等待取件':`情境時間 ${snapshot.elapsedSeconds}／${snapshot.totalFrames} 秒${snapshot.complete?' · 已播完':''}`;
  $('presentationActor').textContent=snapshot.run?`第 ${snapshot.run.id} 輪 · 建立：${snapshot.run.actorName} · 最近操作：${snapshot.run.lastActorName} · ${new Date(snapshot.run.updatedAt).toLocaleString('zh-TW',{timeZone:'Asia/Taipei'})}`:'尚無模擬操作';
  $('presentationData').textContent=JSON.stringify({deviceId:snapshot.deviceId,simulationSeconds:snapshot.elapsedSeconds,savedSamples:snapshot.samples.length,lastSamples:snapshot.samples.slice(-3).map(({frame,gatewayId,rssi,offsetSeconds})=>({frame,gatewayId,rssi,offsetSeconds}))},null,2);
  renderJourney();drawChart();renderControls();
}
function renderJourney(){
  const j=snapshot.journey;$('journeyWorkspace').hidden=!j;if(!j)return;
  const labels=['需求','推薦','預約','搬運','歸還','清潔'];
  const step={new:0,recommended:1,shortage:1,reserved:2,inuse:j.direction==='return'?4:3,cleaning:5,complete:6,cancelled:2}[j.phase];
  $('journeySteps').replaceChildren(...labels.map((label,index)=>{const li=document.createElement('li');li.textContent=label;li.className=index<step?'done':index===step?'current':'';if(index===step)li.setAttribute('aria-current','step');return li;}));
  $('journeyDemand').textContent=`${j.target} 病房 · ${j.qty} 台${j.crossOnly?' · 跨病房':''}`;
  const rec=j.recommendation;
  $('journeySource').textContent=j.source?`${j.source} 病房`:rec?.ok?`${rec.pick.w} 病房`:rec?'無法完整供應':'尚未推薦';
  $('journeyDevices').textContent=(j.deviceIds.length?j.deviceIds.join('、'):rec?.ok?rec.devices.join('、'):'—')+(j.requestId?' · '+j.requestId:'');
  const phases={new:'等待推薦',recommended:'待確認預約',shortage:'供應不足',reserved:'待取件',inuse:snapshot.complete?(j.direction==='return'?'回程已完成':'已抵達需求病房'):(j.direction==='return'?'歸還搬運中':'借用搬運中'),cleaning:'待清潔',complete:'已完成歸還與清潔',cancelled:'已取消'};
  $('journeyPhase').textContent=j.blocked?'借用狀態已變更':phases[j.phase];
  let reason='';
  if(rec?.ok){const source=rec.cands.find(c=>c.w===rec.pick.w);reason=rec.local?'優先使用本病房設備。':`由 ${rec.pick.w} 病房供應；借出後仍保留 ${source.n-j.qty} 台。`;}
  else if(rec)reason=`目前跨病房合計可外借 ${rec.total} 台，沒有單一病房能供應 ${j.qty} 台。`;
  if(j.blocked)reason='其他操作已改變這筆借用。請至設備借還確認，或還原模擬設備。';
  $('journeyReason').textContent=reason;
  $('journeyComparison').hidden=!rec;
  $('journeyCandidates').replaceChildren(...(rec?.cands||[]).map(c=>{const p=document.createElement('p');p.className='candidate';p.textContent=`${c.w} 病房 · ${c.min} 分鐘 · 可用 ${c.n} 台／可外借 ${c.lend} 台：${c.why}`;return p;}));
  const actions=[];
  if(['new','recommended','shortage'].includes(j.phase))actions.push(['recommend',rec?'重新取得推薦':'取得推薦']);
  if(j.phase==='recommended')actions.push(['reserve','確認預約']);
  if(j.phase==='reserved')actions.push(['pickup','確認取件並搬運'],['cancel','取消預約']);
  if(j.phase==='inuse'&&snapshot.complete)actions.push(j.direction==='outbound'?['returnTrip','開始歸還搬運']:['return','確認歸還']);
  if(j.phase==='cleaning')actions.push(['clean','完成清潔']);
  $('journeyActions').replaceChildren(...(j.blocked?[]:actions).map(([action,label],index)=>{const button=document.createElement('button');button.className='button'+(index===actions.length-1&&action!=='cancel'?' primary':'');button.textContent=label;button.addEventListener('click',async()=>{pause();if(await control(action)&&['pickup','returnTrip'].includes(action)){document.querySelector('.controls').scrollIntoView({block:'start'});playing=true;renderControls();void tick();}});return button;}));
}
async function refresh(){
  if(!user||busy)return;
  const currentEpoch=epoch,oldVersion=snapshot?.version;
  try{
    const data=await api('/api/presentation');if(currentEpoch!==epoch||busy||data.version<(snapshot?.version??-1)||data.businessRevision<(snapshot?.businessRevision??-1))return;
    if(data.user.id!==user.id||data.user.role!==user.role||data.user.ward!==user.ward||data.sessionExpiresAt!==expiresAt){
      pause();const session=await api('/api/auth/session');if(currentEpoch!==epoch)return;
      user=session.user;csrf=session.csrfToken;expiresAt=session.expiresAt;epoch++;message('登入身分已更新，請重新確認操作。');
    }
    if(playing&&oldVersion!==undefined&&data.version!==oldVersion){pause();message('模擬進度已由其他視窗更新，播放已暫停。');}
    snapshot=data;render();
  }catch(error){if(currentEpoch!==epoch)return;pause();if(error.status===401)loginScreen('登入已失效，請重新登入；播放已停止。');else message('連線中斷，播放已暫停。請確認連線後再播放。');}
}
async function control(action,scenarioId){
  if(busy||!snapshot)return false;
  const currentEpoch=epoch;busy=true;renderControls();
  try{
    const data=await api('/api/presentation/control',{action,...(scenarioId?{scenarioId}:{}),expectedVersion:snapshot.version,expectedRevision:snapshot.businessRevision});
    if(currentEpoch!==epoch)return false;snapshot=data;message('');render();return true;
  }catch(error){
    pause();if(currentEpoch!==epoch)return false;
    if(error.status===401)loginScreen('登入已失效，請重新登入；不自動重送操作。');
    else message(error.status===409?`${error.message} 已暫停，請同步後重新確認。`:error.status?error.message:'連線未確認，播放已停止。請先確認最新進度。');
    return false;
  }finally{busy=false;renderControls();}
}
async function tick(){
  if(!playing)return;
  const success=await control('next');
  if(!success||snapshot?.complete){pause();return;}
  if(playing)timer=setTimeout(()=>void tick(),1000/Number($('presentationSpeed').value));
}
async function start(){
  try{
    const health=await api('/api/health');enabled=health.presentationMode===true;
    $('setupNotice').hidden=enabled;
    if(!enabled){message('目前是日常網站，請另行啟動訊號模擬模式。');return;}
    const session=await api('/api/auth/session');user=session.user;csrf=session.csrfToken;expiresAt=session.expiresAt;epoch++;message('');await refresh();
  }catch(error){loginScreen(error.status===401?'請登入訊號模擬。':'無法連線，請確認模擬服務已啟動。');}
}
$('presentationLoginForm').addEventListener('submit',async event=>{
  event.preventDefault();if(busy)return;busy=true;$('presentationLoginButton').disabled=true;
  $('presentationPassword').type='password';$('presentationShowPassword').textContent='顯示';$('presentationShowPassword').setAttribute('aria-pressed','false');
  try{const session=await api('/api/auth/login',{username:$('presentationUsername').value.trim(),password:$('presentationPassword').value});user=session.user;csrf=session.csrfToken;expiresAt=session.expiresAt;epoch++;$('presentationPassword').value='';message('');}
  catch(error){message(error.status?error.message:'無法連線，請稍後再試。');$('presentationPassword').value='';}
  finally{busy=false;$('presentationLoginButton').disabled=false;if(user)await refresh();}
});
$('presentationShowPassword').addEventListener('click',()=>{
  const visible=$('presentationPassword').type==='password';$('presentationPassword').type=visible?'text':'password';
  $('presentationShowPassword').textContent=visible?'隱藏':'顯示';$('presentationShowPassword').setAttribute('aria-pressed',String(visible));
});
$('presentationLogout').addEventListener('click',async()=>{pause();try{await api('/api/auth/logout',{});loginScreen('已登出訊號模擬。');}catch(error){message(error.message);}});
for(const button of document.querySelectorAll('[data-scenario]'))button.addEventListener('click',async()=>{pause();await control('select',button.dataset.scenario);});
$('journeyRestore').addEventListener('click',async()=>{pause();if(window.confirm('將模擬庫的 10 台設備還原，結束進行中的預約與借用；保留帳號及歷史紀錄。'))await control('resetDevices');});
$('presentationPlay').addEventListener('click',async()=>{if(playing){pause();return;}if(snapshot.complete&&!await control('reset'))return;playing=true;renderControls();void tick();});
$('presentationNext').addEventListener('click',async()=>{pause();await control('next');});
$('presentationReset').addEventListener('click',async()=>{pause();await control('reset');});
document.addEventListener('visibilitychange',()=>{if(document.hidden)pause();else void refresh();});
setInterval(()=>{if(!document.hidden&&!playing)void refresh();},2000);
void start();
