// 從原 HTML 移入的純函式：只計算，不修改設備或建立預約。
export function bookAvailable(devices, ward) {
  return devices.filter(x => x.status === 'avail' && x.ward === ward)
    .sort((a,b) => a.id.localeCompare(b.id));
}

export const locationMatches = x => x.loc === `${x.ward} 病房`;
export const availableIn = (devices, ward) => bookAvailable(devices, ward).filter(locationMatches);

export function wardSummaries(devices, wards) {
  return wards.map(w => {
    const available = availableIn(devices, w.id);
    const count = status => devices.filter(x => x.status === status &&
      (status === 'inuse' ? x.usedBy === w.id : status === 'reserved' ? x.src === w.id && x.usedBy !== w.id : x.ward === w.id)).length;
    return {
      w: w.id, reserve: w.minReserve, availableIds: available.map(x => x.id),
      pendingIds: bookAvailable(devices, w.id).filter(x => !locationMatches(x)).map(x => x.id),
      lend: Math.max(0, available.length - w.minReserve),
      counts: Object.fromEntries(['inuse','reserved','cleaning','repair'].map(s => [s,count(s)]))
    };
  });
}

export function recommend(devices, wards, distances, target, qty, crossOnly = false) {
  const others = wards.filter(w => w.id !== target).sort((a,b) =>
    distances[target][a.id] - distances[target][b.id] || a.id.localeCompare(b.id));
  const cands = others.map(ward => {
    const w = ward.id, av = availableIn(devices,w), n = av.length;
    const lend = Math.max(0,n - ward.minReserve), ids = av.map(x => x.id).join('、');
    const ok = lend >= qty;
    const pending = bookAvailable(devices,w).filter(x => !locationMatches(x)).map(x => x.id);
    const note = pending.length ? `（另 ${pending.join('、')} 人工登錄位置待確認，不計入）` : '';
    let why;
    if (!n) why = '目前沒有登錄位置符合的可用設備' + note;
    else if (!lend) why = `僅剩 ${n} 台可用（${ids}），是最後一台備機，需保留，不可外借${note}`;
    else if (!ok) why = `可用 ${n} 台，扣除保留 ${ward.minReserve} 台後只能外借 ${lend} 台，不足 ${qty} 台${note}`;
    else why = `可用 ${n} 台（${ids}），扣除保留 ${ward.minReserve} 台後可外借 ${lend} 台，足以供應${note}`;
    return { w, min: distances[target][w], n, lend, ok, why };
  });

  const own = availableIn(devices,target);
  if (!crossOnly && own.length >= qty) {
    return { ok:true, local:true, cands, pick:{w:target,min:0}, devices:own.slice(0,qty).map(x=>x.id),
      why:`${target} 病房本身登錄位置符合且可用 ${own.length} 台（${own.map(x=>x.id).join('、')}），足以供應，可直接使用本病房設備，不需跨病房借用。` };
  }
  const pick = cands.find(c => c.ok);
  if (!pick) return { ok:false, cands, total:cands.reduce((n,c)=>n+c.lend,0) };
  pick.why += `；借出後 ${pick.w} 病房仍有 ${pick.n-qty} 台登錄位置符合的可用設備`;
  const skipped = cands.slice(0,cands.indexOf(pick));
  const why = !skipped.length
    ? `${pick.w} 病房是距離最近（展示步行 ${pick.min} 分鐘）且可完整供應的來源：${pick.why}。`
    : skipped.map(c=>`較近的 ${c.w} 病房（展示步行 ${c.min} 分鐘）${c.why}`).join('；') +
      `。因此改由 ${pick.w} 病房（展示步行 ${pick.min} 分鐘）供應：${pick.why}。`;
  return { ok:true, local:false, cands, pick, devices:availableIn(devices,pick.w).slice(0,qty).map(x=>x.id), why };
}
