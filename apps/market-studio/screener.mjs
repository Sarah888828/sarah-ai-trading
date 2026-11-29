// Screener rows, valuation score, filters and CSV. Pure; shared by the browser, update-fundamentals.mjs and tests.
// Missing or loss-making inputs give null (shown as N/A); nothing is estimated.
import { sectorRanking } from './market-stats.mjs';
const amount = value => {
  const text = String(value ?? '').replaceAll(',', '').trim();
  return /^-?\d+(\.\d+)?$/.test(text) ? Number(text) : null;
};

// OpenDART fnlttMultiAcnt rows of one company → the accounts we use. Consolidated (CFS) first, else separate (OFS).
export function pickAccounts(rows) {
  for (const fs of ['CFS', 'OFS']) {
    const own = rows.filter(r => r.fs_div === fs);
    if (!own.length) continue;
    const find = (test, field = 'thstrm_amount') => { const row = own.find(r => test.test(String(r.account_nm).replace(/\s/g, ''))); return row ? amount(row[field]) : null; };
    const revenue = /^(매출액|수익\(매출액\)|영업수익)$/;
    return {
      fs,
      revenue: find(revenue),
      revenuePrev: find(revenue, 'frmtrm_amount'),
      operatingIncome: find(/^영업이익(\(손실\))?$/),
      netIncome: find(/^당기순이익(\(손실\))?$/),
      equity: find(/^자본총계$/),
    };
  }
  return null;
}

// OpenDART corpCode.xml arrives as a zip with one file; read it via the central directory (Node Buffer; inflateRaw from node:zlib).
export function unzipSingle(buf, inflateRaw) {
  let end = buf.length - 22;
  while (end >= 0 && buf.readUInt32LE(end) !== 0x06054b50) end--;
  if (end < 0) throw new Error('zip 형식이 아닙니다.');
  const central = buf.readUInt32LE(end + 16);
  if (buf.readUInt32LE(central) !== 0x02014b50) throw new Error('zip 디렉터리를 읽을 수 없습니다.');
  const method = buf.readUInt16LE(central + 10), size = buf.readUInt32LE(central + 20), local = buf.readUInt32LE(central + 42);
  const start = local + 30 + buf.readUInt16LE(local + 26) + buf.readUInt16LE(local + 28), data = buf.subarray(start, start + size);
  return method === 8 ? inflateRaw(data) : data;
}

// core: shown by default; mobile: still shown at phone width; quote: comes from the market-tab snapshot.
export const COLUMNS = [
  {key: 'name', label: '종목', core: true, mobile: true}, {key: 'market', label: '시장'}, {key: 'sector', label: '업종', core: true},
  {key: 'cap', label: '시가총액', unit: '억원', digits: 0, filter: true, core: true, mobile: true},
  {key: 'per', label: 'PER', digits: 1, filter: true, core: true, mobile: true}, {key: 'pbr', label: 'PBR', digits: 2, filter: true, core: true},
  {key: 'roe', label: 'ROE(%)', digits: 1, filter: true, core: true}, {key: 'opMargin', label: '영업이익률(%)', digits: 1, filter: true},
  {key: 'revenueGrowth', label: '매출 성장률(%)', digits: 1, filter: true},
  {key: 'change', label: '당일(%)', digits: 2, filter: true, quote: true, signed: true, core: true, mobile: true},
  {key: 'return5', label: '1주(%)', digits: 2, filter: true, quote: true, signed: true},
  {key: 'return20', label: '1개월(%)', digits: 2, filter: true, quote: true, signed: true, core: true},
  {key: 'volumeRatio', label: '상대 거래량(배)', digits: 2, filter: true, quote: true},
  {key: 'rsi14', label: 'RSI(14)', digits: 1, filter: true, quote: true}, {key: 'vsMa20', label: 'MA20 대비(%)', digits: 1, filter: true, quote: true, signed: true},
  {key: 'vsMa60', label: 'MA60 대비(%)', digits: 1, filter: true, quote: true, signed: true}, {key: 'fromHigh100', label: '100일 고점 대비(%)', digits: 1, filter: true, quote: true, signed: true},
  {key: 'score', label: '저평가 점수', digits: 0, filter: true, core: true, mobile: true},
];
const FINANCIAL = new Set(['per', 'pbr', 'roe', 'opMargin', 'revenueGrowth', 'score']);

// 우선주: a name ending in 우/1우/2우B/우(전환) and a code not ending in 0 (common shares end in 0; 성우·이오플로우 are common).
export const isPreferred = item => !String(item.code).endsWith('0') && /(\d?우[A-C]?|우\(전환\))$/.test(item.name);

// cap is 억원 (종목마스터 전일 시가총액); OpenDART amounts are 원.
// A preferred share never borrows the common share's statements: its financial values stay N/A.
export function buildRows(list, entries, sectors, fundamentals) {
  return list.filter(item => item.kind === 'STOCK').map(item => {
    const preferred = isPreferred(item), fs = preferred ? null : fundamentals[item.code];
    const m = entries[item.code] || {}, f = fs || {}, capWon = item.cap > 0 ? item.cap * 1e8 : null;
    const positive = v => v !== null && v !== undefined && v > 0;
    return {
      code: item.code, name: item.name, market: item.market, sector: sectors[item.code] || '업종 미분류', cap: item.cap > 0 ? item.cap : null,
      preferred, hasFs: Boolean(fs), netIncome: f.netIncome ?? null, equity: f.equity ?? null,
      per: capWon && positive(f.netIncome) ? capWon / f.netIncome : null,
      pbr: capWon && positive(f.equity) ? capWon / f.equity : null,
      roe: positive(f.equity) && f.netIncome !== null && f.netIncome !== undefined ? f.netIncome / f.equity * 100 : null,
      opMargin: positive(f.revenue) && f.operatingIncome !== null && f.operatingIncome !== undefined ? f.operatingIncome / f.revenue * 100 : null,
      revenueGrowth: positive(f.revenuePrev) && f.revenue !== null && f.revenue !== undefined ? (f.revenue / f.revenuePrev - 1) * 100 : null,
      change: m.change ?? null, return5: m.return5 ?? null, return20: m.return20 ?? null, volumeRatio: m.volumeRatio ?? null,
      rsi14: m.rsi14 ?? null, vsMa20: m.vsMa20 ?? null, vsMa60: m.vsMa60 ?? null, fromHigh100: m.fromHigh100 ?? null, newHigh100: m.newHigh100 === true,
    };
  });
}

// Within each sector: mean of (100 − PER percentile), (100 − PBR percentile), ROE percentile.
// Needs all three values and at least 3 sector peers with all three; otherwise null. ranks keeps the three percentiles.
export function addValuationScores(rows) {
  const bySector = new Map();
  for (const r of rows) {
    r.score = null; r.ranks = null;
    if (r.per === null || r.pbr === null || r.roe === null) continue;
    if (!bySector.has(r.sector)) bySector.set(r.sector, []);
    bySector.get(r.sector).push(r);
  }
  const percentile = (values, v) => (values.filter(x => x < v).length + values.filter(x => x === v).length / 2) / values.length * 100;
  for (const peers of bySector.values()) {
    if (peers.length < 3) continue;
    const per = peers.map(r => r.per), pbr = peers.map(r => r.pbr), roe = peers.map(r => r.roe);
    for (const r of peers) {
      r.ranks = {per: percentile(per, r.per), pbr: percentile(pbr, r.pbr), roe: percentile(roe, r.roe)};
      r.score = ((100 - r.ranks.per) + (100 - r.ranks.pbr) + r.ranks.roe) / 3;
    }
  }
  return rows;
}

const median = values => {
  const v = [...values].sort((a, b) => a - b), mid = v.length >> 1;
  return !v.length ? null : v.length % 2 ? v[mid] : (v[mid - 1] + v[mid]) / 2;
};
// One line per sector for the screener's first screen: cap-weighted 당일·1주·1개월 (sectorRanking), up/down and
// collected counts, and median PER·PBR·ROE over the stocks that have all three (valued = that sample size).
export function sectorOverview(rows) {
  const entries = Object.fromEntries(rows.map(r => [r.code, r])), sectors = Object.fromEntries(rows.map(r => [r.code, r.sector]));
  const [day, week, month] = ['change', 'return5', 'return20'].map(key => new Map(sectorRanking(rows, entries, sectors, key).map(s => [s.sector, s])));
  const groups = Map.groupBy(rows, r => r.sector);
  return [...groups].map(([sector, own]) => {
    const valued = own.filter(r => r.per !== null && r.pbr !== null && r.roe !== null), d = day.get(sector);
    return {
      sector, total: own.length, collected: own.filter(r => r.change !== null).length, up: d?.up ?? 0, down: d?.down ?? 0,
      change: d?.change ?? null, return5: week.get(sector)?.change ?? null, return20: month.get(sector)?.change ?? null,
      valued: valued.length, per: median(valued.map(r => r.per)), pbr: median(valued.map(r => r.pbr)), roe: median(valued.map(r => r.roe)),
    };
  });
}
// by: 'change' | 'return20' (high first) or 'value' (lowest median PER first). Sectors without the value go last.
export const SECTOR_SORTS = {change: '당일 등락률', return20: '1개월 등락률', value: '저평가(중앙값 PER 낮은 순)'};
export function sortSectors(list, by) {
  const key = by === 'value' ? 'per' : by, dir = by === 'value' ? 1 : -1;
  return [...list].sort((a, b) => a[key] === null ? (b[key] === null ? 0 : 1) : b[key] === null ? -1 : (a[key] - b[key]) * dir || b.total - a.total);
}

// Candidates of one sector: valuation score high first, ties by 1개월 등락률. Stocks without a score are counted, never ranked.
export function sectorCandidates(rows, sector, n = 10) {
  const own = rows.filter(r => r.sector === sector), r20 = r => r.return20 ?? -Infinity;
  const ranked = own.filter(r => r.score !== null).sort((a, b) => b.score - a.score || (r20(b) > r20(a)) - (r20(b) < r20(a)));
  const unscored = own.filter(r => r.score === null);
  const noFs = unscored.filter(r => r.preferred || !r.hasFs).length;
  const loss = unscored.filter(r => !r.preferred && r.hasFs && !(r.netIncome > 0 && r.equity > 0)).length;
  return {top: ranked.slice(0, n), ranked: ranked.length, total: own.length, excluded: {noFs, loss, other: unscored.length - noFs - loss}};
}

// Why a candidate is listed, from its sector percentiles: the metrics in the better half, strongest first.
export function candidateReason(row) {
  if (!row.ranks) return '';
  const parts = [['PER', row.ranks.per, '하위'], ['PBR', row.ranks.pbr, '하위'], ['ROE', 100 - row.ranks.roe, '상위']]
    .filter(([, p]) => p <= 50).sort((a, b) => a[1] - b[1]).map(([k, p, side]) => `${k} ${side} ${Math.max(10, Math.ceil(p / 10) * 10)}%`);
  return parts.length ? `업종 내 ${parts.join(', ')}` : '세 지표 모두 업종 중간보다 불리';
}

// Very low PER or very high ROE usually means a one-off gain or consolidated profit that includes minority interests.
// Only a warning to check the filing; the ranking itself is not adjusted.
export const oneOffWarning = row => (row.per !== null && row.per < 3) || (row.roe !== null && row.roe > 30);

// "#screener/코스피%20전기·전자" → {tab: 'screener', sector: '코스피 전기·전자'}; other tabs and "#screener" give sector null.
export function parseRoute(hash) {
  const [tab = '', ...rest] = String(hash).replace(/^#/, '').split('/');
  let sector = rest.join('/');
  try { sector = decodeURIComponent(sector); } catch { /* keep the raw text */ }
  return {tab, sector: sector || null};
}
export const sectorHash = sector => '#screener/' + encodeURIComponent(sector);

// filters: {market, sector, newHigh100, ranges: {key: {min, max}}}. A null value never passes an active range.
export function applyFilters(rows, filters) {
  const ranges = activeRanges(filters);
  return rows.filter(row => (!filters.market || row.market === filters.market)
    && (!filters.sector || row.sector === filters.sector)
    && (!filters.newHigh100 || row.newHigh100)
    && ranges.every(([key, r]) => row[key] !== null && (!Number.isFinite(r.min) || row[key] >= r.min) && (!Number.isFinite(r.max) || row[key] <= r.max)));
}

const activeRanges = filters => Object.entries(filters.ranges || {}).filter(([, r]) => Number.isFinite(r.min) || Number.isFinite(r.max));
// How many rows a quote condition drops only because their quote was never collected (other conditions passed).
export function quoteExcluded(rows, filters) {
  const quoteKeys = new Set(COLUMNS.filter(c => c.quote).map(c => c.key));
  const ranges = activeRanges(filters);
  if (!filters.newHigh100 && !ranges.some(([key]) => quoteKeys.has(key))) return 0;
  const others = {...filters, newHigh100: false, ranges: Object.fromEntries(ranges.filter(([key]) => !quoteKeys.has(key)))};
  return applyFilters(rows.filter(r => r.change === null), others).length;
}

// Why a cell is N/A, for its tooltip. Only reasons the data shows; otherwise a generic one.
export function naReason(row, key) {
  if (COLUMNS.find(c => c.key === key)?.quote) return '시세 미수집: 시장 탭에서 수집하면 채워집니다';
  if (!FINANCIAL.has(key)) return '데이터 없음';
  if (row.preferred) return '우선주: 재무 미제공(OpenDART 재무는 보통주 회사 단위)';
  if (!row.hasFs) return 'OpenDART 재무 없음';
  if (key === 'per' && !(row.netIncome > 0)) return '적자(순이익 ≤ 0): PER 미산출';
  if ((key === 'pbr' || key === 'roe') && !(row.equity > 0)) return '자본잠식(자본 ≤ 0)';
  if (key === 'score') return 'PER·PBR·ROE가 모두 있는 같은 업종 종목이 3개 미만이거나 값 부족';
  return '재무 항목 부족';
}

// Display text of one screener cell; percentage changes use the same pct() as the market tab.
export function cellText(row, col, pct) {
  const v = row[col.key];
  if (v === null || v === undefined) return 'N/A';
  if (col.signed) return pct(v, col.digits);
  return typeof v === 'number' ? v.toLocaleString('ko-KR', {minimumFractionDigits: col.digits, maximumFractionDigits: col.digits}) : String(v);
}

export const PRESETS = {
  '저PER': {ranges: {per: {max: 10}}},
  '저PBR': {ranges: {pbr: {max: 1}}},
  '고ROE 저PBR': {ranges: {roe: {min: 15}, pbr: {max: 1.5}}},
  '거래량 급증': {ranges: {volumeRatio: {min: 3}}},
  '100일 고점 돌파': {newHigh100: true},
  '과매도(RSI<30)': {ranges: {rsi14: {max: 29.999}}},
};

export function toCsv(rows) {
  const cell = v => v === null || v === undefined ? 'N/A' : /[",\n]/.test(String(v)) ? `"${String(v).replaceAll('"', '""')}"` : String(v);
  const cols = [{key: 'code', label: '코드'}, ...COLUMNS.map(c => c.unit ? {...c, label: `${c.label}(${c.unit})`} : c)];
  return '﻿' + [cols.map(c => cell(c.label)).join(','), ...rows.map(r => cols.map(c => cell(typeof r[c.key] === 'number' && c.digits !== undefined ? Number(r[c.key].toFixed(c.digits + 2)) : r[c.key])).join(','))].join('\r\n');
}
