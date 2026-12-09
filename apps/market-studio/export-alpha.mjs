// 수출 모멘텀 전략 (미래에셋증권 「Agentic Quant: AI로 발굴하는 수출의 알파」 2026-11-16, p43 규칙).
// Pure: no network, no clock, no randomness. Simulation only; nothing here can place an order.
// Rules: each formation (mid-month), every product group's export signal = cumulative exports of the last W months
// (W = 3, or 24 for lumpy groups such as ships) over the same months a year earlier, minus 1. Data through the month
// before the formation month is used. A stock's signal = mean of its linked groups' signals. Long the top share
// (35%, ties at the cut kept), market-cap weights capped at 20% per stock at formation, hold each formation for
// 3 formations; the portfolio is the equal-weight average of the overlapping tranches (each sleeve reset to 1/H
// at every formation, weights drift inside a sleeve).

export const DEFAULT_RULES = {top: 0.35, cap: 0.2, hold: 3, lag: 0, oneWayCost: 0.002, formationDay: 16};

// ---------- months ----------
export const ym = (y, m) => `${y}${String(m).padStart(2, '0')}`;
export function addMonths(month, n) {
  const y = Number(month.slice(0, 4)), m = Number(month.slice(4, 6)) - 1 + n;
  return ym(y + Math.floor(m / 12), ((m % 12) + 12) % 12 + 1);
}

// ---------- signals ----------
// exports: {months: ['201601', ...] (months the source covered), hs: {'854232': {'201601': usd, ...}}}.
// A code with no value in a covered month exported nothing that month (the source leaves zero rows out), so it
// counts as 0. A month the source did not cover makes the signal null ("-"), which is not the same as 0.
export const hsCodes = group => Array.isArray(group.hs) ? group.hs : Object.keys(group.hs || {});
export function groupSignal(exports, group, formationMonth, lag = 0) {
  const codes = hsCodes(group);
  const covered = new Set(exports.months || []);
  const w = group.window || 3, last = addMonths(formationMonth, -1 - lag);
  let cur = 0, prev = 0;
  for (let i = 0; i < w; i++) {
    const m = addMonths(last, -i), p = addMonths(m, -12);
    if (!covered.has(m) || !covered.has(p)) return null;
    for (const code of codes) { cur += Number(exports.hs?.[code]?.[m]) || 0; prev += Number(exports.hs?.[code]?.[p]) || 0; }
  }
  if (!codes.length || prev <= 0) return null;
  // HS revision inside the comparison: the newest compared month is on or after the revision and the oldest
  // year-earlier month is before it → old and new codes may split the same goods differently, so no signal.
  const oldest = addMonths(last, -(w - 1) - 12);
  if ((group.revisedAt || []).some(r => last >= r && oldest < r)) return null;
  return cur / prev - 1;
}
// signals: {groupId: number|null}. Groups without a value are skipped; no usable group → null.
export function stockSignal(groupIds, signals) {
  const vals = groupIds.map(g => signals[g]).filter(v => typeof v === 'number' && Number.isFinite(v));
  return vals.length ? vals.reduce((a, b) => a + b, 0) / vals.length : null;
}
export function allGroupSignals(exports, groups, formationMonth, lag = 0) {
  return Object.fromEntries(groups.map(g => [g.id, groupSignal(exports, g, formationMonth, lag)]));
}

// ---------- 순위·35% ----------
// rows: [{code, signal}] → codes in the top share, highest first. k = ceil(n × top); every stock tied with the
// k-th signal is kept too (stocks in the same product group share one signal, so a hard cut would split a tie).
export function topShare(rows, top = 0.35) {
  const list = rows.filter(r => typeof r.signal === 'number' && Number.isFinite(r.signal)).sort((a, b) => b.signal - a.signal || a.code.localeCompare(b.code));
  if (!list.length) return [];
  const k = Math.max(1, Math.ceil(list.length * top)), cut = list[k - 1].signal;
  return list.filter((r, i) => i < k || r.signal === cut);
}

// ---------- 비중 ----------
// caps: {code: market cap}. Weights ∝ cap, then no weight above `cap`: the excess is handed to the uncapped names
// in proportion to their weights, repeated until nothing is above. With n × cap < 1 the cap cannot hold, so the
// weights become equal (each 1/n, the closest to the cap that adds to 100%).
export function capWeights(caps, cap = 0.2) {
  const codes = Object.keys(caps).filter(c => caps[c] > 0);
  if (!codes.length) return {};
  if (codes.length * cap < 1 - 1e-12) return Object.fromEntries(codes.map(c => [c, 1 / codes.length]));
  const total = codes.reduce((s, c) => s + caps[c], 0);
  const w = Object.fromEntries(codes.map(c => [c, caps[c] / total]));
  const fixed = new Set();
  for (let guard = 0; guard < codes.length + 1; guard++) {
    const over = codes.filter(c => !fixed.has(c) && w[c] > cap + 1e-12);
    if (!over.length) break;
    for (const c of over) { fixed.add(c); w[c] = cap; }
    const free = codes.filter(c => !fixed.has(c)), freeSum = free.reduce((s, c) => s + w[c], 0), room = 1 - fixed.size * cap;
    for (const c of free) w[c] = freeSum > 0 ? w[c] / freeSum * room : room / free.length;
  }
  return w;
}

// ---------- 트렌치 ----------
// One tranche: weights at formation, turned into share counts on a 1-won sleeve at the formation prices.
export function makeTranche(weights, priceAt) {
  const shares = {};
  for (const [c, w] of Object.entries(weights)) { const p = priceAt(c); if (p > 0 && w > 0) shares[c] = w / p; }
  return shares;
}
// Value of a tranche at the prices `priceAt` (a stock without a price keeps its last known price, see backtest).
export const trancheValue = (shares, priceAt) => Object.entries(shares).reduce((s, [c, n]) => s + n * priceAt(c), 0);
// Drifted weights of one tranche.
export function trancheWeights(shares, priceAt) {
  const v = trancheValue(shares, priceAt), out = {};
  if (!(v > 0)) return out;
  for (const [c, n] of Object.entries(shares)) out[c] = n * priceAt(c) / v;
  return out;
}
// The live portfolio: each active tranche counts 1/H (H = number of active tranches), inside it the drifted weights.
export function averageTranches(trancheList, priceAt) {
  const live = trancheList.filter(t => t && Object.keys(t).length);
  const out = {};
  for (const t of live) for (const [c, w] of Object.entries(trancheWeights(t, priceAt))) out[c] = (out[c] || 0) + w / live.length;
  return out;
}

// ---------- 지표 ----------
export function monthEnds(curve) {
  const out = [];
  for (let i = 0; i < curve.length; i++) if (i === curve.length - 1 || curve[i + 1].date.slice(0, 6) !== curve[i].date.slice(0, 6)) out.push(curve[i]);
  return out;
}
const mean = a => a.reduce((s, x) => s + x, 0) / (a.length || 1);
const sd = a => { const m = mean(a); return a.length > 1 ? Math.sqrt(a.reduce((s, x) => s + (x - m) ** 2, 0) / (a.length - 1)) : 0; };
const days = (a, b) => (Date.UTC(+b.slice(0, 4), +b.slice(4, 6) - 1, +b.slice(6)) - Date.UTC(+a.slice(0, 4), +a.slice(4, 6) - 1, +a.slice(6))) / 86400000;
// curve: [{date, value}] (daily). Monthly returns from month-end points; the first month runs from the first point.
export function monthlyReturns(curve) {
  if (curve.length < 2) return [];
  const ends = monthEnds(curve), out = [];
  let prev = curve[0];
  for (const e of ends) { if (e.date === prev.date) continue; out.push({month: e.date.slice(0, 6), r: e.value / prev.value - 1}); prev = e; }
  return out;
}
// 샤프 = 연환산 평균 월수익률 ÷ 연환산 변동성 (무위험 금리 차감 없음, 리포트 정의 「수익률 ÷ 변동성」을 따름).
export function curveMetrics(curve, bench) {
  if (curve.length < 2) return null;
  const first = curve[0], last = curve.at(-1), span = days(first.date, last.date);
  const mr = monthlyReturns(curve).map(x => x.r);
  const vol = sd(mr) * Math.sqrt(12);
  let peak = -Infinity, mdd = 0;
  for (const p of curve) { peak = Math.max(peak, p.value); mdd = Math.min(mdd, p.value / peak - 1); }
  const out = {from: first.date, to: last.date, months: mr.length, total: last.value / first.value - 1,
    cagr: span >= 365 ? (last.value / first.value) ** (365.25 / span) - 1 : null, vol, sharpe: vol > 0 ? mean(mr) * 12 / vol : null, mdd};
  if (bench) {
    const a = new Map(monthlyReturns(curve).map(x => [x.month, x.r])), b = monthlyReturns(bench).filter(x => a.has(x.month));
    const up = b.filter(x => x.r > 0), down = b.filter(x => x.r < 0);
    out.hit = b.length ? b.filter(x => a.get(x.month) > x.r).length / b.length : null;
    out.upCapture = up.length ? mean(up.map(x => a.get(x.month))) / mean(up.map(x => x.r)) : null;
    out.downCapture = down.length ? mean(down.map(x => a.get(x.month))) / mean(down.map(x => x.r)) : null;
    out.comparedMonths = b.length;
  }
  return out;
}
export function yearlyReturns(curve) {
  const out = [];
  let start = curve[0];
  for (let i = 0; i < curve.length; i++) {
    const y = curve[i].date.slice(0, 4);
    if (i === curve.length - 1 || curve[i + 1].date.slice(0, 4) !== y) { out.push({year: y, r: curve[i].value / start.value - 1, from: start.date, to: curve[i].date}); start = curve[i]; }
  }
  return out;
}

// ---------- 백테스트 ----------
// input: {calendar: ['YYYYMMDD' ...] (benchmark trading days), bench: Map(date → close), prices: {code: Map(date → close)},
//   shares: {code: shares outstanding} (market cap = shares × close), links: {code: [groupId]}, groups, exports}
// Formation dates: the first trading day on or after the 16th of each month. Fills at that day's close.
export function formationDates(calendar, day = 16) {
  const out = [], seen = new Set();
  for (const d of calendar) { const m = d.slice(0, 6); if (!seen.has(m) && Number(d.slice(6)) >= day) { seen.add(m); out.push({month: m, date: d}); } }
  return out;
}
export function priceLookup(prices) {
  // Last known close on or before a date (no look-ahead); null before the first bar.
  const sorted = Object.fromEntries(Object.entries(prices).map(([c, m]) => [c, [...m.keys()].sort()]));
  return (code, date) => {
    const m = prices[code], ds = sorted[code];
    if (!m || !ds?.length) return null;
    if (m.has(date)) return m.get(date);
    let lo = 0, hi = ds.length - 1, ans = -1;
    while (lo <= hi) { const mid = (lo + hi) >> 1; if (ds[mid] <= date) { ans = mid; lo = mid + 1; } else hi = mid - 1; }
    return ans < 0 ? null : m.get(ds[ans]);
  };
}
// Which stocks can enter a formation on `date`: a price that day (listed and trading) and a signal.
export function formation(input, f, rules = DEFAULT_RULES, lookup = priceLookup(input.prices)) {
  const signals = allGroupSignals(input.exports, input.groups, f.month, rules.lag);
  const rows = [];
  for (const [code, gids] of Object.entries(input.links)) {
    if (!input.prices[code]?.has(f.date) || !(input.shares[code] > 0)) continue;
    rows.push({code, signal: stockSignal(gids, signals)});
  }
  const picked = topShare(rows, rules.top);
  const caps = Object.fromEntries(picked.map(r => [r.code, input.shares[r.code] * lookup(r.code, f.date)]));
  return {month: f.month, date: f.date, signals, ranked: rows.filter(r => r.signal !== null).length, eligible: rows.length, picked, weights: capWeights(caps, rules.cap)};
}
export function backtest(input, rules = DEFAULT_RULES) {
  const r = {...DEFAULT_RULES, ...rules};
  const lookup = priceLookup(input.prices);
  const cal = input.calendar, dates = formationDates(cal, r.formationDay);
  const forms = [];
  for (const f of dates) { const x = formation(input, f, r, lookup); if (x.picked.length) forms.push({...x, scheduledIndex: dates.indexOf(f)}); }
  if (!forms.length) return null;
  // A tranche formed at schedule slot s is held until slot s + hold (the start of that slot), or to the data end.
  const startDate = forms[0].date, startIdx = cal.indexOf(startDate);
  const slotOf = new Map(dates.map((f, i) => [f.date, i]));
  const lastSlot = forms.at(-1).scheduledIndex + r.hold; // the portfolio is empty from this slot on
  const endDate = dates[lastSlot]?.date || cal.at(-1);
  const tranches = []; // {slot, shares, base}
  let equity = 1, sleeves = [], curve = [], benchCurve = [], costPaid = 0, turnoverSum = 0, rebalances = 0;
  const b0 = input.bench.get(startDate);
  for (let i = startIdx; i < cal.length && cal[i] <= endDate; i++) {
    const d = cal[i], px = c => lookup(c, d);
    const slot = slotOf.get(d);
    if (slot !== undefined) {
      // value today of the old sleeves, then rebalance into the active tranches
      const before = {};
      if (sleeves.length) {
        const vals = sleeves.map(s => s.weight * trancheValue(s.shares, px) / s.base), tot = vals.reduce((a, b) => a + b, 0);
        equity *= tot; // equity was tracked relative to the last rebalance
        sleeves.forEach((s, k) => { for (const [c, w] of Object.entries(trancheWeights(s.shares, px))) before[c] = (before[c] || 0) + w * vals[k] / tot; });
      }
      const f = forms.find(x => x.date === d);
      if (f) tranches.push({slot, shares: makeTranche(f.weights, px)});
      const active = tranches.filter(t => slot < t.slot + r.hold && slot >= t.slot);
      if (!active.length) break;
      const after = averageTranches(active.map(t => t.shares), px);
      const turnover = [...new Set([...Object.keys(before), ...Object.keys(after)])].reduce((s, c) => s + Math.abs((after[c] || 0) - (before[c] || 0)), 0);
      const cost = turnover * r.oneWayCost;
      equity *= 1 - cost; costPaid += cost; turnoverSum += turnover; rebalances++;
      sleeves = active.map(t => ({shares: t.shares, weight: 1 / active.length, base: trancheValue(t.shares, px)}));
      curve.push({date: d, value: equity});
    } else {
      const v = sleeves.reduce((s, x) => s + x.weight * trancheValue(x.shares, px) / x.base, 0);
      curve.push({date: d, value: equity * v});
    }
    const bv = input.bench.get(d);
    if (bv > 0 && b0 > 0) benchCurve.push({date: d, value: bv / b0});
  }
  // current holdings at the last day: the active sleeves' drifted weights, each sleeve by its value
  const lastDay = curve.at(-1)?.date, px = c => lookup(c, lastDay);
  const vals = sleeves.map(s => s.weight * trancheValue(s.shares, px) / s.base), tot = vals.reduce((a, b) => a + b, 0) || 1;
  const holdings = {};
  sleeves.forEach((s, k) => { for (const [c, w] of Object.entries(trancheWeights(s.shares, px))) holdings[c] = (holdings[c] || 0) + w * vals[k] / tot; });
  const years = curve.length > 1 ? days(curve[0].date, curve.at(-1).date) / 365.25 : 0;
  return {rules: r, curve, bench: benchCurve, formations: forms.map(f => ({month: f.month, date: f.date, eligible: f.eligible, ranked: f.ranked, picked: f.picked.map(p => p.code), weights: f.weights})),
    holdings, holdingsDate: lastDay, activeTranches: sleeves.length,
    turnoverPerYear: years > 0 ? turnoverSum / years : null, costPerYear: years > 0 ? costPaid / years : null, rebalances};
}

// In-sample / out-of-sample: the same rules (nothing is fitted) measured on the first part and the rest separately.
export function splitCurve(curve, frac = 2 / 3) {
  const k = Math.max(1, Math.min(curve.length - 2, Math.round((curve.length - 1) * frac)));
  return [curve.slice(0, k + 1), curve.slice(k)];
}
