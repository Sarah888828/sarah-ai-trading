// Cross-tab consistency: trade-date basis, market-cap units, and one value shown the same way on every tab.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { tradeBasis, capLabel, monthDay } from './format.mjs';
import { stockMetrics } from './metrics.mjs';
import { topMovers, tradeDates } from './market-stats.mjs';
import { COLUMNS, buildRows, applyFilters, quoteExcluded, naReason, cellText, isPreferred } from './screener.mjs';
import { pct } from './treemap.mjs';

test('the basis is the response trade date, not the receive day', () => {
  const sunday = '2026-11-29T06:51:00Z'; // 15:51 KST Sunday, the market is closed
  assert.equal(tradeBasis('20261127', sunday), '11/27 종가');
  assert.equal(tradeBasis('20261130', '2026-11-30T01:00:00Z'), '11/30 장중'); // 10:00 KST Monday
  assert.equal(tradeBasis('20261130', '2026-11-30T07:00:00Z'), '11/30 종가'); // 16:00 KST, after the close
  assert.equal(tradeBasis('20261127', sunday, 'US'), '11/27 종가');
  assert.equal(tradeBasis('20261130', '2026-11-30T15:00:00Z', 'US'), '11/30 장중'); // 10:00 New York
  assert.equal(tradeBasis(undefined, sunday), '기준일 미상');
  assert.equal(monthDay('20260105'), '1/5');
});

test('on a closed day the trade date is the last bar and that bar is not counted twice', () => {
  const bars = [20261123, 20261124, 20261125, 20261126, 20261127].map((d, i) => ({date: String(d), close: 100 + i * 10, high: 200, volume: 1}));
  const friday = {price: 140, change: 7.69, volume: 1}; // Sunday's quote is Friday's close
  const m = stockMetrics(bars, friday, '20261129');
  assert.equal(m.tradeDate, '20261127');
  assert.equal(m.barDays, 5); // Mon–Thu bars + the quote, not Friday twice
  assert.equal(m.return5, null); // needs 6 closes; with Friday double-counted it would have had them
  assert.equal(stockMetrics(bars, friday, '20261126').tradeDate, '20261126'); // a bar after `today` is ignored
  const {main, other, missing} = tradeDates({A: {tradeDate: '20261127'}, B: {tradeDate: '20261127'}, C: {tradeDate: '20261126'}, D: {}});
  assert.deepEqual([main, other, missing], ['20261127', 1, 1]);
});

test('market cap in 억원 reads in Korean units', () => {
  assert.equal(capLabel(11540553), '1,154조');
  assert.equal(capLabel(5480), '5,480억');
  assert.equal(capLabel(45000), '4.5조');
  assert.equal(capLabel(10000), '1조');
  assert.equal(capLabel(null), 'N/A');
});

const list = [
  {code: '005930', name: '삼성전자', market: 'KOSPI', kind: 'STOCK', cap: 5000000},
  {code: '005935', name: '삼성전자우', market: 'KOSPI', kind: 'STOCK', cap: 400000},
  {code: '458650', name: '성우', market: 'KOSDAQ', kind: 'STOCK', cap: 1000},
  {code: '000660', name: 'SK하이닉스', market: 'KOSPI', kind: 'STOCK', cap: 1000000},
];
const fs = {revenue: 1e12, revenuePrev: 9e11, operatingIncome: 1e11, netIncome: 5e10, equity: 1e12};
const entries = {'005930': {change: 1.2345, return20: -3.5, tradeDate: '20261127'}, '005935': {change: 0.5, tradeDate: '20261127'}};

test('one snapshot entry gives the same 당일 value on the market tab and in the screener', () => {
  const rows = buildRows(list, entries, {}, {'005930': fs});
  const col = COLUMNS.find(c => c.key === 'change');
  for (const mover of topMovers(list, entries).gainers) {
    const row = rows.find(r => r.code === mover.code);
    assert.equal(row.change, mover.change);
    assert.equal(cellText(row, col, pct), pct(mover.change)); // same text, e.g. "+1.23%"
  }
  assert.equal(cellText(rows[0], col, pct), '+1.23%');
});

test('preferred shares keep N/A financials with a reason, never the common share numbers', () => {
  assert.equal(isPreferred(list[1]), true);
  assert.equal(isPreferred(list[2]), false); // 성우 is a common share
  const rows = buildRows(list, entries, {}, {'005930': fs, '005935': fs});
  const pref = rows.find(r => r.code === '005935');
  assert.equal(pref.per, null);
  assert.equal(pref.roe, null);
  assert.match(naReason(pref, 'per'), /^우선주: 재무 미제공/);
  assert.match(naReason(rows.find(r => r.code === '000660'), 'per'), /재무 없음/);
  assert.match(naReason(pref, 'return5'), /시세 미수집/);
});

test('uncollected stocks show without quote conditions and are counted when a quote condition drops them', () => {
  const rows = buildRows(list, entries, {}, {});
  assert.equal(applyFilters(rows, {}).length, 4);
  assert.equal(quoteExcluded(rows, {}), 0);
  assert.equal(quoteExcluded(rows, {ranges: {cap: {min: 2000}}}), 0); // not a quote condition
  const f = {ranges: {change: {min: 0}}};
  assert.deepEqual(applyFilters(rows, f).map(r => r.code), ['005930', '005935']);
  assert.equal(quoteExcluded(rows, f), 2);
  assert.equal(quoteExcluded(rows, {market: 'KOSDAQ', newHigh100: true}), 1);
});
