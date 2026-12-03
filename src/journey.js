// 固定的軟體模擬情境；借還本身仍由原有服務、交易及權限檢查執行。
import { revision } from './db.js';
import { readModel, reserveDevices, transitionDevice } from './service.js';
import { recommend } from './dispatch.js';
import { ApiError } from './errors.js';

export const JOURNEYS=Object.freeze({
  'loan-a':{title:'A 病房借 1 台',description:'推薦來源、取件，追蹤搬運與歸還。',target:'A',qty:1,crossOnly:false},
  'loan-two':{title:'A 病房借 2 台',description:'兩台一起搬運，來源病房保留最後一台。',target:'A',qty:2,crossOnly:false},
  'loan-b':{title:'B 病房跨病房借用',description:'保留本病房備機，向其他病房借 1 台。',target:'B',qty:1,crossOnly:true},
  'loan-interrupted':{title:'搬運途中訊號中斷',description:'A 病房借 1 台，途中斷訊後恢復觀測。',target:'A',qty:1,crossOnly:false,interrupted:true},
  'loan-shortage':{title:'A 病房需要 3 台',description:'依可外借量檢查是否能完整供應。',target:'A',qty:3,crossOnly:false}
});
for(const value of Object.values(JOURNEYS))Object.freeze(value);
const fail=(code,message)=>{throw new ApiError(409,code,message);};

export function initializeJourney(db,runId,id){
  db.prepare("INSERT INTO simulation_journeys(run_id,demand_id,phase,device_ids_json,direction) VALUES(?,?,'new','[]','outbound')").run(runId,id);
}

export function readJourney(db,runId){
  const row=db.prepare('SELECT * FROM simulation_journeys WHERE run_id=?').get(runId);
  if(!row)return null;
  const preset=JOURNEYS[row.demand_id],deviceIds=JSON.parse(row.device_ids_json);
  const devices=deviceIds.map(id=>db.prepare('SELECT id,status,version,current_request AS requestId,used_by AS usedBy,ward_id AS ward FROM devices WHERE id=?').get(id));
  const valid= row.phase==='reserved'?devices.every(d=>d.status==='reserved'&&d.requestId===row.reservation_id):
    row.phase==='inuse'?devices.every(d=>d.status==='inuse'&&d.requestId===row.reservation_id&&d.usedBy===preset.target):
    row.phase==='cleaning'?devices.every(d=>d.status==='cleaning'&&d.ward===row.source_ward):true;
  return {presetId:row.demand_id,target:preset.target,qty:preset.qty,crossOnly:preset.crossOnly,
    phase:row.phase,direction:row.direction,source:row.source_ward,deviceIds,devices,
    requestId:row.reservation_id,recommendation:row.recommendation_json?JSON.parse(row.recommendation_json):null,
    blocked:!valid};
}

// 將既有 C→A 固定序列對應至「實際推薦來源→需求病房」，不取亂數或寫入 BLE 表。
export function journeyFrames(journey,baseFrames){
  if(!journey.source)return [];
  const from=journey.direction==='outbound'?journey.source:journey.target;
  const to=journey.direction==='outbound'?journey.target:journey.source;
  let frames=baseFrames.map(row=>['A','B','C'].map(ward=>ward===from?row[2]:ward===to?row[0]:row[1]));
  if(from===to)frames=baseFrames.map(()=>['A','B','C'].map(ward=>ward===from?-50:-82));
  if(JOURNEYS[journey.presetId].interrupted&&journey.direction==='outbound')frames.splice(6,0,null,null,null,null,null);
  return frames;
}

export function assertJourneyMoving(journey){
  if(!journey||journey.phase!=='inuse'||journey.blocked)
    fail('JOURNEY_NOT_MOVING','請先完成預約與取件；設備狀態若已變更，請重新確認借用。');
}

// 呼叫者已取得 IMMEDIATE 交易及展示版本鎖；既有服務以 SAVEPOINT 原子加入。
export function operateJourney(db,state,input,actor,complete){
  const journey=readJourney(db,state.run_id);
  if(!journey)fail('NO_JOURNEY','請先選擇借用情境。');
  if(!Number.isSafeInteger(input.expectedRevision)||input.expectedRevision<0)
    throw new ApiError(400,'REVISION_REQUIRED','請提供目前設備資料版本。');
  if(input.expectedRevision!==revision(db))fail('STALE_STATE','設備資料已更新，請同步後重新確認。');
  if(journey.blocked)fail('JOURNEY_CHANGED','借用狀態已變更，請重新確認。');
  const updatePhase=phase=>db.prepare('UPDATE simulation_journeys SET phase=? WHERE run_id=?').run(phase,state.run_id);
  const requirePhase=phase=>{if(journey.phase!==phase)fail('INVALID_JOURNEY_STEP','請依目前借用步驟操作。');};
  if(input.action==='recommend'){
    if(!['new','recommended','shortage'].includes(journey.phase))fail('INVALID_JOURNEY_STEP','目前借用已建立，不能重新推薦。');
    const model=readModel(db),rec=recommend(model.devices,model.wards,model.distances,journey.target,journey.qty,journey.crossOnly);
    rec.selection=rec.ok?rec.devices.map(id=>({id,version:model.devices.find(d=>d.id===id).version})):[];
    db.prepare('UPDATE simulation_journeys SET recommendation_json=?,phase=? WHERE run_id=?').run(JSON.stringify(rec),rec.ok?'recommended':'shortage',state.run_id);
  }else if(input.action==='reserve'){
    requirePhase('recommended');
    const result=reserveDevices(db,{target:journey.target,qty:journey.qty,crossOnly:journey.crossOnly,devices:journey.recommendation.selection},actor);
    db.prepare("UPDATE simulation_journeys SET phase='reserved',reservation_id=?,source_ward=?,device_ids_json=? WHERE run_id=?").run(result.requestId,result.source,JSON.stringify(result.deviceIds),state.run_id);
  }else if(input.action==='pickup'||input.action==='cancel'){
    requirePhase('reserved');
    for(const device of journey.devices)transitionDevice(db,device.id,input.action,{version:device.version},actor);
    updatePhase(input.action==='pickup'?'inuse':'cancelled');
  }else if(input.action==='returnTrip'){
    requirePhase('inuse');
    if(!complete||journey.direction!=='outbound')fail('JOURNEY_NOT_ARRIVED','請先完成去程搬運。');
    db.prepare("UPDATE simulation_journeys SET direction='return' WHERE run_id=?").run(state.run_id);
    db.prepare('UPDATE presentation_state SET cursor=-1 WHERE id=1').run();
  }else if(input.action==='return'){
    requirePhase('inuse');
    if(!complete||journey.direction!=='return')fail('JOURNEY_NOT_RETURNED','請先完成回程搬運。');
    for(const device of journey.devices)transitionDevice(db,device.id,'return',{version:device.version,ward:journey.source},actor);
    updatePhase('cleaning');
  }else if(input.action==='clean'){
    requirePhase('cleaning');
    // 清潔不擅自補登位置；原有服務仍以人工登錄位置決定是否列入可用。
    for(const device of journey.devices)transitionDevice(db,device.id,'clean',{version:device.version},actor);
    updatePhase('complete');
  }
}
