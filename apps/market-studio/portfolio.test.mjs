import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadPortfolio, maskAccount, accountLabels, toHolding, OVERSEAS, dayProfit, summarize } from './portfolio.mjs';
import { parseKRW, shortKRW, marketBasis } from './format.mjs';
import { mockCall } from './mock.mjs';
import { planToTarget, compound, chartMaxLabel } from './growup.mjs';
import { squarify } from './treemap.mjs';

test('account numbers keep only the last 4 digits', () => {
  assert.equal(maskAccount('99999990001'), '••••0001');
  assert.equal(maskAccount('123'), '••••');
  assert.equal(maskAccount(undefined), '••••');
});

test('balance responses become one KRW portfolio without leaking the account number', async () => {
  const calls = [];
  const call = async (path, input, headers) => { calls.push({path, input, headers}); return mockCall(path, input, headers); };
  const p = await loadPortfolio(call, async h => h.code === '005930' ? 1.5 : null);
  // Only the live account (acct_type 01) is queried; the mock-trading 03 account is skipped.
  assert.deepEqual(p.accounts, ['••••0001']);
  assert.ok(calls.filter(c => c.input.act_no).every(c => c.input.act_no === '99999990001'));
  // Domestic balance follows the cts continuation header to the second page.
  const kr = calls.filter(c => c.path === '/krstock/inquiry/v1/balance');
  assert.equal(kr.length, 2);
  assert.deepEqual(kr[1].headers, {cts: 'MOCKPAGE2', cts_flag: 'Y'});
  assert.equal(p.holdings.length, 7);
  assert.equal(p.totals.stocksKRW, 1800000 + 308000 + 266000 + 576000);
  // KRW cash comes from the domestic dca; the margin KRW row is not counted twice. USD 100 × 1400 + HKD 50 × 180.
  assert.equal(p.totals.cashKRW, 500000 + 140000 + 9000);
  assert.equal(p.totals.productsKRW, 10000000 + 14000000);
  assert.equal(p.totals.totalKRW, p.totals.stocksKRW + p.totals.productsKRW + p.totals.cashKRW);
  assert.equal(p.totals.profitKRW, 100000 - 30000 + 30000 + 0 + 28000 - 14000 + 36000);
  const aapl = p.holdings.find(h => h.code === 'AAPL');
  assert.equal(aapl.priceKRW, 154000);
  assert.equal(aapl.currency, 'USD');
  assert.equal(p.holdings.find(h => h.code === '005930').change, 1.5);
  assert.equal(p.holdings.find(h => h.code === '000660').change, null);
  assert.ok(Math.abs(p.holdings.reduce((s, h) => s + h.weight, 0) - 100) < 1e-9);
  assert.ok(!JSON.stringify(p).includes('99999990001'));
});

test('upstream errors are reported without digits that could be an account number', async () => {
  const call = async (path, input, headers) => path === '/krstock/inquiry/v1/balance' ? {ok: false, status: 500, body: {rsp_cd: 'E1', rsp_msg: '계좌 99999990001 오류'}, headers: {}} : mockCall(path, input, headers);
  await assert.rejects(loadPortfolio(call, async () => null), e => e.message.includes('국내 잔고') && !e.message.includes('99999990001'));
  const none = async () => ({ok: true, status: 200, body: {Output_0: [{acct_no: '99999990003', acct_type: '03'}]}, headers: {}});
  await assert.rejects(loadPortfolio(none, async () => null), /운영 계좌가 없습니다/);
});

test('grow-up splits the target total assets by today’s stock + product weights; cash funds the buys', () => {
  const holdings = [{name: 'A', valueKRW: 600, priceKRW: 100}, {name: 'B', valueKRW: 200, priceKRW: 300}];
  const products = [{name: 'P', category: '발행어음', valueKRW: 200}];
  const plan = planToTarget(holdings, products, [{amountKRW: 500}], 3000);
  assert.equal(plan.current, 1500); // 600 + 200 + 200 + cash 500
  // invested 1000 → 3000 (cash is not a weight): A 1800 → +12 shares; B 600 → +400 → 1 share; P 600 → +400 exact
  assert.deepEqual(plan.rows.map(r => [r.name, r.shares, r.cost]), [['A', 12, 1200], ['B', 1, 300], ['P', null, 400]]);
  assert.equal(plan.need, 1900);
  assert.equal(plan.cash, 500);
  assert.equal(plan.deposit, 1400);
  assert.match(planToTarget(holdings, products, [{amountKRW: 500}], 1500).error, /커야/); // target ≤ current total
  assert.match(planToTarget([], [], [{amountKRW: 500}], 9000).error, /없습니다/);
  // A stock without a price keeps its value; the rest grows to fill the target.
  const fixed = planToTarget([...holdings, {name: 'C', valueKRW: 1000, priceKRW: null}], [], [], 2600);
  assert.deepEqual(fixed.rows.map(r => r.shares), [6, 0]); // (2600 − 1000) / 800 = 2× → A +600 = 6 shares, B +200 < 300
});

test('parseKRW reads Korean units and commas', () => {
  assert.equal(parseKRW('5억'), 500000000);
  assert.equal(parseKRW('4억 5천만'), 450000000);
  assert.equal(parseKRW('500,000,000'), 500000000);
  assert.equal(parseKRW('3000만'), 30000000);
  assert.equal(parseKRW('1.5억'), 150000000);
  assert.equal(parseKRW('50만원'), 500000);
  assert.equal(parseKRW('1억 2,300만 4,000원'), 123004000);
  assert.equal(parseKRW('0'), 0);
  for (const bad of ['', '억', '5억abc', '-5억', '5억억', '1e8']) assert.equal(parseKRW(bad), null, bad);
});

test('shortKRW writes 억/만 with an exact tail only for small amounts', () => {
  assert.equal(shortKRW(428840000), '4억 2,884만 원');
  assert.equal(shortKRW(500000000), '5억 원');
  assert.equal(shortKRW(72834120), '7,283만 원');
  assert.equal(shortKRW(-123400, true), '−12만 원');
  assert.equal(shortKRW(-98760, true), '−98,760원');
  assert.equal(shortKRW(99995000), '1억 원');
  assert.equal(shortKRW(5000, true), '+5,000원');
  assert.equal(shortKRW(null), 'N/A');
});

test('day profit comes from value and percent change; null change stays out of the total', () => {
  assert.equal(dayProfit(110, 10), 10);
  assert.equal(dayProfit(90, -10), -10);
  assert.equal(dayProfit(100, null), null);
  // overseas: valueKRW is already in won, so the same formula gives the won change
  const holdings = [{valueKRW: 110, change: 10, profitKRW: 0}, {valueKRW: 90, change: -10, profitKRW: 0}, {valueKRW: 308000, change: 2.5, profitKRW: 0}, {valueKRW: 500, change: null, profitKRW: 0}];
  const t = summarize(holdings, [], [{valueKRW: 1000}]);
  assert.equal(Math.round(t.dayProfitKRW), Math.round(308000 * 2.5 / 102.5));
  assert.equal(t.dayMissing, 1);
  assert.ok(Math.abs(t.dayProfitRate - t.dayProfitKRW / (308000 / 1.025 + 200) * 100) < 1e-9);
  assert.equal(summarize([{valueKRW: 1, change: null}], [], []).dayProfitKRW, null);
});

test('quote basis names the last close per market, or the time while a session is open', () => {
  // Sun 2026-11-29 10:00 KST: both markets closed → Fri 11/27 closes
  assert.equal(marketBasis('2026-11-29T01:00:00Z', ['KR', 'US']), '국내·미국 11/27 종가 기준(마지막 거래일)');
  // Mon 2026-11-30 10:00 KST: KR open, US (Sun 20:00 ET) on Fri's close
  assert.equal(marketBasis('2026-11-30T01:00:00Z', ['KR', 'US']), '국내 장중 10:00, 미국 11/27 종가 기준(마지막 거래일)');
  // Mon 16:00 KST after the KR close; US holdings absent
  assert.equal(marketBasis('2026-11-30T07:00:00Z', ['KR']), '국내 11/30 종가 기준');
  assert.equal(marketBasis('2026-11-30T07:00:00Z', ['HK']), '');
});

test('compound growth matches the closed form', () => {
  const rows = compound({start: 1000000, annualRate: 12, monthly: 0, years: 2});
  assert.equal(rows.length, 3);
  assert.ok(Math.abs(rows[2].value - 1000000 * 1.12 ** 2) < 1e-6);
  const saving = compound({start: 0, annualRate: 0, monthly: 100, years: 1});
  assert.equal(saving[1].value, 1200);
  assert.equal(saving[1].paid, 1200);
});

test('treemap tiles fill the area in proportion to value', () => {
  const tiles = squarify([{value: 6}, {value: 3}, {value: 1}, {value: 0}], 0, 0, 200, 100);
  assert.equal(tiles.length, 3);
  assert.ok(Math.abs(tiles.reduce((s, t) => s + t.w * t.h, 0) - 20000) < 1e-6);
  for (const t of tiles) assert.ok(Math.abs(t.w * t.h - t.item.value * 2000) < 1e-6);
  assert.deepEqual(squarify([], 0, 0, 10, 10), []);
});

// 2026-12-06: with ~4,300 stocks most tiles are a few px wide. A 1px border + 5px/6px padding (border-box)
// gave every tile a 14×12px minimum, so tiny tiles grew past their slots and spilled off the box.
test('heatmap tiles keep their computed size, even thousands of tiny ones', async () => {
  const {readFile} = await import('node:fs/promises');
  const html = await readFile(new URL('./index.html', import.meta.url), 'utf8');
  const rule = html.match(/\.tm-tile\{([^}]*)\}/)[1];
  assert.match(rule, /(^|;)border:0(;|$)/);
  assert.match(rule, /(^|;)padding:0(;|$)/);
  assert.match(html, /\.tm-tile:not\(:empty\)\{padding:/); // only labelled tiles get padding
  const items = Array.from({length: 4300}, (_, i) => ({value: i < 3 ? 5000 : 1 + (i % 7)}));
  const tiles = squarify(items, 0, 0, 323, 520); // phone width
  assert.equal(tiles.length, 4300);
  for (const t of tiles) assert.ok(t.x >= -1e-6 && t.y >= -1e-6 && t.x + t.w <= 323 + 1e-6 && t.y + t.h <= 520 + 1e-6);
  assert.ok(tiles.some(t => t.w < 14 || t.h < 12)); // the case the old CSS inflated
});

test('overseas average price uses fc_phs_uit_pr, falls back to fc_avg_phs_pr, else null', async () => {
  const {toHolding, OVERSEAS} = await import('./portfolio.mjs');
  const us = OVERSEAS[0];
  assert.equal(toHolding({fc_phs_uit_pr: '123.45', fc_avg_phs_pr: '0.000000'}, '', us).avgPrice, 123.45); // live case: avg field is 0
  assert.equal(toHolding({fc_phs_uit_pr: '0', fc_avg_phs_pr: '200'}, '', us).avgPrice, 200);
  assert.equal(toHolding({fc_phs_uit_pr: '', fc_avg_phs_pr: '0'}, '', us).avgPrice, null);
  assert.equal(toHolding({phs_pr: '50000'}, '').avgPrice, 50000); // domestic unchanged
});

test('only the overseas markets in assetStatus are queried, once each, and a holding is counted once', async () => {
  const calls = [];
  const call = async (path, input, headers) => { calls.push({path, input}); return mockCall(path, input, headers); };
  const p = await loadPortfolio(call, async () => null);
  const asked = calls.filter(c => c.path === '/gbstock/inquiry/v1/balance').map(c => `${c.input.fc_sec_trd_nat_cd}:${c.input.cur_cd}`);
  assert.deepEqual(asked, ['200:USD', '120:HKD']); // the mock assetStatus has USD and HKD rows only
  // The mock answers every country with all rows; each code must still appear once, under its own market.
  const overseas = p.holdings.filter(h => h.market !== 'KR').map(h => `${h.market}:${h.code}:${h.currency}`).sort();
  assert.deepEqual(overseas, ['HK:00700:HKD', 'US:AAPL:USD', 'US:MSFT:USD']);
  assert.equal(p.holdings.find(h => h.code === '00700').avgPrice, 300);
  assert.equal(p.holdings.find(h => h.code === 'AAPL').avgPrice, 100);
  assert.equal(p.holdings.find(h => h.code === 'MSFT').avgPrice, 200);
});

test('rate-limited requests (429 / IGW42902) are retried after 1, 2, 4 seconds and then succeed', async () => {
  const {retryRateLimited} = await import('./ratelimit.mjs');
  const waits = [], replies = [new Response('{"rsp_cd":"IGW42902"}', {status: 429}), new Response('{"rsp_cd":"IGW42902","rsp_msg":"호출 거래건수 초과"}', {status: 500}), new Response('{"Output_0":{}}', {status: 200})];
  let sent = 0;
  const res = await retryRateLimited(async () => replies[sent++], async ms => { waits.push(ms); });
  assert.equal(res.status, 200);
  assert.deepEqual(waits, [1000, 2000]);
  // Other errors are returned at once; after three retries the last 429 is returned to the caller.
  sent = 0; waits.length = 0;
  assert.equal((await retryRateLimited(async () => { sent++; return new Response('{}', {status: 500}); }, async ms => { waits.push(ms); })).status, 500);
  assert.equal(sent, 1);
  sent = 0;
  assert.equal((await retryRateLimited(async () => { sent++; return new Response('', {status: 429}); }, async ms => { waits.push(ms); })).status, 429);
  assert.deepEqual([sent, waits], [4, [1000, 2000, 4000]]);
});

test('a request a person made goes next even when collection requests are queued, still 350ms apart', async () => {
  const {createPacer} = await import('./ratelimit.mjs');
  let clock = 0;
  const sent = [], gaps = [], paced = createPacer(350, async ms => { gaps.push(ms); clock += ms; }, () => clock);
  const send = name => async () => { sent.push([name, clock]); };
  const done = ['snap1', 'snap2', 'snap3'].map(n => paced(send(n), true));
  done.push(paced(send('portfolio')));
  await Promise.all(done);
  assert.deepEqual(sent, [['snap1', 0], ['portfolio', 350], ['snap2', 700], ['snap3', 1050]]);
  assert.deepEqual(gaps, [350, 350, 350]);
  // A failing request does not stop the queue.
  await assert.rejects(paced(async () => { throw new Error('x'); }));
  assert.equal(await paced(async () => 'ok'), 'ok');
});

test('assetStatus adds non-stock products to the total without counting stocks twice', async () => {
  const p = await loadPortfolio(mockCall, async () => null);
  assert.deepEqual(p.products.map(x => [x.category, x.currency, x.valueKRW, x.profitKRW]), [['발행어음', 'KRW', 10000000, 50000], ['외화발행어음', 'USD', 14000000, 70000]]);
  assert.equal(p.totals.totalKRW, 2950000 + 24000000 + 649000);
  assert.equal(p.totals.profitKRW, 150000); // stock-only, product profit is not mixed in
  assert.equal(p.holdings.length, 7); // stock rows of assetStatus did not become extra holdings
});

test('the stock/product rule skips balance-API categories and held codes only', async () => {
  const {isStockRow} = await import('./portfolio.mjs');
  const held = new Set(['069500', 'AAPL']);
  for (const category of ['주식', '외화주식', '외화ETP', 'ETF', '국내ETN', '외화 주식']) assert.equal(isStockRow({iem_mlf_nm: category}, new Set()), true, category);
  for (const category of ['발행어음', '외화발행어음', '수익증권', 'RP', '채권', 'ELS']) assert.equal(isStockRow({iem_mlf_nm: category, iem_cd: 'X1'}, held), false, category);
  assert.equal(isStockRow({iem_mlf_nm: '수익증권', iem_cd: '069500'}, held), true); // unknown category but already held
  assert.equal(isStockRow({iem_mlf_nm: '기타', iem_cd: 'US0378331005', tck_iem_cd: 'AAPL'}, held), true);
});

test('cash rows in assetStatus (예수금, 외화예수금) are not products, so cash is counted once', async () => {
  const {isProductRow, isCashRow} = await import('./portfolio.mjs');
  for (const category of ['외화예수금', '예수금', '원화예수금', 'CMA예수금']) assert.equal(isCashRow({iem_mlf_nm: category}), true, category);
  assert.equal(isProductRow({iem_mlf_nm: '외화예수금', cur_cd: 'HKD'}, new Set()), false);
  assert.equal(isProductRow({iem_mlf_nm: '외화발행어음', iem_cd: 'N1'}, new Set()), true);
  // The mock assetStatus also lists KRW 500,000 / USD 140,000 / HKD 9,000 cash rows; the total must not grow by them.
  const p = await loadPortfolio(mockCall, async () => null);
  assert.equal(p.products.length, 2);
  assert.equal(p.totals.cashKRW, 649000);
  assert.equal(p.totals.totalKRW, 2950000 + 24000000 + 649000);
});

test('a failed assetStatus keeps the stock portfolio, says products are missing, and asks every market', async () => {
  const calls = [];
  const call = async (path, input, headers) => { calls.push(path); return path === '/krstock/inquiry/v1/assetStatus' ? {ok: false, status: 500, body: {rsp_cd: 'E9'}, headers: {}} : mockCall(path, input, headers); };
  const p = await loadPortfolio(call, async () => null);
  assert.equal(calls.filter(c => c === '/gbstock/inquiry/v1/balance').length, 5);
  assert.equal(calls.filter(c => c === '/gbstock/inquiry/v1/margin').length, 1);
  assert.equal(p.totals.productsKRW, 0);
  assert.match(p.notes.join(' '), /금융상품을 조회하지 못해/);
});

test('accounts whose last 4 digits collide get numbered labels, never more digits', () => {
  assert.deepEqual(accountLabels(['11110671', '22220671', '33338212']), ['계좌 1', '계좌 2', '계좌 3']);
  assert.deepEqual(accountLabels(['11110671', '33338212']), ['••••0671', '••••8212']);
});

test('a holding without a purchase price has no profit rate (not 0.00%)', () => {
  const us = OVERSEAS[0];
  const vtrs = toHolding({iem_cd: 'VTRS', cns_bse_bnc_qty: '5', fc_phs_uit_pr: '0', fc_avg_phs_pr: '0', krw_eal_amt: '70000', krw_eal_pls_amt: '70000', eal_pft_rt: '0'}, 'a', us);
  assert.equal(vtrs.avgPrice, null);
  assert.equal(vtrs.profitRate, null);
  assert.equal(toHolding({iem_cd: '005930', itg_bnc_qty: '1', phs_pr: '0', eal_amt: '60000', pft_rt: '0'}, 'a').profitRate, null);
  assert.equal(toHolding({iem_cd: '005930', itg_bnc_qty: '1', phs_pr: '50000', eal_amt: '60000', pft_rt: '20'}, 'a').profitRate, 20);
});

test('the compound chart label uses Korean units', () => {
  assert.equal(chartMaxLabel(929120000), '최대 9억 2,912만 원');
});

test('an account with an empty assetStatus gets no other call', async () => {
  const calls = [];
  const call = async (path, input, headers) => {
    calls.push(`${path}:${input.act_no || ''}`);
    if (path === '/n2/acctinfo') return {ok: true, status: 200, body: {Output_0: [{acct_no: '99999990001', acct_type: '01'}, {acct_no: '99999990002', acct_type: '01'}]}, headers: {}};
    if (input.act_no === '99999990002') return {ok: true, status: 200, body: path.endsWith('assetStatus') ? {Output_0: {}, Output_1: []} : {}, headers: {}};
    return mockCall(path, input, headers);
  };
  const p = await loadPortfolio(call, async () => null);
  assert.deepEqual(calls.filter(c => c.endsWith(':99999990002')), ['/krstock/inquiry/v1/assetStatus:99999990002']);
  assert.deepEqual(p.accounts, ['••••0001', '••••0002']);
  assert.equal(p.totals.totalKRW, 2950000 + 24000000 + 649000); // the same as the one-account mock
});

test('overseas markets come from foreign assetStatus rows; no basis means every market', async () => {
  const {overseasMarkets} = await import('./portfolio.mjs');
  const nations = rows => overseasMarkets(rows)?.map(m => m.nation) ?? 'all';
  assert.deepEqual(nations([{iem_mlf_nm: '주식', cur_cd: ''}, {iem_mlf_nm: '예수금', cur_cd: 'KRW'}]), []);
  assert.deepEqual(nations([{iem_mlf_nm: '외화예수금', cur_cd: 'USD'}]), ['200']);
  assert.deepEqual(nations([{iem_mlf_nm: '외화주식', cur_cd: 'CNY'}]), ['160', '170']);
  assert.equal(nations([{iem_mlf_nm: '외화주식', cur_cd: 'EUR'}]), 'all'); // a currency we cannot map
  assert.equal(nations([{iem_mlf_nm: '외화주식', cur_cd: ''}]), 'all'); // foreign without a currency
  // Domestic only: no overseas balance and no margin call.
  const calls = [];
  const call = async (path, input, headers) => { calls.push(path); return path.endsWith('assetStatus') ? {ok: true, status: 200, body: {Output_0: {dca: '1'}, Output_1: [{iem_mlf_nm: '예수금', cur_cd: 'KRW', eal_amt: '1'}]}, headers: {}} : mockCall(path, input, headers); };
  await loadPortfolio(call, async () => null);
  assert.ok(!calls.some(c => c.startsWith('/gbstock/inquiry')));
});

test('the portfolio result is kept 30 seconds, and 다시 조회 (fresh) asks again', async () => {
  const {cacheFor} = await import('./portfolio.mjs');
  let clock = 0, loads = 0, fail = false;
  const cached = cacheFor(30000, async () => { if (fail) throw new Error('x'); return ++loads; }, () => clock);
  assert.equal(await cached(), 1);
  clock = 29999; assert.equal(await cached(), 1);
  assert.equal(await cached(true), 2);
  clock = 60000; assert.equal(await cached(), 3);
  fail = true; await assert.rejects(cached(true)); fail = false;
  assert.equal(await cached(), 3); // a failure does not replace the kept result
  cached.clear(); assert.equal(await cached(), 4);
});
