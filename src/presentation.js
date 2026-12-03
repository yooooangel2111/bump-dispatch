// 教學情境資料：沒有無線收發，不是實測 RSSI，不可寫入 BLE 或人工位置表。
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { openDatabase, transaction, revision } from './db.js';
import { requireAdmin } from './permissions.js';
import { ApiError } from './errors.js';
import { resetDemo } from './service.js';
import { JOURNEYS,initializeJourney,readJourney,journeyFrames,assertJourneyMoving,operateJourney } from './journey.js';

export const GATEWAYS=Object.freeze(['GW-A','GW-B','GW-C']);
const freeze=value=>{if(value&&typeof value==='object'){Object.values(value).forEach(freeze);Object.freeze(value);}return value;};
export const SCENARIOS=freeze({
  stationary:{title:'停留在 C 病房',description:'持續觀測 C 病房訊號。',frames:[
    [-83,-74,-49],[-82,-73,-50],[-84,-75,-48],[-81,-72,-51],[-82,-74,-49],[-83,-73,-50],
    [-82,-75,-52],[-84,-74,-49],[-81,-73,-50],[-83,-74,-51],[-82,-72,-49],[-84,-75,-50]]},
  move:{title:'從 C 移往 A',description:'追蹤設備由 C 到 A 的訊號變化。',frames:[
    [-84,-75,-48],[-83,-74,-49],[-82,-73,-50],[-79,-72,-53],[-71,-69,-65],[-67,-66,-68],
    [-65,-68,-70],[-56,-72,-79],[-53,-73,-82],[-51,-74,-83],[-49,-75,-84],[-50,-74,-82],[-48,-73,-84],[-49,-74,-83]]},
  lost:{title:'訊號消失',description:'停止接收新觀測，逾時後顯示位置未知。',frames:[
    [-83,-74,-49],[-82,-73,-50],[-84,-75,-48],[-81,-72,-51],[-82,-74,-49],null,null,null,null,null,null,null]}
});

export function estimatePosition(frames,cursor) {
  if(cursor<0)return {status:'waiting',ward:null,label:'尚未開始',reason:'選擇情境後開始播放。'};
  const current=frames[cursor];
  if(!current){
    let last=cursor;while(last>=0&&!frames[last])last--;
    const expired=last<0||cursor-last>=3;
    return {status:expired?'unknown':'uncertain',ward:null,label:expired?'位置未知':'暫無新觀測',reason:expired?'觀測已逾時，不沿用舊位置。':'等待後續觀測，暫不顯示推估位置。'};
  }
  const window=frames.slice(Math.max(0,cursor-2),cursor+1);
  if(window.length<3)return {status:'uncertain',ward:null,label:'正在累積觀測',reason:'等待連續觀測。'};
  const winners=window.map(row=>{
    if(!row)return null;
    const ordered=row.map((rssi,index)=>({rssi,index})).sort((a,b)=>b.rssi-a.rssi);
    return ordered[0].rssi>=-75&&ordered[0].rssi-ordered[1].rssi>=8?ordered[0].index:null;
  });
  if(winners[0]!==null&&winners.every(w=>w===winners[0])){
    const ward=['A','B','C'][winners[0]];
    return {status:'estimate',ward,label:`推估位置：${ward} 病房`,reason:'連續三筆訊號穩定。'};
  }
  return {status:'uncertain',ward:null,label:'位置不確定',reason:'訊號接近、太弱或尚未穩定，不選擇病房。'};
}

export function openPresentationDatabase(filename) {
  // 已存在的普通資料庫絕不轉成展示庫；主庫路徑在 server 層也會預先拒絕。
  if(filename!==':memory:'&&existsSync(filename)){
    const check=new DatabaseSync(resolve(filename),{readOnly:true});
    try{
      if(check.prepare("SELECT value FROM metadata WHERE key='presentation_fixture'").get()?.value!=='teaching-presentation-v1')
        throw new Error('請選擇新的獨立展示資料庫；不可使用日常資料庫。');
    }finally{check.close();}
  }
  const db=openDatabase(filename);
  try{
    transaction(db,()=>{
      db.exec(`CREATE TABLE IF NOT EXISTS simulation_runs(
        id INTEGER PRIMARY KEY, scenario_id TEXT NOT NULL, actor_id TEXT NOT NULL REFERENCES users(id),
        actor_name TEXT NOT NULL, created_at TEXT NOT NULL, updated_at TEXT NOT NULL,
        last_actor_name TEXT NOT NULL, source TEXT NOT NULL CHECK(source='teaching_simulation')) STRICT;
      CREATE TABLE IF NOT EXISTS simulation_samples(
        run_id INTEGER NOT NULL REFERENCES simulation_runs(id) ON DELETE CASCADE,
        frame_index INTEGER NOT NULL, gateway_id TEXT NOT NULL, device_id TEXT NOT NULL CHECK(device_id='P07'),
        rssi INTEGER NOT NULL CHECK(rssi BETWEEN -127 AND 0), offset_seconds INTEGER NOT NULL,
        source TEXT NOT NULL CHECK(source='teaching_simulation'), PRIMARY KEY(run_id,frame_index,gateway_id)) STRICT;
      CREATE TABLE IF NOT EXISTS presentation_state(
        id INTEGER PRIMARY KEY CHECK(id=1),run_id INTEGER REFERENCES simulation_runs(id),
        scenario_id TEXT NOT NULL,cursor INTEGER NOT NULL,version INTEGER NOT NULL) STRICT;
      INSERT OR IGNORE INTO presentation_state VALUES(1,NULL,'stationary',-1,0);
      INSERT OR IGNORE INTO metadata VALUES('presentation_fixture','teaching-presentation-v1');`);
      // v2 只遷移模擬庫：保留舊輪次／樣本，支援 P01～P10 及去回程。
      if(!db.prepare("SELECT value FROM metadata WHERE key='presentation_schema_v2'").get()){
        db.exec(`ALTER TABLE simulation_samples RENAME TO simulation_samples_v1;
          CREATE TABLE simulation_samples(
            run_id INTEGER NOT NULL REFERENCES simulation_runs(id) ON DELETE CASCADE,
            frame_index INTEGER NOT NULL,gateway_id TEXT NOT NULL,
            device_id TEXT NOT NULL CHECK(device_id GLOB 'P0[1-9]' OR device_id='P10'),
            rssi INTEGER NOT NULL CHECK(rssi BETWEEN -127 AND 0),offset_seconds INTEGER NOT NULL,
            source TEXT NOT NULL CHECK(source='teaching_simulation'),leg INTEGER NOT NULL DEFAULT 0 CHECK(leg IN (0,1)),
            PRIMARY KEY(run_id,leg,frame_index,gateway_id,device_id)) STRICT;
          INSERT INTO simulation_samples SELECT *,0 FROM simulation_samples_v1;
          DROP TABLE simulation_samples_v1;
          INSERT INTO metadata VALUES('presentation_schema_v2','1');`);
      }
      db.exec(`CREATE TABLE IF NOT EXISTS simulation_journeys(
        run_id INTEGER PRIMARY KEY REFERENCES simulation_runs(id) ON DELETE CASCADE,
        demand_id TEXT NOT NULL,phase TEXT NOT NULL,recommendation_json TEXT,
        reservation_id TEXT REFERENCES reservations(id),source_ward TEXT REFERENCES wards(id),
        device_ids_json TEXT NOT NULL,direction TEXT NOT NULL CHECK(direction IN ('outbound','return'))) STRICT;`);
    });
    return db;
  }catch(error){db.close();throw error;}
}

function readPresentation(db) {
  const state=db.prepare('SELECT * FROM presentation_state WHERE id=1').get();
  const scenario=SCENARIOS[state.scenario_id]||JOURNEYS[state.scenario_id];
  const journey=state.run_id?readJourney(db,state.run_id):null;
  const frames=journey?journeyFrames(journey,SCENARIOS.move.frames):scenario.frames;
  const deviceIds=journey?.deviceIds.length?journey.deviceIds:journey?.recommendation?.ok?journey.recommendation.devices:['P07'];
  const leg=journey?.direction==='return'?1:0;
  const run=state.run_id?db.prepare('SELECT * FROM simulation_runs WHERE id=?').get(state.run_id):null;
  const samples=state.run_id?db.prepare('SELECT frame_index AS frame,gateway_id AS gatewayId,device_id AS deviceId,rssi,offset_seconds AS offsetSeconds,source FROM simulation_samples WHERE run_id=? AND leg=? ORDER BY frame_index,device_id,gateway_id').all(state.run_id,leg):[];
  const device=db.prepare(`SELECT d.id,d.status,d.version,
    (SELECT area FROM manual_locations m WHERE m.device_id=d.id ORDER BY m.id DESC LIMIT 1) AS manualArea
    FROM devices d WHERE d.id=?`).get(deviceIds[0]);
  return {isSimulation:true,source:'teaching_simulation',bleConfirmed:false,
    scenarios:Object.entries({...SCENARIOS,...JOURNEYS}).map(([id,s])=>({id,title:s.title,description:s.description})),
    scenarioId:state.scenario_id,title:scenario.title,description:scenario.description,
    cursor:state.cursor,version:state.version,businessRevision:revision(db),journey,totalFrames:frames.length,
    elapsedSeconds:state.cursor+1,complete:frames.length>0&&state.cursor===frames.length-1,
    gateways:GATEWAYS,deviceId:deviceIds[0],deviceIds,currentRssi:state.cursor<0?null:frames[state.cursor],
    prediction:estimatePosition(frames,state.cursor),samples,device,
    run:run?{id:run.id,actorName:run.actor_name,lastActorName:run.last_actor_name,createdAt:run.created_at,updatedAt:run.updated_at}:null,
    bleObservationCount:db.prepare('SELECT COUNT(*) AS n FROM ble_observations').get().n};
}

export function getPresentation(db) {
  return transaction(db,()=>readPresentation(db),'DEFERRED');
}

export function controlPresentation(db,input,actor) {
  const user=requireAdmin(db,actor);
  const operations=['recommend','reserve','pickup','cancel','returnTrip','return','clean'];
  if(Object.keys(input).some(k=>!['action','scenarioId','expectedVersion','expectedRevision'].includes(k))||
     !['select','next','reset','resetDevices',...operations].includes(input.action)||!Number.isSafeInteger(input.expectedVersion)||input.expectedVersion<0)
    throw new ApiError(400,'INVALID_SIMULATION','請提供有效的展示操作與版本；不接受自行輸入的觀測。');
  const known=id=>Object.hasOwn(SCENARIOS,id)||Object.hasOwn(JOURNEYS,id);
  if(input.scenarioId!==undefined&&(input.action!=='select'||!known(input.scenarioId)))
    throw new ApiError(400,'INVALID_SCENARIO','請選擇既有的教學情境。');
  if(input.action==='select'&&!known(input.scenarioId))throw new ApiError(400,'INVALID_SCENARIO','缺少教學情境。');
  return transaction(db,()=>{
    const state=db.prepare('SELECT * FROM presentation_state WHERE id=1').get();
    if(state.version!==input.expectedVersion)throw new ApiError(409,'STALE_SIMULATION','其他視窗已更新展示，請同步後重試。');
    let scenarioId=state.scenario_id,cursor=state.cursor,runId=state.run_id;
    const timestamp=new Date().toISOString();
    if(operations.includes(input.action)){
      operateJourney(db,state,input,user,readPresentation(db).complete);
      db.prepare('UPDATE presentation_state SET version=version+1 WHERE id=1').run();
      db.prepare('UPDATE simulation_runs SET updated_at=?,last_actor_name=? WHERE id=?').run(timestamp,user.displayName,runId);
      return readPresentation(db);
    }
    if(input.action==='resetDevices')resetDemo(db,{expectedRevision:input.expectedRevision},user);
    let journey=runId?readJourney(db,runId):null;
    if(input.action==='reset'&&journey){
      assertJourneyMoving(journey);
      db.prepare('DELETE FROM simulation_samples WHERE run_id=? AND leg=?').run(runId,journey.direction==='return'?1:0);
      cursor=-1;
    }else if(input.action!=='next'||runId===null){
      if(input.action==='select')scenarioId=input.scenarioId;
      runId=Number(db.prepare("INSERT INTO simulation_runs(scenario_id,actor_id,actor_name,created_at,updated_at,last_actor_name,source) VALUES(?,?,?,?,?,?,'teaching_simulation')").run(scenarioId,user.id,user.displayName,timestamp,timestamp,user.displayName).lastInsertRowid);
      cursor=-1;
      if(Object.hasOwn(JOURNEYS,scenarioId))initializeJourney(db,runId,scenarioId);
    }
    journey=readJourney(db,runId);
    const frames=journey?journeyFrames(journey,SCENARIOS.move.frames):SCENARIOS[scenarioId].frames;
    if(input.action==='next'){
      if(journey)assertJourneyMoving(journey);
      if(cursor>=frames.length-1)return readPresentation(db);
      cursor++;
      const row=frames[cursor];
      if(row)for(const deviceId of journey?.deviceIds||['P07'])row.forEach((rssi,index)=>db.prepare("INSERT INTO simulation_samples VALUES(?,?,?,?,?,?,'teaching_simulation',?)").run(runId,cursor,GATEWAYS[index],deviceId,rssi,cursor+1,journey?.direction==='return'?1:0));
    }
    db.prepare('UPDATE simulation_runs SET updated_at=?,last_actor_name=? WHERE id=?').run(timestamp,user.displayName,runId);
    db.prepare('UPDATE presentation_state SET run_id=?,scenario_id=?,cursor=?,version=version+1 WHERE id=1').run(runId,scenarioId,cursor);
    // 展示歷史最多二十輪；級聯刪除舊輪觀測，不無限累積。
    db.prepare('DELETE FROM simulation_runs WHERE id NOT IN (SELECT id FROM simulation_runs ORDER BY id DESC LIMIT 20)').run();
    return readPresentation(db);
  });
}
