import { test } from 'node:test';
import assert from 'node:assert/strict';
import { unzipSingle, pickAccounts, buildRows, addValuationScores, applyFilters, PRESETS, toCsv, sectorOverview, sortSectors, sectorCandidates, candidateReason, oneOffWarning, parseRoute, sectorHash } from './screener.mjs';
import { sectorRanking } from './market-stats.mjs';

const dart = (fs_div, account_nm, thstrm_amount, frmtrm_amount = '') => ({fs_div, account_nm, thstrm_amount, frmtrm_amount});

test('OpenDART accounts prefer consolidated statements and parse signed amounts', () => {
  const rows = [
    dart('OFS', '매출액', '1'), dart('CFS', '매출액', '1,000', '800'), dart('CFS', '영업이익', '100'),
    dart('CFS', '당기순이익(손실)', '-50'), dart('CFS', '자본총계', '2,000'),
  ];
  assert.deepEqual(pickAccounts(rows), {fs: 'CFS', revenue: 1000, revenuePrev: 800, operatingIncome: 100, netIncome: -50, equity: 2000});
  assert.equal(pickAccounts([dart('OFS', '자본총계', '-')]).equity, null); // a dash is missing, not zero
  assert.equal(pickAccounts([]), null);
});

const list = [
  {code: 'A', name: 'a', market: 'KOSPI', kind: 'STOCK', cap: 100}, // 1e10 won
  {code: 'B', name: 'b', market: 'KOSDAQ', kind: 'STOCK', cap: 100},
  {code: 'C', name: 'c', market: 'KOSPI', kind: 'STOCK', cap: 100},
  {code: 'D', name: 'd', market: 'KOSPI', kind: 'STOCK', cap: 100},
  {code: 'E', name: 'e', market: 'KOSPI', kind: 'ETF', cap: 100},
];
const fundamentals = {
  A: {revenue: 1e10, revenuePrev: 5e9, operatingIncome: 1e9, netIncome: 1e9, equity: 1e10},
  B: {revenue: 1e10, revenuePrev: 1e10, operatingIncome: -1e9, netIncome: -1e9, equity: 5e9}, // loss-making
  C: {revenue: 1e10, revenuePrev: 0, operatingIncome: 2e9, netIncome: 2e9, equity: -1e9}, // capital impairment
  D: {revenue: 1e10, revenuePrev: 8e9, operatingIncome: 1e9, netIncome: 5e8, equity: 2e10},
};
const entries = {A: {change: 1, rsi14: 25, volumeRatio: 4, newHigh100: true}, B: {change: -1, rsi14: 50, volumeRatio: 1}};

test('ratios are computed only from valid inputs; loss or impaired capital gives N/A', () => {
  const rows = buildRows(list, entries, {A: '반도체'}, fundamentals), by = Object.fromEntries(rows.map(r => [r.code, r]));
  assert.equal(rows.length, 4); // ETF excluded
  assert.equal(by.A.per, 10);
  assert.equal(by.A.pbr, 1);
  assert.equal(by.A.roe, 10);
  assert.equal(by.A.opMargin, 10);
  assert.equal(by.A.revenueGrowth, 100);
  assert.equal(by.B.per, null);
  assert.equal(by.B.roe, -20); // a loss still gives a (negative) ROE when equity is positive
  assert.equal(by.C.pbr, null);
  assert.equal(by.C.roe, null);
  assert.equal(by.C.revenueGrowth, null);
  assert.equal(by.D.change, null); // not collected yet
  assert.equal(by.B.sector, '업종 미분류');
});

test('valuation score needs PER, PBR and ROE and three sector peers', () => {
  const rows = [
    {sector: 'x', per: 5, pbr: 0.5, roe: 20}, {sector: 'x', per: 10, pbr: 1, roe: 10}, {sector: 'x', per: 20, pbr: 2, roe: 5},
    {sector: 'x', per: null, pbr: 1, roe: 10}, {sector: 'y', per: 5, pbr: 1, roe: 10}, {sector: 'y', per: 6, pbr: 1, roe: 10},
  ];
  addValuationScores(rows);
  assert.ok(rows[0].score > rows[1].score && rows[1].score > rows[2].score);
  assert.ok(Math.abs(rows[0].score - (100 - 100 / 6 + 100 - 100 / 6 + 100 - 100 / 6) / 3) < 1e-9);
  assert.equal(rows[3].score, null); // PER missing
  assert.equal(rows[4].score, null); // only two peers in sector y
});

test('filters combine, and a null value fails any active range', () => {
  const rows = buildRows(list, entries, {}, fundamentals);
  const codes = f => applyFilters(rows, f).map(r => r.code).sort();
  assert.deepEqual(codes({}), ['A', 'B', 'C', 'D']);
  assert.deepEqual(codes({market: 'KOSPI', ranges: {per: {max: 15}}}), ['A', 'C']); // D: PER 20; C has profit so PER exists despite negative equity
  assert.deepEqual(codes({ranges: {per: {min: undefined, max: undefined}}}), ['A', 'B', 'C', 'D']); // empty range is inactive
  assert.deepEqual(codes({ranges: {roe: {max: 0}}}), ['B']);
  assert.deepEqual(codes(PRESETS['과매도(RSI<30)']), ['A']);
  assert.deepEqual(codes(PRESETS['거래량 급증']), ['A']);
  assert.deepEqual(codes(PRESETS['100일 고점 돌파']), ['A']);
  assert.deepEqual(codes({...PRESETS['저PBR'], market: 'KOSDAQ'}), []); // B: PBR 2
});

test('CSV has a BOM, quotes commas and writes N/A for missing values', () => {
  const csv = toCsv([{code: 'A', name: 'x,y', market: 'KOSPI', sector: 's', cap: 1, per: null}]);
  assert.ok(csv.startsWith('﻿코드,종목'));
  assert.match(csv, /A,"x,y",KOSPI,s,1,N\/A/);
});

test('unzipSingle reads a one-file deflated zip like corpCode.xml', async () => {
  const {deflateRawSync, inflateRawSync} = await import('node:zlib');
  const name = Buffer.from('CORPCODE.xml'), text = Buffer.from('<result><list><corp_code>00126380</corp_code><stock_code>005930</stock_code></list></result>');
  const data = deflateRawSync(text), local = Buffer.alloc(30), central = Buffer.alloc(46), end = Buffer.alloc(22);
  local.writeUInt32LE(0x04034b50, 0); local.writeUInt16LE(8, 8); local.writeUInt32LE(data.length, 18); local.writeUInt16LE(name.length, 26);
  central.writeUInt32LE(0x02014b50, 0); central.writeUInt16LE(8, 10); central.writeUInt32LE(data.length, 20); central.writeUInt16LE(name.length, 28); central.writeUInt32LE(0, 42);
  const centralAt = local.length + name.length + data.length;
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt32LE(centralAt, 16);
  const zip = Buffer.concat([local, name, data, central, name, end]);
  assert.equal(unzipSingle(zip, inflateRawSync).toString(), text.toString());
  assert.throws(() => unzipSingle(Buffer.from('<result><status>010</status></result>'), inflateRawSync), /zip/);
});

// Sector S: four stocks with PER·PBR·ROE, one loss-maker, one without statements, one preferred share. T: one uncollected stock.
const S = '코스피 전기·전자';
const sList = ['P1', 'P2', 'P3', 'P4', 'L0', 'N0', 'Q5', 'T0'].map(code => ({code, name: code === 'Q5' ? '전자우' : code, market: 'KOSPI', kind: 'STOCK', cap: code === 'P2' ? 300 : 100}));
const sFs = {
  P1: {netIncome: 1e9, equity: 1e10}, P2: {netIncome: 6e9, equity: 1.5e10}, P3: {netIncome: 5e8, equity: 2e10}, P4: {netIncome: 1e9, equity: 1e10}, // same as P1 but no quote
  L0: {netIncome: -1e9, equity: 1e10}, T0: {netIncome: 1e9, equity: 1e10},
};
const sEntries = {P1: {change: 2, return20: 5}, P2: {change: -0.5, return20: -2}, P3: {change: 1, return20: 1}, L0: {change: 0, return20: 0}};
const sRows = () => addValuationScores(buildRows(sList, sEntries, Object.fromEntries(sList.map(i => [i.code, i.code === 'T0' ? 'T' : S])), sFs));

test('sector overview: cap-weighted changes as on the market tab, medians over stocks with PER·PBR·ROE', () => {
  const rows = sRows(), [s] = sectorOverview(rows).filter(o => o.sector === S);
  assert.equal(s.total, 7);
  assert.equal(s.collected, 4);
  assert.deepEqual([s.up, s.down], [2, 1]);
  assert.equal(s.change, (2 * 100 - 0.5 * 300 + 1 * 100) / 600);
  assert.equal(s.change, sectorRanking(sList, sEntries, {T0: 'T'}).find(r => r.sector === '업종 미분류').change); // same number as the market tab
  assert.equal(s.return5, null); // no 1주 values collected
  assert.equal(s.valued, 4); // the loss-maker, the stock without statements and the preferred share are not in the sample
  assert.deepEqual([s.per, s.pbr, s.roe], [10, 1, 10]);
  const t = sectorOverview(rows).find(o => o.sector === 'T');
  assert.deepEqual([t.change, t.valued, t.per], [null, 1, 10]);
  assert.deepEqual(sortSectors([t, s], 'change').map(o => o.sector), [S, 'T']); // no quote goes last
  assert.deepEqual(sortSectors([t, s], 'value').map(o => o.sector), [S, 'T']); // same median PER 10: the larger sector first
});

test('sector candidates rank by valuation score, break ties by 1개월, and count the excluded', () => {
  const c = sectorCandidates(sRows(), S);
  assert.deepEqual(c.top.map(r => r.code), ['P2', 'P1', 'P4', 'P3']); // P1 = P4 on score: higher 1개월 first, missing last
  assert.equal(c.ranked, 4);
  assert.deepEqual(c.excluded, {noFs: 2, loss: 1, other: 0});
  assert.equal(sectorCandidates(sRows(), S, 2).top.length, 2);
  assert.equal(sectorCandidates(sRows(), 'T').ranked, 0); // one stock has no peers to compare with
  assert.deepEqual(sectorCandidates(sRows(), 'T').excluded, {noFs: 0, loss: 0, other: 1});
  assert.equal(candidateReason(c.top[0]), '업종 내 PER 하위 20%, ROE 상위 20%');
  assert.equal(candidateReason(c.top[3]), '업종 내 PBR 하위 20%');
});

test('screener hash routes carry the sector and survive encoding', () => {
  assert.deepEqual(parseRoute('#screener'), {tab: 'screener', sector: null});
  assert.deepEqual(parseRoute(sectorHash(S)), {tab: 'screener', sector: S});
  assert.deepEqual(parseRoute('#screener/' + encodeURIComponent('a/b c')), {tab: 'screener', sector: 'a/b c'});
  assert.deepEqual(parseRoute('#screener/%E0%A4%A'), {tab: 'screener', sector: '%E0%A4%A'}); // broken escape stays raw
  assert.deepEqual(parseRoute(''), {tab: '', sector: null});
});

test('very low PER or very high ROE gets a one-off warning without changing the order', () => {
  assert.equal(oneOffWarning({per: 2.9, roe: 10}), true);
  assert.equal(oneOffWarning({per: 3, roe: 30}), false); // the limits themselves are not flagged
  assert.equal(oneOffWarning({per: 8, roe: 30.1}), true);
  assert.equal(oneOffWarning({per: null, roe: null}), false);
  const top = sectorCandidates(sRows(), S).top;
  assert.deepEqual(top.map(r => r.code), ['P2', 'P1', 'P4', 'P3']); // P2 stays first
  assert.deepEqual(top.filter(oneOffWarning).map(r => r.code), ['P2']); // flagged for ROE 40%, not moved
});
