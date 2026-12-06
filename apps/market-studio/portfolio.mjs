// Read-only 나무 PLUG balance lookup. No order, amend or cancel endpoint is called anywhere in Market Studio.
export const maskAccount = value => {
  const digits = String(value ?? '').replace(/\D/g, '');
  return digits.length >= 4 ? '••••' + digits.slice(-4) : '••••';
};
// Labels shown for each account. When two accounts share the last 4 digits the masks cannot tell them apart,
// so every account becomes "계좌 1", "계좌 2" … in list order (no more digits are shown).
export function accountLabels(numbers) {
  const masks = numbers.map(maskAccount);
  return new Set(masks).size === masks.length ? masks : masks.map((_, i) => `계좌 ${i + 1}`);
}
const number = value => {
  if (value === null || value === undefined || String(value).trim() === '') return null;
  const n = Number(String(value).replaceAll(',', ''));
  return Number.isFinite(n) ? n : null;
};
// Upstream messages are shown to the user; long digit runs could be account numbers, so hide them.
const clean = text => String(text || '').replace(/\d{6,}/g, '[가림]').replace(/[<>]/g, '').slice(0, 80);
const failure = (label, r) => new Error(`${label} 조회 실패 (HTTP ${r.status}${r.body?.rsp_cd ? `, 응답코드 ${clean(r.body.rsp_cd)}` : ''}${r.body?.rsp_msg ? `: ${clean(r.body.rsp_msg)}` : ''}).`);

// Follows cts/cts_flag response headers; the summary block (Output_0) is taken from the last page.
async function pages(call, label, path, input) {
  let headers = {}, summary = null, previous = null;
  const rows = [];
  for (let page = 0; page < 20; page++) {
    const r = await call(path, input, headers);
    if (!r.ok) throw failure(label, r);
    summary = r.body.Output_0 ?? summary;
    if (Array.isArray(r.body.Output_1)) rows.push(...r.body.Output_1);
    const cts = r.headers?.cts;
    if (r.headers?.cts_flag !== 'Y' || !cts || cts === previous) return {summary, rows, body: r.body};
    previous = cts;
    headers = {cts, cts_flag: 'Y'};
  }
  throw new Error(`${label} 연속조회가 20페이지를 넘었습니다.`);
}

// 외화증권거래국가코드 → market label and currency, as listed in the /gbstock/inquiry/v1/balance spec.
export const OVERSEAS = [
  {nation: '200', market: 'US', currency: 'USD'}, {nation: '070', market: 'JP', currency: 'JPY'}, {nation: '120', market: 'HK', currency: 'HKD'},
  {nation: '160', market: 'SH', currency: 'CNY'}, {nation: '170', market: 'SZ', currency: 'CNY'},
];
// Overseas markets to query, from the foreign rows of assetStatus (외화주식, 외화예수금, 외화발행어음 …) by cur_cd.
// null means no basis (a foreign row without a currency we know), so every market is queried as before.
export function overseasMarkets(rows) {
  const currencies = new Set();
  for (const row of rows) {
    const currency = String(row.cur_cd || '').trim();
    if (currency && currency !== 'KRW') currencies.add(currency);
    else if (String(row.iem_mlf_nm || '').trim().startsWith('외화')) return null;
  }
  if ([...currencies].some(c => !OVERSEAS.some(m => m.currency === c))) return null;
  return OVERSEAS.filter(m => currencies.has(m.currency));
}
const blank = v => v === null || v === undefined || (typeof v === 'object' ? !Object.keys(v).length : !String(v).trim());
const positive = value => { const n = number(value); return n > 0 ? n : null; };

// market: 'KR' for domestic rows, otherwise one of OVERSEAS.
export function toHolding(row, account, market = 'KR') {
  const overseas = market !== 'KR';
  const qty = number(overseas ? row.cns_bse_bnc_qty : row.itg_bnc_qty);
  const valueKRW = number(overseas ? row.krw_eal_amt : row.eal_amt);
  // Live responses had fc_avg_phs_pr = 0, so the per-unit purchase price (fc_phs_uit_pr) comes first.
  const avgPrice = overseas ? positive(row.fc_phs_uit_pr) ?? positive(row.fc_avg_phs_pr) : number(row.phs_pr);
  return {
    account,
    market: overseas ? market.market : 'KR',
    code: String(row.iem_cd || '').trim(),
    name: String(row.iem_nm || '').trim(),
    qty,
    currency: overseas ? String(row.cur_cd || market.currency).trim() : 'KRW',
    avgPrice,
    price: number(overseas ? row.fc_sec_end_pr : row.now_pr),
    priceKRW: qty > 0 && valueKRW !== null ? valueKRW / qty : null,
    valueKRW,
    profitKRW: number(overseas ? row.krw_eal_pls_amt : row.eal_pls_amt),
    // Without a purchase price (cost 0) the upstream rate is 0, which reads as break-even; show N/A instead.
    profitRate: avgPrice > 0 ? number(overseas ? row.eal_pft_rt : row.pft_rt) : null,
    change: null,
  };
}

// assetStatus lists every product. Stocks, ETFs/ETNs and foreign stocks/ETPs already come from the
// domestic/overseas balance APIs, so they are skipped here: by category name, or by a code we already hold.
const BALANCE_CATEGORIES = new Set(['주식', '외화주식', '외화ETP']);
export function isStockRow(row, heldCodes) {
  const category = String(row.iem_mlf_nm || '').replace(/\s/g, '');
  const codes = [row.iem_cd, row.tck_iem_cd].map(c => String(c || '').trim()).filter(Boolean);
  return BALANCE_CATEGORIES.has(category) || /^(국내|외화)?(ETF|ETN|ETP|ELW)$/.test(category) || codes.some(c => heldCodes.has(c));
}
// Cash rows (예수금, 외화예수금 …) are already counted from the balance dca and the overseas margin API.
export const isCashRow = row => String(row.iem_mlf_nm || '').includes('예수금');
// A product is anything in assetStatus that is neither a stock nor cash.
export const isProductRow = (row, heldCodes) => !isStockRow(row, heldCodes) && !isCashRow(row);
export function toProduct(row, account) {
  return {
    account,
    category: String(row.iem_mlf_nm || '').trim() || '분류 없음',
    name: String(row.iem_nm || '').trim(),
    currency: String(row.cur_cd || '').trim() || 'KRW',
    valueKRW: number(row.eal_amt), // assetStatus reports eal_amt in KRW, foreign products included
    profitKRW: number(row.eal_pls_amt),
    maturity: String(row.xrn_dt || '').trim() || null,
  };
}

// Today's KRW profit from the value now and the percent change since the previous close: value − value / (1 + change/100).
export const dayProfit = (valueKRW, change) => Number.isFinite(valueKRW) && Number.isFinite(change) && change > -100 ? valueKRW * change / (100 + change) : null;

export function summarize(holdings, cash, products = []) {
  for (const h of holdings) h.dayProfitKRW = dayProfit(h.valueKRW, h.change);
  const priced = holdings.filter(h => h.dayProfitKRW !== null);
  const dayProfitKRW = priced.length ? priced.reduce((s, h) => s + h.dayProfitKRW, 0) : null;
  const previousKRW = priced.reduce((s, h) => s + h.valueKRW - h.dayProfitKRW, 0);
  const stocksKRW = holdings.reduce((s, h) => s + (h.valueKRW || 0), 0);
  const cashKRW = cash.reduce((s, c) => s + (c.amountKRW || 0), 0);
  const profitKRW = holdings.reduce((s, h) => s + (h.profitKRW || 0), 0);
  const investedKRW = stocksKRW - profitKRW;
  for (const h of holdings) h.weight = stocksKRW > 0 && h.valueKRW !== null ? h.valueKRW / stocksKRW * 100 : null;
  const productsKRW = products.reduce((s, p) => s + (p.valueKRW || 0), 0);
  // profit and profitRate stay stock-only; product profit is shown per row in its own table.
  // Day profit is stock-only (products have no daily price); holdings without a change are left out and counted.
  return {stocksKRW, productsKRW, cashKRW, totalKRW: stocksKRW + productsKRW + cashKRW, profitKRW, profitRate: investedKRW > 0 ? profitKRW / investedKRW * 100 : null,
    dayProfitKRW, dayProfitRate: dayProfitKRW !== null && previousKRW > 0 ? dayProfitKRW / previousKRW * 100 : null, dayMissing: holdings.length - priced.length};
}

// call(path, input, headers) -> {ok, status, body, headers}; dailyChange(holding) -> percent or null.
export async function loadPortfolio(call, dailyChange) {
  const list = await call('/n2/acctinfo', {});
  if (!list.ok) throw failure('계좌 목록', list);
  // acct_type 01·02 = live accounts; 03 is the mock-trading environment and is invalid on the live host.
  // The same acct_no listed twice would be counted twice, so keep the first one only.
  const accounts = (Array.isArray(list.body.Output_0) ? list.body.Output_0 : []).filter(a => ['01', '02'].includes(String(a.acct_type)) && a.acct_no)
    .filter((a, i, all) => all.findIndex(b => String(b.acct_no) === String(a.acct_no)) === i);
  if (!accounts.length) throw new Error('조회할 수 있는 나무 운영 계좌가 없습니다.');
  const holdings = [], cash = [], products = [], notes = [];
  const labels = accountLabels(accounts.map(a => a.acct_no));
  for (const [index, {acct_no}] of accounts.entries()) {
    const account = labels[index];
    // assetStatus first: it lists every asset, so an empty account needs no other call and the foreign rows say
    // which overseas markets to ask. Without it (failed), every call is made as before.
    let status = null;
    try {
      status = await pages(call, '자산현황', '/krstock/inquiry/v1/assetStatus', {act_no: acct_no, eal_aly_cd: '2', aet_bse: '2', qut_dit_cd: 'UNT', aly_qut_cd: '1'});
    } catch (error) {
      notes.push(`${account} 금융상품을 조회하지 못해 총액에서 빠졌습니다(${error.message}).`);
    }
    if (status && blank(status.summary) && !status.rows.length) continue;
    const markets = status ? overseasMarkets(status.rows) : null;
    const kr = await pages(call, '국내 잔고', '/krstock/inquiry/v1/balance', {act_no: acct_no, bnc_bse_cd: '5', ltg_aot_dit_cd: '9', aet_bse: '2', qut_dit_cd: 'UNT', aly_qut_cd: '1'});
    if (!kr.summary) throw failure('국내 잔고', {status: 200, body: kr.body});
    holdings.push(...kr.rows.map(r => toHolding(r, account)));
    cash.push({account, currency: 'KRW', amount: number(kr.summary.dca), amountKRW: number(kr.summary.dca)});
    for (const market of markets ?? OVERSEAS) {
      const res = await pages(call, '해외 잔고', '/gbstock/inquiry/v1/balance', {act_no: acct_no, qut_iqr_dit_cd: '9', fc_sec_trd_nat_cd: market.nation, cur_cd: market.currency, xns_dit_cd: '0'});
      // Keep only rows of the requested country so a response listing every market cannot be counted five times.
      holdings.push(...res.rows.filter(r => !r.fc_sec_trd_nat_cd || String(r.fc_sec_trd_nat_cd).trim() === market.nation).map(r => toHolding(r, account, market)));
    }
    // Non-stock products (발행어음, 외화발행어음, funds, RP, bonds, ELS …) only appear in assetStatus.
    if (status) {
      const heldCodes = new Set(holdings.filter(h => h.account === account).map(h => h.code));
      products.push(...status.rows.filter(r => isProductRow(r, heldCodes)).map(r => toProduct(r, account)).filter(p => p.valueKRW > 0));
    }
    if (markets && !markets.length) continue; // no foreign row, so no foreign cash to ask margin for
    const margin = await call('/gbstock/inquiry/v1/margin', {act_no: acct_no});
    if (!margin.ok) throw failure('해외 예수금', margin);
    for (const row of Array.isArray(margin.body.Output_0) ? margin.body.Output_0 : []) {
      const currency = String(row.cur_cd || '').trim();
      if (!currency || currency === 'KRW') continue; // KRW cash comes from the domestic balance (dca)
      const amount = number(row.fc_dca), rate = number(row.sby_bse_xcg_rt);
      if (!amount) continue;
      cash.push({account, currency, amount, rate, amountKRW: rate ? amount * rate : null});
      if (!rate) notes.push(`${currency} 예수금은 환율이 없어 합계에서 뺐습니다.`);
    }
  }
  const held = holdings.filter(h => h.qty > 0);
  for (const h of held) {
    try { h.change = await dailyChange(h); } catch { h.change = null; }
  }
  return {accounts: labels, holdings: held, products, cash, totals: summarize(held, cash, products), notes, receivedAt: new Date().toISOString()};
}

// Keeps the last successful result for ttl ms; load(true) (the 다시 조회 button) asks again. Failures are not kept.
export function cacheFor(ttl, load, now = () => Date.now()) {
  let kept = null, pending = null;
  // Callers arriving while a load is running share it (page load asks several panels at once).
  const cached = async (fresh = false) => {
    if (!fresh && kept && now() - kept.at < ttl) return kept.value;
    if (!fresh && pending) return pending;
    const run = pending = (async () => { const value = await load(); kept = {at: now(), value}; return value; })();
    try { return await run; } finally { if (pending === run) pending = null; }
  };
  cached.clear = () => { kept = null; };
  return cached;
}
