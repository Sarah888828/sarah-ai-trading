// 리서치 포트폴리오: a broker report's sector allocation (research/portfolios/<id>.json) held from the report date.
// Pure: the caller passes the config, market caps and daily closes. Buy at the base-date close with the target
// weights, then hold (weights drift, no rebalancing). Simulation only; nothing here can place an order.

export function checkPortfolio(cfg) {
  const errors = [];
  if (!cfg || typeof cfg !== 'object') return ['설정이 비어 있습니다.'];
  if (!/^\d{8}$/.test(String(cfg.baseDate || ''))) errors.push('baseDate는 YYYYMMDD여야 합니다.');
  const sectors = Array.isArray(cfg.sectors) ? cfg.sectors : [];
  if (!sectors.length) errors.push('업종이 없습니다.');
  const sum = sectors.reduce((s, x) => s + (Number(x.weight) || 0), 0);
  if (Math.abs(sum - 1) > 1e-6) errors.push(`업종 비중 합이 100%가 아닙니다(${(sum * 100).toFixed(1)}%).`);
  for (const s of sectors) {
    if (!s.name) errors.push('이름 없는 업종이 있습니다.');
    if (!Array.isArray(s.stocks) || !s.stocks.length) errors.push(`${s.name}: 종목이 없습니다.`);
    for (const st of s.stocks || []) if (!/^[0-9A-Z]{6}$/.test(String(st.code || ''))) errors.push(`${s.name}: 종목 코드 형식이 틀렸습니다(${st.name}).`);
  }
  return errors;
}

// caps: {code: market cap at the base date} (missing or 0 → that stock is left out and the sector's weight goes to
// the others). weighting 'equal' splits a sector evenly. Returns [{sector, name, code, weight, sectorWeight}].
export function stockWeights(cfg, caps = {}) {
  const out = [];
  for (const s of cfg.sectors) {
    const live = s.stocks.filter(st => cfg.stockWeighting === 'equal' || caps[st.code] > 0);
    const total = live.reduce((t, st) => t + (cfg.stockWeighting === 'equal' ? 1 : caps[st.code]), 0);
    for (const st of s.stocks) {
      const inSector = live.includes(st) && total > 0 ? (cfg.stockWeighting === 'equal' ? 1 : caps[st.code]) / total : 0;
      out.push({sector: s.name, name: st.name, code: st.code, sectorWeight: s.weight, inSector, weight: s.weight * inSector, missing: !live.includes(st)});
    }
  }
  return out;
}

// closes: {code: Map(date → close)}, calendar: KOSPI trading days with closes (Map date → index close).
// Base = the close on baseDate, or the first trading day after it when baseDate was a holiday.
export function performance(cfg, weights, closes, kospi) {
  // end on the last day the stocks have a close, so an intraday KOSPI value of today is not compared with yesterday's closes
  const stockEnd = Object.values(closes).map(m => [...m.keys()].sort().at(-1)).filter(Boolean).sort().at(-1) || '00000000';
  const days = [...kospi.keys()].sort().filter(d => d >= cfg.baseDate && d <= stockEnd);
  if (!days.length) return null;
  const base = days[0];
  const held = weights.filter(w => w.weight > 0 && closes[w.code]?.get(base) > 0);
  const lost = weights.filter(w => w.weight > 0 && !(closes[w.code]?.get(base) > 0)).map(w => w.code);
  const scale = held.reduce((s, w) => s + w.weight, 0) || 1;
  const last = {}, curve = [], bench = [];
  for (const w of held) last[w.code] = closes[w.code].get(base);
  for (const d of days) {
    let v = 0;
    for (const w of held) { const c = closes[w.code].get(d); if (c > 0) last[w.code] = c; v += w.weight / scale * last[w.code] / closes[w.code].get(base); }
    curve.push({date: d, value: v});
    bench.push({date: d, value: kospi.get(d) / kospi.get(base)});
  }
  const end = days.at(-1);
  const rows = weights.map(w => {
    const b = closes[w.code]?.get(base), e = held.includes(w) ? last[w.code] : null;
    const r = b > 0 && e > 0 ? e / b - 1 : null;
    return {...w, base: b ?? null, last: e, lastDate: e ? [...closes[w.code].keys()].filter(d => d <= end).sort().at(-1) : null, ret: r, contribution: r === null ? null : w.weight / scale * r};
  });
  const sectors = cfg.sectors.map(s => {
    const rs = rows.filter(r => r.sector === s.name && r.ret !== null), wsum = rs.reduce((t, r) => t + r.weight, 0);
    return {name: s.name, weight: s.weight, ret: wsum > 0 ? rs.reduce((t, r) => t + r.weight * r.ret, 0) / wsum : null, contribution: rs.reduce((t, r) => t + r.contribution, 0)};
  });
  return {base, end, ret: curve.at(-1).value - 1, kospi: bench.at(-1).value - 1, excess: curve.at(-1).value - bench.at(-1).value, curve, bench, rows, sectors, missingAtBase: lost};
}
