// 此檔保留原 HTML 的畫面與操作。設備資料、推薦與狀態轉換均由 API 提供。
{
const ST={avail:'可用',reserved:'已預約',inuse:'借用中',cleaning:'待清潔',repair:'維修中'};
const ORDER={reserved:0,inuse:1,cleaning:2,repair:3,avail:4};
const $=id=>document.getElementById(id);
const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const hms=d=>new Date(d).toLocaleTimeString('zh-TW',{hour12:false,timeZone:'Asia/Taipei'});
const dateTime=d=>new Date(d).toLocaleString('zh-TW',{hour12:false,timeZone:'Asia/Taipei'});
const S={tab:location.hash==='#devices'?'devices':'dispatch',target:'A',qty:1,crossOnly:false,
  flash:'',returnSel:{},devices:[],wards:[],summaries:[],areas:[],log:[],revision:null,
  recommendation:null,snapshotKey:null,online:false,busy:false,eventCount:0,user:null,csrfToken:'',expiresAt:0};
let sessionEpoch=0,authBusy=false;
const isAdmin=()=>S.user?.role==='admin';
const dev=id=>S.devices.find(x=>x.id===id);
const summary=w=>S.summaries.find(x=>x.w===w);
const available=w=>(summary(w)?.availableIds||[]).map(dev);
const demandKey=()=>JSON.stringify([S.target,S.qty,S.crossOnly]);
function setPasswordVisible(visible){
  $('password').type=visible?'text':'password';
  const button=$('togglePassword');button.textContent=visible?'隱藏':'顯示';
  button.setAttribute('aria-label',visible?'隱藏密碼':'顯示密碼');
  button.setAttribute('aria-pressed',String(visible));
}
function clearPassword(){$('password').value='';setPasswordVisible(false);}

function renderWards(rec){
  $('wards').innerHTML=S.wards.map(ward=>{
    const w=ward.id,m=summary(w),av=available(w),n=av.length,lend=m.lend;
    const pend=m.pendingIds.map(dev),c=k=>m.counts[k];
    const isT=w===S.target,isS=rec?.ok&&rec.pick.w===w;
    return `<article class="ward${isT?' target':''}${isS?' source':''}">
      <h3>${w} 病房 ${isT?'<span class="flag t">需求病房</span>':''}${isS?'<span class="flag s">推薦來源</span>':''}</h3>
      <div class="nums"><div class="${n===0?'zero':''}"><b>${n}</b><span>登錄可用</span></div><div><b>${m.reserve}</b><span>最低保留</span></div><div class="lend${lend===0?' zero':''}"><b>${lend}</b><span>可外借</span></div></div>
      <div class="chips">可借清單：${n?av.map(x=>`<span class="chip">${x.id}</span>`).join(''):'無可用設備'}</div>
      ${pend.length?`<div class="mini">位置待確認：${pend.map(x=>`${x.id}（帳上可用，登錄位置 ${esc(x.loc)}）`).join('、')}</div>`:''}
      <div class="mini">借用中 ${c('inuse')} · 已預約外借 ${c('reserved')} · 待清潔 ${c('cleaning')} · 維修中 ${c('repair')}</div>
    </article>`;
  }).join('');
}

function renderRec(rec){
  $('targetSeg').innerHTML=S.wards.map(w=>`<button aria-pressed="${w.id===S.target}" data-target="${w.id}">${w.id}</button>`).join('');
  $('qtyOut').textContent=S.qty;
  $('qMinus').disabled=S.qty<=1||S.busy;
  $('qPlus').disabled=S.qty>=5||S.busy;
  $('crossOnly').checked=S.crossOnly;
  $('flash').innerHTML=S.flash?`<div class="flash">${esc(S.flash)}</div>`:'';
  if(!rec){$('rec').innerHTML='<div class="empty">'+(S.online?'正在取得伺服器推薦…':'尚未取得最新資料，請確認伺服器連線。')+'</div>';return;}
  const own=S.crossOnly?0:available(S.target).length;
  const mode=S.crossOnly?'<span class="modetag">只查跨病房</span>':'';
  const kicker=`<div class="rec-context"><span>${S.target} 病房需求</span>${mode}</div>`;
  const expanded=$('rec').querySelector('.rec-details')?.open?' open':'';
  // 僅整理後端回傳的比較結果；不在前端重新選擇來源或改變調度規則。
  const rows=rec.cands.map(c=>{
    const picked=rec.ok&&!rec.local&&rec.pick.w===c.w;
    const label=picked?'推薦':c.ok?'可供應':'不足';
    return `<tr><th scope="row">${c.w} 病房</th><td>${c.min} 分鐘</td><td>${c.lend} 台</td><td><span class="v ${picked?'y':c.ok?'s':'n'}">${label}</span></td></tr>`;
  }).join('');
  const explanation=rec.ok?rec.why:rec.total>=S.qty
    ?`各病房合計可外借 ${rec.total} 台，但沒有單一來源能完整供應 ${S.qty} 台；目前不拆單。`
    :`需求 ${S.qty} 台，其他病房合計可外借 ${rec.total} 台。`;
  const ownNote=!rec.local&&own?`<p class="note">本病房另有 ${own} 台登錄可用；跨病房需求須由單一來源供應。</p>`:'';
  const details=`<details class="rec-details"${expanded}><summary>查看病房比較與原因</summary>
    <div class="scroll"><table class="rec-comparison"><caption>跨病房來源比較</caption><thead><tr><th scope="col">病房</th><th scope="col">步行時間</th><th scope="col">可外借</th><th scope="col">結果</th></tr></thead><tbody>${rows}</tbody></table></div>
    <p class="rec-explanation">${esc(explanation)}</p>${ownNote}</details>`;
  if(rec.ok){
    const title=rec.local?'使用本病房設備':`建議向 ${rec.pick.w} 病房借用`;
    const reason=rec.local?'設備足夠，無需跨病房借用。':`最近且足量的來源，借出後仍有 ${rec.pick.n-S.qty} 台可用。`;
    $('rec').innerHTML=`<div class="rec ok">${kicker}<h3 class="rec-title">${title}</h3>
      <dl class="rec-facts"><div class="rec-devices"><dt>設備</dt><dd>${rec.devices.map(i=>`<span class="rec-device">${esc(i)}</span>`).join(' ')}</dd></div>
      <div><dt>數量</dt><dd>${S.qty} 台</dd></div><div><dt>步行時間</dt><dd>${rec.local?'同病房':`${rec.pick.min} 分鐘`}</dd></div></dl>
      <p class="rec-reason">${esc(reason)}</p>
      <div class="rec-actions"><button class="btn pri big" id="reserveBtn">確認預約</button><span>預約後再確認取件</span></div>${details}</div>`;
  }else{
    const reason=rec.total>=S.qty?`需要 ${S.qty} 台，沒有單一病房可借足。`:`需要 ${S.qty} 台，其他病房合計僅可外借 ${rec.total} 台。`;
    $('rec').innerHTML=`<div class="rec fail">${kicker}<h3 class="rec-title">目前無法一次借足</h3>
      <p class="rec-reason">${reason}</p><p class="note">可減少數量，或稍後再試。</p>${details}</div>`;
  }
}

function retDefault(x){const m=/^([ABC]) 病房$/.exec(x.loc);return S.returnSel[x.id]||(m?m[1]:x.usedBy||x.ward);}
function where(x){
  if(x.status==='reserved')return `${x.src} 病房 → 預約給 ${x.usedBy} 病房`;
  if(x.status==='inuse')return `${x.usedBy} 病房使用中`;
  if(x.status==='avail'&&!x.locMatchesWard)return `${x.ward} 病房（登錄位置待確認，未計入可用）`;
  return `${x.ward} 病房`+(x.status==='avail'?'':'（未計入可用）');
}
function actions(x){
  if(!isAdmin()&&(!['reserved','inuse'].includes(x.status)||x.usedBy!==S.user?.ward))return `<span class="mini">${['cleaning','repair','avail'].includes(x.status)?'管理員處理':'其他病房處理'}</span>`;
  if(x.status==='reserved')return `<button class="btn pri" data-act="pickup" data-id="${x.id}">確認取件</button><button class="btn" data-act="cancel" data-id="${x.id}">取消預約</button>`;
  if(x.status==='inuse'){const r=retDefault(x);return `<select data-retsel="${x.id}" aria-label="${x.id} 歸還病房">${S.wards.map(w=>`<option value="${w.id}"${w.id===r?' selected':''}>歸還至 ${w.id} 病房</option>`).join('')}</select><button class="btn pri" data-act="return" data-id="${x.id}">歸還</button>`;}
  if(x.status==='cleaning')return `<button class="btn pri" data-act="clean" data-id="${x.id}">清潔完成</button>`;
  if(x.status==='repair')return `<button class="btn" data-act="fixed" data-id="${x.id}">維修完成</button>`;
  return `<button class="btn" data-act="torepair" data-id="${x.id}">送修</button>`;
}
function rowHtml(x,full){
  return `<tr class="${x.req&&x.status!=='avail'?'hl':''}"><td class="id">${x.id}</td><td><span class="st ${x.status}">${ST[x.status]}</span></td><td>${where(x)}</td>
    ${full?`<td>${esc(x.loc)}</td><td class="time" title="${esc(dateTime(x.locTime))}">${dateTime(x.locTime)}</td>`:`<td>${x.req?esc(x.req):'—'}</td>`}<td><div class="acts">${actions(x)}</div></td></tr>`;
}
function renderActive(){
  const rows=S.devices.filter(x=>['reserved','inuse','cleaning'].includes(x.status)).sort((a,b)=>ORDER[a.status]-ORDER[b.status]||a.id.localeCompare(b.id));
  $('activeWrap').innerHTML=rows.length?`<div class="scroll"><table class="stack"><thead><tr><th>設備</th><th>狀態</th><th>位置／歸屬</th><th>預約單</th><th>操作</th></tr></thead><tbody>${rows.map(x=>rowHtml(x,false)).join('')}</tbody></table></div>`:'<div class="empty">目前沒有預約、借用或待清潔的設備。</div>';
}
function renderDevices(){
  $('devWrap').innerHTML=`<div class="scroll"><table class="stack"><thead><tr><th>設備</th><th>狀態</th><th>歸屬／計入病房</th><th>登錄位置</th><th>位置登錄時間</th><th>操作</th></tr></thead><tbody>${S.devices.map(x=>rowHtml(x,true)).join('')}</tbody></table></div>`;
  const sd=$('simDev').value,sa=$('simArea').value;
  $('simDev').innerHTML=S.devices.map(x=>`<option value="${x.id}">${x.id}（${ST[x.status]}・${esc(x.loc)}）</option>`).join('');
  $('simArea').innerHTML=S.areas.map(a=>`<option>${a}</option>`).join('');
  $('simDev').value=sd||'P07';$('simArea').value=sa||'A 病房';
}
function renderLog(){
  $('log').innerHTML=S.log.map(e=>`<li><time>${dateTime(e.t)}</time><div class="log-person"><b>${esc(e.actorName||'舊版紀錄')}</b><span class="k">${esc(e.kind)}</span><span>${esc(e.deviceId||e.reservationId||'展示資料')}</span></div><details class="log-detail"><summary>查看詳情</summary><p>${esc(e.text)}</p></details></li>`).join('');
  $('logCount').textContent=`顯示最近 ${S.log.length} 筆／共 ${S.eventCount} 筆；完整歷史保存在資料庫。`;
}
function renderTabs(){
  for(const t of ['dispatch','devices']){$('tab-'+t).setAttribute('aria-selected',S.tab===t);$('view-'+t).hidden=S.tab!==t;}
}
function updateControls(){
  $('presentationBanner').hidden=!S.presentationMode;
  const signed=!!S.user,locked=S.busy||!S.online||!signed;
  $('loginView').hidden=signed;$('appMain').hidden=!signed;$('appTabs').hidden=!signed;
  $('userBar').hidden=!signed;$('refreshBtn').hidden=!signed;$('resetBtn').hidden=!isAdmin();
  $('adminLocationPanel').hidden=!isAdmin();$('logoutBtn').disabled=S.busy||authBusy;
  $('userIdentity').textContent=signed?`${S.user.displayName} · ${isAdmin()?'管理人員 · 全部病房':`護理人員 · ${S.user.ward} 病房`}`:'';
  for(const b of document.querySelectorAll('[data-act],#reserveBtn,#simBtn,#resetBtn'))b.disabled=locked;
  for(const b of document.querySelectorAll('[data-target],#crossOnly,#simDev,#simArea,[data-retsel]'))b.disabled=S.busy||!signed||(b.dataset.target&&!isAdmin()&&b.dataset.target!==S.user.ward);
  $('refreshBtn').disabled=S.busy;
  $('connection').textContent=!signed?'請先登入':S.busy?'正在儲存，請稍候…':S.online?`已連線 · ${hms(S.serverTime)} 更新 · 每 2 秒同步`:'連線中斷或尚未連線 · 暫停寫入，將自動重試';
}
function render(){
  renderTabs();renderWards(S.recommendation);renderRec(S.recommendation);renderActive();renderDevices();renderLog();updateControls();
}
let toastTimer;
function toast(message){const t=$('toast');t.textContent=message;t.classList.add('on');clearTimeout(toastTimer);toastTimer=setTimeout(()=>t.classList.remove('on'),4000);}

async function api(path,body){
  const response=await fetch(path,{method:body===undefined?'GET':'POST',cache:'no-store',
    credentials:'same-origin',headers:body===undefined?{}:{'Content-Type':'application/json',...(S.csrfToken?{'X-CSRF-Token':S.csrfToken}:{})},
    body:body===undefined?undefined:JSON.stringify(body),signal:AbortSignal.timeout(8000)});
  const result=await response.json();
  if(!response.ok){const error=new Error(result.error?.message||'伺服器操作失敗');error.status=response.status;error.code=result.error?.code;throw error;}
  return result;
}
let refreshSerial=0,inFlight=0;
function showLogin(message=''){
  ++sessionEpoch;++refreshSerial;
  Object.assign(S,{user:null,csrfToken:'',expiresAt:0,online:false,busy:false,devices:[],wards:[],summaries:[],areas:[],log:[],eventCount:0,revision:null,recommendation:null,snapshotKey:null,flash:'',returnSel:{}});
  clearPassword();$('loginMessage').textContent=message;render();
}
async function acceptSession(data,message=''){
  ++sessionEpoch;++refreshSerial;
  Object.assign(S,{user:data.user,csrfToken:data.csrfToken,expiresAt:data.expiresAt,target:data.user.ward||'A',qty:1,crossOnly:false,returnSel:{},flash:message,snapshotKey:null,recommendation:null,online:false,busy:false});
  clearPassword();$('loginMessage').textContent='';render();await refresh();
}
async function restoreSession(message=''){
  const epoch=sessionEpoch;
  try{const result=await api('/api/auth/session');if(epoch===sessionEpoch)await acceptSession(result,message);}
  catch(error){if(epoch!==sessionEpoch)return;showLogin(error.status===401?(message?'登入已失效，請重新登入。':''):'無法連線，請確認伺服器後再登入。');}
}
async function refresh(announce=false){
  if(!S.user)return;
  const serial=++refreshSerial,key=demandKey(),epoch=sessionEpoch;inFlight++;
  try{
    const query=new URLSearchParams({target:S.target,qty:S.qty,crossOnly:S.crossOnly});
    const data=await api('/api/state?'+query);
    if(serial!==refreshSerial||key!==demandKey()||epoch!==sessionEpoch)return;
    if(data.user.id!==S.user.id||data.user.role!==S.user.role||data.user.ward!==S.user.ward||data.sessionExpiresAt!==S.expiresAt){await restoreSession('登入身分已更新，請重新確認需求。');return;}
    const redraw=S.revision!==data.revision||S.snapshotKey!==key||!S.online;
    Object.assign(S,{...data,online:true,snapshotKey:key});
    // 相同資料只更新連線文字，避免每 2 秒重建表格而打斷下拉選單操作。
    if(redraw)render();else updateControls();
    if(announce)toast('已取得最新資料');
  }catch(error){
    if(serial!==refreshSerial)return;
    if(error.status===401){showLogin('登入已失效，請重新登入。尚未確認的預約不會自動送出。');return;}
    S.online=false;updateControls();if(announce)toast(error.message);
  }finally{inFlight--;}
}

async function mutate(path,body,onSuccess){
  if(S.busy||!S.online||!S.user)return;
  const epoch=sessionEpoch;
  S.busy=true;++refreshSerial;updateControls();
  try{
    const result=await api(path,body);
    if(epoch!==sessionEpoch)return;
    onSuccess?.(result);toast(result.message||'操作已儲存');
  }catch(error){
    if(epoch!==sessionEpoch)return;
    if(error.status===401){showLogin('登入已失效，請重新登入後再次確認操作。');return;}
    if(error.code==='CSRF_REJECTED'){await restoreSession('登入驗證已更新，請重新確認操作。');return;}
    if(!error.status){S.online=false;toast('連線未確認；操作可能已儲存。請先同步最新資料，再決定是否重試。');}
    else toast(error.message);
    if(error.status===409)S.flash='其他操作已更新資料，已重新取得最新狀態；請再次確認。';
  }finally{
    if(epoch===sessionEpoch){await refresh();S.busy=false;render();}
  }
}
function changeDemand(){S.flash='';S.recommendation=null;render();void refresh();}

document.addEventListener('click',e=>{
  const b=e.target.closest('button');if(!b||b.disabled)return;
  if(b.id==='togglePassword'){setPasswordVisible($('password').type==='password');return;}
  if(b.id==='logoutBtn'){
    if(authBusy)return;authBusy=true;updateControls();
    void api('/api/auth/logout',{}).then(()=>showLogin('已登出。')).catch(async error=>{
      if(error.status===401)showLogin('登入已失效，請重新登入。');
      else if(error.code==='CSRF_REJECTED')await restoreSession('登入身分已更新，請再次按登出。');
      else toast('無法確認登出，請確認連線後重試。');
    }).finally(()=>{authBusy=false;updateControls();});return;
  }
  if(b.dataset.tab){S.tab=b.dataset.tab;history.replaceState(null,'','#'+S.tab);renderTabs();return;}
  if(b.dataset.target){if(!isAdmin()&&b.dataset.target!==S.user?.ward)return;S.target=b.dataset.target;changeDemand();return;}
  if(b.id==='qMinus'||b.id==='qPlus'){S.qty=Math.min(5,Math.max(1,S.qty+(b.id==='qPlus'?1:-1)));changeDemand();return;}
  if(b.id==='refreshBtn'){void refresh(true);return;}
  if(b.id==='reserveBtn'){
    if(!S.recommendation?.ok||S.snapshotKey!==demandKey())return;
    const devices=S.recommendation.devices.map(id=>({id,version:dev(id).version}));
    void mutate('/api/reservations',{target:S.target,qty:S.qty,crossOnly:S.crossOnly,devices},r=>{
      S.flash=`已建立預約 ${r.requestId}：${r.deviceIds.join('、')}（${r.source} → ${r.target}）。請至下方按「確認取件」。`;
    });return;
  }
  if(b.id==='simBtn'){
    const x=dev($('simDev').value);if(!x)return;
    void mutate(`/api/devices/${x.id}/manual-location`,{area:$('simArea').value,version:x.version},()=>{S.flash='人工位置已登錄。';});return;
  }
  if(b.id==='resetBtn'){
    if(!confirm('重設會將所有瀏覽器共用的 10 台設備回復教學初始狀態，並結束目前預約與借用。歷史紀錄會保留。確定重設？'))return;
    void mutate('/api/demo/reset',{expectedRevision:S.revision},()=>{S.flash='已回復教學初始資料，歷史紀錄仍保留。';S.returnSel={};});return;
  }
  if(b.dataset.act){
    const x=dev(b.dataset.id);if(!x)return;
    const body={version:x.version};if(b.dataset.act==='return')body.ward=retDefault(x);
    void mutate(`/api/devices/${x.id}/actions/${b.dataset.act}`,body,()=>{if(b.dataset.act==='return')delete S.returnSel[x.id];});
  }
});
$('loginForm').addEventListener('submit',async e=>{
  e.preventDefault();if(authBusy)return;authBusy=true;$('loginBtn').disabled=true;$('togglePassword').disabled=true;setPasswordVisible(false);$('loginMessage').textContent='正在登入…';
  const epoch=sessionEpoch;
  try{const result=await api('/api/auth/login',{username:$('username').value.trim(),password:$('password').value});if(epoch===sessionEpoch)await acceptSession(result);}
  catch(error){if(epoch===sessionEpoch){clearPassword();$('loginMessage').textContent=error.status?error.message:'無法連線，請確認伺服器後再試。';}}
  finally{authBusy=false;$('loginBtn').disabled=false;$('togglePassword').disabled=false;updateControls();}
});
document.addEventListener('change',e=>{
  if(e.target.id==='crossOnly'){S.crossOnly=e.target.checked;changeDemand();return;}
  const s=e.target.closest('[data-retsel]');if(s)S.returnSel[s.dataset.retsel]=s.value;
});
addEventListener('hashchange',()=>{if(['#dispatch','#devices'].includes(location.hash)){S.tab=location.hash.slice(1);renderTabs();}});
addEventListener('focus',()=>{if(!S.busy)void refresh();});
document.addEventListener('visibilitychange',()=>{if(!document.hidden&&!S.busy)void refresh();});
render();void restoreSession();
setInterval(()=>{if(!S.busy&&!inFlight&&!document.hidden)void refresh();},2000);
const tick=()=>{$('clock').textContent=hms(new Date());if(S.user&&Date.now()>=S.expiresAt)showLogin('登入時間已到，請重新登入。尚未確認的操作不會自動送出。');};tick();setInterval(tick,1000);
}
