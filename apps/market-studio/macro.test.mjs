// 원자재·금리·수급·거래대금: parsers of the real response shapes (field names and units checked against live 나무
// responses and the Kiwoom spec), the read-only Kiwoom TR list, and the trade-value ranking from the snapshot.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { futureCandidates, parseFuture, pickFront, parseGold, parseTreasuryCsv, investorTotals, netBuyTop, usTradeValueTop, eokLabel, usdLabel } from './macro.mjs';
import { tradeValueTop } from './market-stats.mjs';
import { createKiwoomClient, KIWOOM_READ_TRS } from './kiwoom.mjs';
import { mockKiwoom, mockTreasuryCsv } from './mock.mjs';

test('WTI candidates are the next two contract months, rolling over the year', () => {
  assert.deepEqual(futureCandidates('CL', '20261206'), ['CLF27', 'CLG27']);
  assert.deepEqual(futureCandidates('CL', '20260315'), ['CLJ26', 'CLK26']);
  assert.deepEqual(futureCandidates('CL', '20261105'), ['CLZ26', 'CLF27']);
});

// Shape of a live /gbfuture/quote/v1/current Output_0 (2026-12-06), values changed.
const cl = {exnm: 'FCME', iem_cd: 'CLF27', iem_nm: 'Nymex WTI Crude -2701', last: 80, pcls: 82, tvol: 192161, sday: '20261204', tdtm: '065958', cur: 'USD'};
test('a futures quote keeps its own trade date, KST time and contract month; the most traded month wins', () => {
  const q = parseFuture(cl);
  assert.equal(q.contract, '2027년 1월물');
  assert.equal(q.tradeDate, '20261204');
  assert.equal(q.time, '06:59');
  assert.ok(Math.abs(q.change - (80 / 82 - 1) * 100) < 1e-9);
  const next = parseFuture({...cl, iem_cd: 'CLG27', iem_nm: 'Nymex WTI Crude -2702', tvol: 5000});
  assert.equal(pickFront([next, q, null]).code, 'CLF27');
  assert.equal(parseFuture({...cl, last: ''}), null);
  assert.equal(pickFront([null]), null);
});

test('gold change comes from the two prices because prdy_ctrt has no sign', () => {
  // Live shape: price fell 620원 but prdy_ctrt is +0.4 with sign 5.
  const g = parseGold({iem_cd: 'M04020000', iem_nm: '금 99.99_1kg', stck_prpr: 155090, stck_prdy_clpr: 155710, prdy_ctrt: 0.4, prdy_vrss_sign: '5', bsop_hour: '153000'});
  assert.ok(g.change < 0);
  assert.equal(g.time, '15:30');
  assert.equal(parseGold({stck_prpr: 0, stck_prdy_clpr: 1}), null);
});

test('the Treasury CSV gives the newest and previous 2Y/10Y by date, whatever the column order', () => {
  const csv = 'Date,"1 Mo","1.5 Month","2 Mo","3 Mo","4 Mo","6 Mo","1 Yr","2 Yr","3 Yr","5 Yr","7 Yr","10 Yr","20 Yr","30 Yr"\n12/02/2026,4.29,4.31,4.30,4.33,4.45,4.52,4.72,4.86,4.88,4.91,4.98,5.07,5.46,5.42\n12/03/2026,4.29,4.30,4.35,4.34,4.45,4.52,4.71,4.87,4.89,4.92,4.99,5.08,5.47,5.42\n';
  const r = parseTreasuryCsv(csv);
  assert.deepEqual(r.latest, {date: '20261203', y2: 4.87, y10: 5.08});
  assert.equal(r.previous.date, '20261202');
  assert.equal(parseTreasuryCsv('<html>maintenance</html>'), null);
  assert.equal(parseTreasuryCsv(mockTreasuryCsv(2026)).latest.y10, 4.32);
});

test('Kiwoom investor totals take the market 종합 row in 억원; net-buy tops are in 천만원', () => {
  const rows = [{inds_cd: '002_AL', inds_nm: '대형주', frgnr_netprps: '-1', orgn_netprps: '+1', ind_netprps: '0'}, {inds_cd: '001_AL', inds_nm: '종합(KOSPI)', frgnr_netprps: '-622', orgn_netprps: '+601', ind_netprps: '-0'}];
  const t = investorTotals(rows, 'KOSPI');
  assert.equal(t.foreign, -622e8);
  assert.equal(t.institution, 601e8);
  assert.equal(investorTotals(rows, 'KOSDAQ'), null);
  // Live ka10051 (2026-12-06): inds_cd is plain '101' with name 종합(KOSDAQ).
  assert.equal(investorTotals([{inds_cd: '101', inds_nm: '종합(KOSDAQ)', frgnr_netprps: '+1234', orgn_netprps: '-56', ind_netprps: '-789'}], 'KOSDAQ').foreign, 1234e8);
  assert.equal(eokLabel(t.foreign), '−622억');
  assert.equal(eokLabel(t.institution), '+601억');
  const top = netBuyTop([{for_netprps_stk_cd: '005930', for_netprps_stk_nm: '삼성전자', for_netprps_amt: '+12345', orgn_netprps_stk_cd: '000660', orgn_netprps_stk_nm: 'SK하이닉스', orgn_netprps_amt: '-5'}]);
  assert.deepEqual(top.foreign, [{code: '005930', name: '삼성전자', amount: 12345e7}]);
  assert.deepEqual(top.institution, []); // a negative "net buy" row is not a net buy
  assert.equal(netBuyTop(mockKiwoom('ka90009').frgnr_orgn_trde_upper).foreign.length, 10);
});

test('US trade-value top keeps rank order, strips the sign from the price and converts 천USD', () => {
  const r = usTradeValueTop([{rank: '2', stk_cd: 'B', stk_nm: 'b', cur_prc: '-0.0414', flu_rt: '-0.72', trde_prica: '4255'}, {rank: '1', stk_cd: 'A', stk_nm: '', stk_enm: 'A CORP', cur_prc: '+10', flu_rt: '1.5', trde_prica: '3052'}]);
  assert.deepEqual(r.map(x => x.code), ['A', 'B']);
  assert.equal(r[0].name, 'A CORP');
  assert.equal(r[1].price, 0.0414);
  assert.equal(r[0].value, 3052000);
  assert.equal(usdLabel(3052000), '3M 달러');
  assert.equal(usdLabel(2.5e9), '2.5B 달러');
});

test('the Kiwoom client only calls read TRs, on its own queue', async () => {
  assert.deepEqual(Object.keys(KIWOOM_READ_TRS).sort(), ['ka10051', 'ka10081', 'ka20001', 'ka20006', 'ka90009', 'usa20540']); // ka10081·ka20006: daily charts for the research views
  for (const path of Object.values(KIWOOM_READ_TRS)) assert.doesNotMatch(path, /ordr|acnt|crdordr/);
  const calls = [];
  const fetchImpl = async (url, opts) => { calls.push({url, opts}); return {ok: true, json: async () => url.endsWith('/oauth2/token') ? {return_code: 0, token: 'dummy', expires_dt: '20261229120000'} : {return_code: 0, result_list: []}}; };
  let paced = 0;
  const client = createKiwoomClient({key: 'dummy', secret: 'dummy', fetchImpl, now: () => Date.parse('2026-12-06T00:00:00Z'), pace: fn => { paced++; return fn(); }});
  await assert.rejects(client.tr('kt10000', {}), /허용되지 않은/); // an order TR id never reaches fetch
  assert.equal(calls.length, 0);
  await client.tr('usa20540', {stex_tp: '1'});
  assert.equal(calls[1].url, 'https://api.kiwoom.com/api/us/rkinfo');
  assert.equal(calls[1].opts.headers['api-id'], 'usa20540');
  assert.equal(paced, 2); // token + TR both went through the Kiwoom pacer
});

test('KR trade-value top ranks stocks of one market and flags price×volume estimates from older entries', () => {
  const list = [
    {code: 'A', name: 'a', market: 'KOSPI', kind: 'STOCK'}, {code: 'B', name: 'b', market: 'KOSPI', kind: 'STOCK'},
    {code: 'E', name: 'etf', market: 'KOSPI', kind: 'ETF'}, {code: 'Q', name: 'q', market: 'KOSDAQ', kind: 'STOCK'}, {code: 'N', name: 'n', market: 'KOSPI', kind: 'STOCK'},
  ];
  const entries = {A: {change: 1, price: 100, volume: 10, tradeValue: 5e9}, B: {change: -1, price: 1000, volume: 1e7}, E: {change: 0, price: 1, volume: 1, tradeValue: 9e12}, Q: {change: 2, price: 1, volume: 1, tradeValue: 1e9}, N: {}};
  const top = tradeValueTop(list, entries, 'KOSPI');
  assert.deepEqual(top.map(r => [r.code, r.value, r.estimated]), [['B', 1e10, true], ['A', 5e9, false]]);
  assert.deepEqual(tradeValueTop(list, entries, 'KOSDAQ').map(r => r.code), ['Q']);
});
