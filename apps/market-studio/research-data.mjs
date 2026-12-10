// Research views (리서치 포트폴리오, 수출 모멘텀): reading the data files and turning bars into the inputs of
// research-portfolio.mjs and export-alpha.mjs. File reads only; no network, nothing that can place an order.
import { readFile, readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { backtest, curveMetrics, yearlyReturns, splitCurve, allGroupSignals, groupSignal, stockSignal, DEFAULT_RULES, hsCodes, addMonths } from './export-alpha.mjs';

export const SOURCE = {broker: '미래에셋증권', report: 'Agentic Quant: AI로 발굴하는 수출의 알파', date: '2026-11-16'};
const readJson = async file => JSON.parse(await readFile(file, 'utf8'));

export async function loadPortfolios(root) {
  const dir = join(root, 'research', 'portfolios');
  const files = (await readdir(dir).catch(() => [])).filter(f => /^[\w-]+\.json$/.test(f)).sort().reverse();
  return Promise.all(files.map(f => readJson(join(dir, f))));
}
export const loadGroups = root => readJson(join(root, 'research', 'export-groups.json'));
export const loadExports = root => readJson(join(root, 'research', 'exports-monthly.json')).catch(() => null);
export const loadMapping = root => readJson(join(root, 'research', 'export-mapping.json')).catch(() => null);

// KOSPI-listed companies with at least one link → {code: [groupId]}.
export function linksOf(mapping, master) {
  const kospi = new Set(master.filter(x => x.market === 'KOSPI').map(x => x.code));
  return Object.fromEntries((mapping?.companies || []).filter(c => c.links.length && kospi.has(c.code)).map(c => [c.code, [...new Set(c.links.map(l => l.group))]]));
}
// Every code the research views need prices for. 069500 (KODEX 200) stands in for KOSPI when the KOSPI series is short.
export async function researchCodes(root) {
  const master = await readJson(join(root, 'master.json'));
  const codes = new Set(['069500']);
  for (const p of await loadPortfolios(root)) for (const s of p.sectors) for (const st of s.stocks) codes.add(st.code);
  for (const c of Object.keys(linksOf(await loadMapping(root), master))) codes.add(c);
  return [...codes];
}

export const closeMap = bars => new Map((bars || []).filter(b => b.close > 0).map(b => [b.date, b.close]));
// Market cap (원) on `date` = the master's cap (억원, previous close of master-meta's date) scaled by the price move.
export function capOn(item, closes, date, masterDate) {
  if (!item?.cap || !closes?.size) return null;
  const ds = [...closes.keys()].sort();
  const at = d => { const k = ds.filter(x => x <= d).at(-1); return k ? closes.get(k) : null; };
  const ref = at(masterDate), now = at(date);
  return ref > 0 && now > 0 ? item.cap * 1e8 * now / ref : null;
}
export function sharesOf(item, closes, masterDate) {
  if (!item?.cap || !closes?.size) return null;
  const k = [...closes.keys()].sort().filter(x => x <= masterDate).at(-1);
  return k ? item.cap * 1e8 / closes.get(k) : null;
}
// master-meta generatedAt is the file date; its cap is the close of the trading day before.
export const masterCloseDate = meta => { const d = String(meta?.generatedAt || '').replaceAll('-', ''); if (!/^\d{8}$/.test(d)) return '99999999'; const t = new Date(Date.UTC(+d.slice(0, 4), +d.slice(4, 6) - 1, +d.slice(6) - 1)); return t.toISOString().slice(0, 10).replaceAll('-', ''); };

const thin = (curve, step = 5) => curve.filter((p, i) => i % step === 0 || i === curve.length - 1).map(p => ({date: p.date, value: Math.round(p.value * 1e5) / 1e5}));

// The whole 수출 모멘텀 view from loaded data. bars: {code: [{date, close}]}, benchmark: {name, bars}.
export function exportMomentumView({groups, exports, mapping, master, meta, bars, benchmark}) {
  const items = new Map(master.map(x => [x.code, x]));
  const links = linksOf(mapping, master);
  const prices = {}, shares = {};
  const mDate = masterCloseDate(meta);
  for (const code of Object.keys(links)) {
    const cm = closeMap(bars[code]);
    if (!cm.size) continue;
    prices[code] = cm; shares[code] = sharesOf(items.get(code), cm, mDate);
  }
  const bench = closeMap(benchmark.bars), calendar = [...bench.keys()].sort();
  const input = {calendar, bench, prices, shares, links, groups: groups.groups, exports};
  const run = rules => backtest(input, {...DEFAULT_RULES, ...rules});
  const net = run({oneWayCost: DEFAULT_RULES.oneWayCost}), gross = run({oneWayCost: 0});
  if (!gross) return {error: '백테스트를 만들 데이터가 없습니다(수출 통계·가격·매핑을 확인하세요).'};
  const m = c => curveMetrics(c.curve, c.bench);
  const benchMetrics = curveMetrics(gross.bench);
  const [isCurve, oosCurve] = splitCurve(gross.curve), [isBench, oosBench] = splitCurve(gross.bench);
  const variants = [];
  for (const [label, rules] of [['기본(상위 35%·3개월·상한 20%)', {}], ['상위 30%', {top: 0.30}], ['상위 40%', {top: 0.40}], ['6개월 보유', {hold: 6}], ['12개월 보유', {hold: 12}], ['상한 15%', {cap: 0.15}], ['상한 25%', {cap: 0.25}], ['신호 한 달 늦게', {lag: 1}]]) {
    const r = run({oneWayCost: 0, ...rules});
    if (!r) { variants.push({label, error: '데이터 부족'}); continue; }
    const mm = curveMetrics(r.curve, r.bench), bm = curveMetrics(r.bench);
    variants.push({label, cagr: mm.cagr, total: mm.total, sharpe: mm.sharpe, hit: mm.hit, benchTotal: bm.total, beat: mm.total > bm.total});
  }
  const yearly = yearlyReturns(gross.curve).map(y => ({...y, bench: (yearlyReturns(gross.bench).find(b => b.year === y.year) || {}).r ?? null}));
  // the latest formation: every linked stock with its signal (null = "-", no data) and whether it was picked
  const last = gross.formations.at(-1);
  const signals = allGroupSignals(exports, groups.groups, last.month);
  const name = c => items.get(c)?.name || c;
  const groupName = Object.fromEntries(groups.groups.map(g => [g.id, g.name]));
  const holdings = Object.entries(gross.holdings).sort((a, b) => b[1] - a[1]).map(([code, w]) => ({code, name: name(code), weight: w, groups: (links[code] || []).map(g => groupName[g]), signal: stockSignal(links[code] || [], signals)}));
  const groupRows = groups.groups.map(g => ({id: g.id, name: g.name, sector: g.sector, window: g.window, hs: hsCodes(g).length, heldBack: g.heldBack || null, signal: signals[g.id], hsRevision: signals[g.id] === null && groupSignal(exports, {...g, revisedAt: []}, last.month) !== null, stocks: Object.entries(links).filter(([, gs]) => gs.includes(g.id)).length}));
  const latestData = exports.months.at(-1);
  return {
    source: {...SOURCE, pages: '43쪽(규칙·표 13), 46쪽(성과), 55쪽(현재 포트폴리오)'},
    reportNumbers: {cagr: 0.199, sharpe: 0.65, marketCagr: 0.107, marketSharpe: 0.43, hit: 0.574, period: '2017.4~2026.10'},
    rules: DEFAULT_RULES,
    data: {
      exports: {from: exports.months[0], to: latestData, sources: exports.sources, nextFormationNeeds: addMonths(latestData, 1)},
      benchmark: benchmark.name, benchmarkNote: benchmark.note || null,
      prices: {stocks: Object.keys(prices).length, linked: Object.keys(links).length, source: Object.values(bars).find(b => b?.source)?.source || null},
      mapping: {candidates: mapping?.candidates ?? null, mapped: Object.keys(links).length, generatedAt: mapping?.generatedAt || null},
    },
    metrics: {gross: m(gross), net: m(net), bench: benchMetrics, costPerYear: net.costPerYear, turnoverPerYear: net.turnoverPerYear},
    checks: {inSample: {strategy: curveMetrics(isCurve, isBench), bench: curveMetrics(isBench)}, outOfSample: {strategy: curveMetrics(oosCurve, oosBench), bench: curveMetrics(oosBench)}, variants},
    curve: thin(gross.curve), curveNet: thin(net.curve), bench: thin(gross.bench), yearly,
    formations: gross.formations.map(f => ({month: f.month, date: f.date, eligible: f.eligible, ranked: f.ranked, picked: f.picked.length})),
    holdings, holdingsDate: gross.holdingsDate, activeTranches: gross.activeTranches, lastFormation: {month: last.month, date: last.date},
    groups: groupRows,
  };
}

// Today's bar before the close (15:30 KST, with a margin) is an intraday value, not a close: drop it.
export const closedBars = (bars, today, hhmm) => (bars || []).filter(b => b.date < today || (b.date === today && String(hhmm) >= '1540'));
// 키움 ka20006 gives index points × 100 (KOSPI 1,918.76 → 191876). Ratios do not care, but the saved file and the
// screen should show the real level, so a series whose median is above 20,000 is divided by 100.
export function indexLevel(bars) {
  const cs = (bars || []).map(b => b.close).filter(c => c > 0).sort((a, b) => a - b);
  const med = cs[Math.floor(cs.length / 2)];
  return med > 20000 ? bars.map(b => ({...b, close: b.close / 100})) : bars || [];
}
// A file saved today is reused, except one saved before the close once the close has passed (it lacks today's close).
// Files without savedTime (older versions) count as saved before the close.
export const savedIsFresh = (saved, today, hhmm) => Boolean(saved) && saved.savedDate === today && (String(hhmm) < '1540' || String(saved.savedTime || '0000') >= '1540');
