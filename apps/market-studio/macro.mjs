// Market indicator and flow parsers: 나무 해외선물(WTI)·KRX 금현물, 미 재무부 국채 금리 CSV, 키움 수급·순위 TR.
// Pure functions shared by server.mjs and the tests. Every result carries the response's own date/time when it has one.

export const num = value => {
  if (value === null || value === undefined || String(value).trim() === '') return null;
  const n = Number(String(value).trim().replaceAll(',', ''));
  return Number.isFinite(n) ? n : null;
};
const hhmm = t => /^\d{6}$/.test(String(t)) ? `${String(t).slice(0, 2)}:${String(t).slice(2, 4)}` : null;

// CME month codes. The two nearest contract months after today's KST month: on 12/6 → Jan(F27) and Feb(G27).
const MONTHS = 'FGHJKMNQUVXZ';
export function futureCandidates(root, kstYmd) {
  const y = Number(kstYmd.slice(0, 4)), m = Number(kstYmd.slice(4, 6));
  return [1, 2].map(ahead => {
    const index = (m - 1 + ahead) % 12, year = y + Math.floor((m - 1 + ahead) / 12);
    return `${root}${MONTHS[index]}${String(year).slice(2)}`;
  });
}
// /gbfuture/quote/v1/current Output_0. The most traded of the candidates is the one quoted (선도월물 = 거래량 최다).
export function parseFuture(out) {
  const price = num(out?.last), previous = num(out?.pcls);
  if (!out?.iem_cd || price === null || price <= 0 || previous === null || previous <= 0) return null;
  const month = String(out.iem_nm || '').match(/-(\d{2})(\d{2})\s*$/);
  return {
    code: String(out.iem_cd).trim(), name: String(out.iem_nm || '').trim(),
    contract: month ? `20${month[1]}년 ${Number(month[2])}월물` : null,
    price, change: (price - previous) / previous * 100, volume: num(out.tvol) ?? 0,
    tradeDate: /^\d{8}$/.test(String(out.sday)) ? String(out.sday) : null, time: hhmm(out.tdtm), currency: String(out.cur || '').trim() || null,
  };
}
export const pickFront = quotes => quotes.filter(Boolean).sort((a, b) => b.volume - a.volume)[0] || null;

// /krgold/quote/v1/goldCurrent Output_0 (KRX 금시장, 원/g). prdy_ctrt has no sign, so the change comes from the two prices.
export function parseGold(out) {
  const price = num(out?.stck_prpr), previous = num(out?.stck_prdy_clpr);
  if (price === null || price <= 0 || previous === null || previous <= 0) return null;
  return {code: String(out.iem_cd || '').trim(), name: String(out.iem_nm || '').trim(), price, change: (price - previous) / previous * 100, time: hhmm(out.bsop_hour)};
}

// U.S. Treasury "Daily Treasury Par Yield Curve Rates" CSV (newest row first, MM/DD/YYYY). → latest and previous 2Y/10Y.
export function parseTreasuryCsv(text) {
  const lines = String(text).trim().split(/\r?\n/).filter(Boolean);
  if (lines.length < 2) return null;
  const head = lines[0].split(',').map(h => h.replace(/"/g, '').trim());
  const col = name => head.indexOf(name);
  const [i2, i10] = [col('2 Yr'), col('10 Yr')];
  if (col('Date') !== 0 || i2 < 0 || i10 < 0) return null;
  const rows = lines.slice(1).map(line => {
    const cells = line.split(','), m = cells[0].match(/^(\d{2})\/(\d{2})\/(\d{4})$/);
    return m ? {date: `${m[3]}${m[1]}${m[2]}`, y2: num(cells[i2]), y10: num(cells[i10])} : null;
  }).filter(r => r && r.y2 !== null && r.y10 !== null).sort((a, b) => b.date.localeCompare(a.date));
  return rows.length ? {latest: rows[0], previous: rows[1] || null} : null;
}

// 키움 ka10051 (업종별투자자순매수, 금액=억원): the 종합 row of the market is the whole-market total.
export function investorTotals(rows, market) {
  const code = market === 'KOSDAQ' ? '101' : '001';
  const row = (Array.isArray(rows) ? rows : []).find(r => String(r.inds_cd || '').startsWith(code) && /종합/.test(String(r.inds_nm || '')))
    || (Array.isArray(rows) ? rows : []).find(r => String(r.inds_cd || '').startsWith(code));
  if (!row) return null;
  const eok = v => { const n = num(v); return n === null ? null : n * 1e8; };
  const value = {market, foreign: eok(row.frgnr_netprps), institution: eok(row.orgn_netprps), individual: eok(row.ind_netprps)};
  return [value.foreign, value.institution, value.individual].every(v => v === null) ? null : value;
}
// 키움 ka90009 (외국인기관매매상위, 금액=천만원): each row carries the n-th foreign and the n-th institution net buy.
export function netBuyTop(rows, n = 10) {
  const list = Array.isArray(rows) ? rows : [];
  const side = prefix => list.map(r => ({code: String(r[`${prefix}_stk_cd`] || '').trim(), name: String(r[`${prefix}_stk_nm`] || '').trim(), amount: num(r[`${prefix}_amt`])}))
    .filter(r => r.code && r.amount !== null && r.amount > 0).map(r => ({...r, amount: r.amount * 1e7})).slice(0, n);
  return {foreign: side('for_netprps'), institution: side('orgn_netprps')};
}
// 키움 usa20540 (미국 거래대금 상위, 거래대금=천USD). cur_prc carries the change sign, so the price is its absolute value.
export function usTradeValueTop(rows, n = 10) {
  return (Array.isArray(rows) ? rows : []).map(r => ({rank: num(r.rank), code: String(r.stk_cd || '').trim(), name: String(r.stk_nm || '').trim() || String(r.stk_enm || '').trim(), price: num(r.cur_prc) === null ? null : Math.abs(num(r.cur_prc)), change: num(r.flu_rt), value: num(r.trde_prica) === null ? null : num(r.trde_prica) * 1000}))
    .filter(r => r.code && r.value !== null).sort((a, b) => (a.rank ?? 1e9) - (b.rank ?? 1e9)).slice(0, n);
}

// "1.2조 달러" style amounts for the US table and "+1,234억" for net buys.
export function usdLabel(usd) {
  if (usd === null || !Number.isFinite(usd)) return 'N/A';
  if (usd >= 1e9) return `${(usd / 1e9).toLocaleString('ko-KR', {maximumFractionDigits: 1})}B 달러`;
  return `${(usd / 1e6).toLocaleString('ko-KR', {maximumFractionDigits: 0})}M 달러`;
}
export function eokLabel(won, signed = true) {
  if (won === null || !Number.isFinite(won)) return 'N/A';
  const eok = Math.round(won / 1e8), sign = signed && eok > 0 ? '+' : eok < 0 ? '−' : '';
  return `${sign}${Math.abs(eok).toLocaleString('ko-KR')}억`;
}
