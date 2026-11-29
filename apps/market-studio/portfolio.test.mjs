import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadPortfolio, maskAccount } from './portfolio.mjs';
import { mockCall } from './mock.mjs';
import { planToTarget, compound } from './growup.mjs';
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

test('grow-up to a target keeps weights and buys whole shares', () => {
  const plan = planToTarget([{name: 'A', valueKRW: 600, priceKRW: 100}, {name: 'B', valueKRW: 400, priceKRW: 300}], 2000);
  assert.deepEqual(plan.rows.map(r => r.shares), [6, 1]); // A goal 1200 → +600; B goal 800 → +400 → 1 share
  assert.equal(plan.budget, 1000);
  assert.equal(plan.spent, 900);
  assert.equal(plan.left, 100);
  assert.match(planToTarget([{valueKRW: 600, priceKRW: 100}], 500).error, /커야/);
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

test('overseas average price uses fc_phs_uit_pr, falls back to fc_avg_phs_pr, else null', async () => {
  const {toHolding, OVERSEAS} = await import('./portfolio.mjs');
  const us = OVERSEAS[0];
  assert.equal(toHolding({fc_phs_uit_pr: '123.45', fc_avg_phs_pr: '0.000000'}, '', us).avgPrice, 123.45); // live case: avg field is 0
  assert.equal(toHolding({fc_phs_uit_pr: '0', fc_avg_phs_pr: '200'}, '', us).avgPrice, 200);
  assert.equal(toHolding({fc_phs_uit_pr: '', fc_avg_phs_pr: '0'}, '', us).avgPrice, null);
  assert.equal(toHolding({phs_pr: '50000'}, '').avgPrice, 50000); // domestic unchanged
});

test('every overseas market is queried once and a holding is counted once', async () => {
  const calls = [];
  const call = async (path, input, headers) => { calls.push({path, input}); return mockCall(path, input, headers); };
  const p = await loadPortfolio(call, async () => null);
  const asked = calls.filter(c => c.path === '/gbstock/inquiry/v1/balance').map(c => `${c.input.fc_sec_trd_nat_cd}:${c.input.cur_cd}`);
  assert.deepEqual(asked, ['200:USD', '070:JPY', '120:HKD', '160:CNY', '170:CNY']);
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

test('a failed assetStatus keeps the stock portfolio and says products are missing', async () => {
  const call = async (path, input, headers) => path === '/krstock/inquiry/v1/assetStatus' ? {ok: false, status: 500, body: {rsp_cd: 'E9'}, headers: {}} : mockCall(path, input, headers);
  const p = await loadPortfolio(call, async () => null);
  assert.equal(p.totals.productsKRW, 0);
  assert.match(p.notes.join(' '), /금융상품을 조회하지 못해/);
});
