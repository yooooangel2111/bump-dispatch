import { AREAS, SEED_DEVICES, addEvent, nextRevision, revision, transaction } from './db.js';
import { recommend, wardSummaries, locationMatches } from './dispatch.js';

import { ApiError } from './errors.js';
import { requireAdmin,requireWardAccess } from './permissions.js';
export { ApiError } from './errors.js';
const fail = (status, code, message) => { throw new ApiError(status, code, message); };
const integer = (n, min = 0) => Number.isSafeInteger(n) && n >= min;

function requireWard(db, ward) {
  if (typeof ward !== 'string' || !db.prepare('SELECT id FROM wards WHERE id = ?').get(ward))
    fail(400,'INVALID_WARD','請指定 A、B 或 C 病房。');
}

export function validateDemand(db, { target, qty, crossOnly = false }) {
  requireWard(db,target);
  if (!integer(qty,1) || qty > 5) fail(400,'INVALID_QUANTITY','需求數量必須是 1 至 5 的整數。');
  if (typeof crossOnly !== 'boolean') fail(400,'INVALID_MODE','crossOnly 必須是布林值。');
  return { target, qty, crossOnly };
}

export function readModel(db) {
  const wards = db.prepare('SELECT id, name, min_reserve AS minReserve, is_demo AS isDemo FROM wards ORDER BY id').all();
  const distances = Object.fromEntries(wards.map(w=>[w.id,{}]));
  for (const d of db.prepare('SELECT * FROM ward_distances').all()) distances[d.from_ward][d.to_ward] = d.minutes;
  const devices = db.prepare(`
    SELECT d.id, d.ward_id AS ward, d.status, d.used_by AS usedBy,
      d.source_ward AS src, d.current_request AS req, d.version, d.is_demo AS isDemo,
      m.area AS loc, m.recorded_at AS locTime, m.source AS locSource
    FROM devices d LEFT JOIN manual_locations m ON m.id = (
      SELECT id FROM manual_locations WHERE device_id = d.id ORDER BY id DESC LIMIT 1
    ) ORDER BY d.id
  `).all().map(d=>({...d, locMatchesWard:locationMatches(d), bleConfirmed:false}));
  return { wards, distances, devices };
}

export function listEvents(db, before = null, limit = 200) {
  return db.prepare(`SELECT id, kind, text, device_id AS deviceId, reservation_id AS reservationId,
    created_at AS t, is_demo AS isDemo,actor_id AS actorId,COALESCE(actor_name,'舊版紀錄') AS actorName FROM events WHERE (? IS NULL OR id < ?) ORDER BY id DESC LIMIT ?`)
    .all(before,before,limit);
}

export function getState(db, demand) {
  validateDemand(db,demand);
  // 一次讀取同一份快照，避免看板與推薦來自不同時間點。
  return transaction(db,()=>{
    const model = readModel(db);
    return {
      ...model, areas:AREAS, revision:revision(db), serverTime:new Date().toISOString(),
      isDemo:true, bleEnabled:false, locationBasis:'人工／教學登錄位置，未經 BLE 確認',
      summaries:wardSummaries(model.devices,model.wards),
      recommendation:recommend(model.devices,model.wards,model.distances,demand.target,demand.qty,demand.crossOnly),
      log:listEvents(db), eventCount:db.prepare('SELECT COUNT(*) AS n FROM events').get().n
    };
  },'DEFERRED');
}

function expectedDevice(db, id, version) {
  if (!integer(version)) fail(400,'VERSION_REQUIRED','必須提供畫面讀取到的設備 version。');
  if (typeof id !== 'string') fail(400,'INVALID_DEVICE','設備編號格式錯誤。');
  const d = db.prepare('SELECT * FROM devices WHERE id = ?').get(id);
  if (!d) fail(404,'DEVICE_NOT_FOUND','找不到此設備。');
  if (d.version !== version) fail(409,'STALE_DEVICE',`${id} 已被其他操作更新，請依最新資料重試。`);
  return d;
}

export function reserveDevices(db, input, actor) {
  const demand = validateDemand(db,input);
  if (!Array.isArray(input.devices) || input.devices.length !== demand.qty ||
      new Set(input.devices.map(d=>d?.id)).size !== demand.qty ||
      input.devices.some(d=>!d || typeof d.id !== 'string' || !integer(d.version)))
    fail(400,'INVALID_SELECTION','請提供推薦設備編號及版本，數量必須吻合且不能重複。');

  return transaction(db,()=>{
    const user=requireWardAccess(db,actor,demand.target);
    for (const item of input.devices) expectedDevice(db,item.id,item.version);
    const model = readModel(db);
    const rec = recommend(model.devices,model.wards,model.distances,demand.target,demand.qty,demand.crossOnly);
    if (!rec.ok) fail(409,'INSUFFICIENT_SUPPLY','目前無法完整供應，請重新查詢。');
    const selection = input.devices.map(d=>d.id).sort();
    if (selection.join(',') !== [...rec.devices].sort().join(','))
      fail(409,'RECOMMENDATION_CHANGED','推薦已變更，請依最新推薦重新確認預約。');

    db.prepare("UPDATE metadata SET value = CAST(value AS INTEGER) + 1 WHERE key = 'request_sequence'").run();
    const sequence = db.prepare("SELECT value FROM metadata WHERE key = 'request_sequence'").get().value;
    const requestId = 'R-' + String(sequence).padStart(3,'0');
    const now = new Date().toISOString(), version = nextRevision(db);
    db.prepare(`INSERT INTO reservations(id,target_ward,source_ward,quantity,cross_only,created_at,created_by,creator_name) VALUES (?,?,?,?,?,?,?,?)`)
      .run(requestId,demand.target,rec.pick.w,demand.qty,Number(demand.crossOnly),now,user.id,user.displayName);
    for (const selected of input.devices) {
      // 條件更新 + 交易 + partial unique index，防止相同設備重複預約。
      const result = db.prepare(`UPDATE devices SET status='reserved', used_by=?, source_ward=?,
        current_request=?, version=? WHERE id=? AND status='avail' AND version=?`)
        .run(demand.target,rec.pick.w,requestId,version,selected.id,selected.version);
      if (result.changes !== 1) fail(409,'DEVICE_UNAVAILABLE','設備已被預約或借用，請重新查詢。');
      db.prepare('INSERT INTO reservation_items VALUES (?,?,?,?)').run(requestId,selected.id,'reserved',now);
    }
    addEvent(db,'預約',`${requestId}：${demand.target} 病房需求 ${demand.qty} 台，由 ${rec.pick.w} 病房 ${rec.devices.join('、')} 供應（${rec.local?'本病房設備':`展示步行 ${rec.pick.min} 分鐘`}）。`,null,requestId,user);
    return { requestId, deviceIds:rec.devices, source:rec.pick.w, target:demand.target, revision:version };
  });
}

export const TRANSITIONS = Object.freeze({
  pickup:{from:'reserved',to:'inuse',kind:'取件'},
  cancel:{from:'reserved',to:'avail',kind:'取消'},
  return:{from:'inuse',to:'cleaning',kind:'歸還'},
  clean:{from:'cleaning',to:'avail',kind:'清潔'},
  fixed:{from:'repair',to:'cleaning',kind:'維修'},
  torepair:{from:'avail',to:'repair',kind:'維修'}
});

export function transitionDevice(db, id, action, input, actor) {
  if (!Object.hasOwn(TRANSITIONS,action)) fail(400,'INVALID_ACTION','不支援此設備操作。');
  const rule = TRANSITIONS[action];
  if (action === 'return') requireWard(db,input.ward);
  return transaction(db,()=>{
    const d = expectedDevice(db,id,input.version);
    const user=['pickup','cancel','return'].includes(action)?requireWardAccess(db,actor,d.used_by):requireAdmin(db,actor);
    if (d.status !== rule.from) fail(409,'INVALID_TRANSITION',`${id} 目前狀態不可執行此操作。`);
    const version = nextRevision(db), ward = action === 'return' ? input.ward : d.ward_id;
    const release = action === 'cancel' || action === 'return';
    db.prepare(`UPDATE devices SET status=?,ward_id=?,used_by=?,source_ward=?,current_request=?,version=?
      WHERE id=? AND status=? AND version=?`).run(rule.to,ward,release?null:d.used_by,
        release?null:d.source_ward,release?null:d.current_request,version,id,d.status,d.version);
    if (d.current_request) {
      const itemState = {pickup:'inuse',cancel:'cancelled',return:'returned'}[action];
      if (itemState) db.prepare('UPDATE reservation_items SET status=?,updated_at=? WHERE reservation_id=? AND device_id=?')
        .run(itemState,new Date().toISOString(),d.current_request,id);
    }
    const messages = {
      pickup:`${id} 已確認取件，交 ${d.used_by} 病房使用，轉為借用中。`,
      cancel:`${id} 已取消預約，回復可用；是否列入可借清單仍依登錄位置判斷。`,
      return:`${id} 歸還計入 ${ward} 病房，進入待清潔。此操作不更動人工位置，請另行確認及登錄。`,
      clean:`${id} 清潔完成，轉為可用；仍需登錄位置符合 ${ward} 病房才計入該病房可用數。`,
      fixed:`${id} 維修完成，轉為待清潔（${ward} 病房）。`,
      torepair:`${id} 送修，自 ${ward} 病房可用數移除。`
    };
    addEvent(db,rule.kind,`${d.current_request||''} ${messages[action]}`.trim(),id,d.current_request,user);
    return { id, status:rule.to, revision:version, message:messages[action] };
  });
}

export function recordManualLocation(db, id, input, actor) {
  if (!AREAS.includes(input.area)) fail(400,'INVALID_AREA','請選擇有效的人工登錄區域。');
  if (Object.hasOwn(input,'source') || Object.hasOwn(input,'bleConfirmed'))
    fail(400,'INVALID_LOCATION_SOURCE','此端點僅可人工登錄，不能指定或冒充 BLE 來源。');
  return transaction(db,()=>{
    const user=requireAdmin(db,actor);
    expectedDevice(db,id,input.version);
    const version = nextRevision(db);
    db.prepare("INSERT INTO manual_locations(device_id,area,source,recorded_at,actor_id,actor_name) VALUES (?,?,'manual',?,?,?)")
      .run(id,input.area,new Date().toISOString(),user.id,user.displayName);
    db.prepare('UPDATE devices SET version=? WHERE id=?').run(version,id);
    addEvent(db,'人工位置',`${id} 人工登錄位置：${input.area}。未經 BLE 確認；借用、預約及清潔狀態不變。`,id,null,user);
    return { id, area:input.area, source:'manual', bleConfirmed:false, revision:version };
  });
}

export function resetDemo(db, input, actor) {
  if (!integer(input.expectedRevision)) fail(400,'REVISION_REQUIRED','重設必須提供目前資料版本。');
  return transaction(db,()=>{
    const user=requireAdmin(db,actor);
    if (input.expectedRevision !== revision(db)) fail(409,'STALE_STATE','資料已更新，請重新檢查後再重設。');
    const version = nextRevision(db), now = new Date().toISOString();
    db.prepare(`UPDATE reservation_items SET status=CASE WHEN status='inuse' THEN 'returned' ELSE 'cancelled' END,
      updated_at=? WHERE status IN ('reserved','inuse')`).run(now);
    for (const [id,w,status] of SEED_DEVICES) {
      db.prepare(`UPDATE devices SET ward_id=?,status=?,used_by=?,source_ward=NULL,current_request=NULL,version=? WHERE id=?`)
        .run(w,status,status==='inuse'?w:null,version,id);
      db.prepare("INSERT INTO manual_locations(device_id,area,source,recorded_at) VALUES (?,?,'teaching_seed',?)")
        .run(id,`${w} 病房`,now);
    }
    addEvent(db,'系統','【教學展示重設】10 台設備回復初始狀態與種子位置；既有進行中預約／借用已結束。保留帳號、預約歷史、人工位置歷史及事件紀錄，單號不歸零。未進行 BLE 實測。',null,null,user);
    return { revision:version, message:'已重設教學展示資料，保留歷史紀錄。' };
  });
}

export const BLE_CONTRACT = {
  enabled:false, status:'design_only', method:'POST', path:'/api/ble/observations',
  implementedResponse:501,
  fields:{
    observationId:'未來由閘道產生的唯一 UUID，用於去重',
    gatewayId:'未來登錄的 ESP32 閘道識別碼', deviceId:'已登錄設備編號',
    rssi:'整數，-127 至 0 dBm', observedAt:'含時區的 ISO 8601 觀測時間'
  },
  requirements:['先完成閘道身分驗證、授權與重放防護','校驗時間偏差、設備對應與 observationId 唯一性',
    '觀測獨立保存於 ble_observations，不覆寫 manual_locations','RSSI 觀測不等於位置；經實測校準及規則驗證後才能標示 BLE 已確認'],
  message:'本階段僅提供 API 契約；接收端點停用、不寫入資料、不產生假 BLE 訊號，也不推算位置。'
};
