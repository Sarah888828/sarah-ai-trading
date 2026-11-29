import { test } from 'node:test';
import assert from 'node:assert/strict';
import { unzipSingle, pickAccounts, buildRows, addValuationScores, applyFilters, PRESETS, toCsv } from './screener.mjs';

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
