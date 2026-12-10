// 수출 모멘텀 전략과 리서치 포트폴리오: signal, ranking and the 35% cut, the 20% cap, tranche averaging, backtest.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { groupSignal, stockSignal, topShare, capWeights, makeTranche, averageTranches, trancheWeights, backtest, formationDates, curveMetrics, addMonths, monthlyReturns } from './export-alpha.mjs';
import { checkPortfolio, stockWeights, performance } from './research-portfolio.mjs';
import { productRows, groupsIn } from './update-export-mapping.mjs';
import { readFile } from 'node:fs/promises';

const close = (a, b) => assert.ok(Math.abs(a - b) < 1e-9, `${a} ≠ ${b}`);
const months = (from, n) => Array.from({length: n}, (_, i) => addMonths(from, i));

test('group signal: 3-month cumulative exports over the same months a year earlier, data up to last month', () => {
  const ex = {months: months('202501', 22), hs: {A: {}, B: {}}};
  for (const m of ex.months) { ex.hs.A[m] = m >= '202601' ? 150 : 100; ex.hs.B[m] = 50; }
  // formation in 2026-04 uses Jan–Mar 2026 vs Jan–Mar 2025: (150+50)×3 / (100+50)×3 − 1
  close(groupSignal(ex, {hs: ['A', 'B']}, '202604'), 200 / 150 - 1);
  // a code with no value in a covered month counts as 0 (the source drops zero rows)
  delete ex.hs.B['202603'];
  close(groupSignal(ex, {hs: ['A', 'B']}, '202604'), (200 + 200 + 150) / 450 - 1);
  // a month the source did not cover gives null ("-"), not 0
  assert.equal(groupSignal(ex, {hs: ['A']}, '202612'), null);
  assert.equal(groupSignal(ex, {hs: []}, '202604'), null);
  // 24-month window for lumpy groups
  const long = {months: months('202301', 48), hs: {S: Object.fromEntries(months('202301', 48).map(m => [m, m >= '202501' ? 3 : 1]))}};
  close(groupSignal(long, {hs: ['S'], window: 24}, '202701'), 72 / 48 - 1); // 2025–26 vs 2024–25
  // one extra month of delay
  close(groupSignal(ex, {hs: ['A']}, '202605', 1), 0.5);
});

test('no signal while the compared months straddle an HS revision of that group', () => {
  const ms = months('202001', 48), ex = {months: ms, hs: {A: Object.fromEntries(ms.map(m => [m, 100]))}};
  const g = {hs: ['A'], revisedAt: ['202201']};
  close(groupSignal(ex, g, '202201'), 0); // Oct–Dec 2021 vs 2020: both before
  assert.equal(groupSignal(ex, g, '202202'), null); // Nov 2021–Jan 2022 vs a year earlier: straddles
  assert.equal(groupSignal(ex, g, '202303'), null); // Dec 2022–Feb 2023 vs Dec 2021–Feb 2022: still straddles
  close(groupSignal(ex, g, '202304'), 0); // Jan–Mar 2023 vs Jan–Mar 2022: both after
  close(groupSignal(ex, {hs: ['A']}, '202202'), 0); // groups without a revision are not affected
});

test('stock signal is the mean of its groups; groups without data are skipped, none at all is null', () => {
  close(stockSignal(['a', 'b'], {a: 0.2, b: -0.1}), 0.05);
  close(stockSignal(['a', 'b'], {a: 0.2, b: null}), 0.2);
  assert.equal(stockSignal(['b'], {b: null}), null);
  assert.equal(stockSignal([], {}), null);
});

test('top 35%: k = ceil(n × 0.35), ties at the cut stay, stocks without a signal are not ranked', () => {
  const rows = Array.from({length: 10}, (_, i) => ({code: `S${i}`, signal: i / 10}));
  assert.deepEqual(topShare(rows, 0.35).map(r => r.code), ['S9', 'S8', 'S7', 'S6']); // ceil(3.5) = 4
  rows.push({code: 'X', signal: 0.6}, {code: 'N', signal: null}); // ties with the 4th and 5th names
  const t = topShare(rows, 0.35).map(r => r.code); // n = 11 → k = 4, cut 0.6, both 0.6s kept
  assert.deepEqual(t, ['S9', 'S8', 'S7', 'S6', 'X']);
  assert.ok(!t.includes('N'));
  assert.deepEqual(topShare([], 0.35), []);
});

test('20% cap: market-cap weights, the excess goes to the others in proportion, repeated until none is above', () => {
  const w = capWeights({A: 500, B: 150, C: 150, D: 100, E: 60, F: 40}, 0.2);
  close(Object.values(w).reduce((a, b) => a + b, 0), 1);
  for (const v of Object.values(w)) assert.ok(v <= 0.2 + 1e-12);
  close(w.A, 0.2); close(w.B, 0.2); close(w.C, 0.2); // B and C (15%) were pushed over by A's excess, so they are capped too
  close(w.D, 0.2); close(w.E / w.F, 1.5); // the uncapped keep their cap ratios
  // nothing above the cap: unchanged market-cap weights
  const plain = capWeights({A: 1, B: 1, C: 1, D: 1, E: 1, F: 1}, 0.2);
  close(plain.A, 1 / 6);
  // fewer than 5 names cannot respect 20%: equal weights
  assert.deepEqual(capWeights({A: 9, B: 1}, 0.2), {A: 0.5, B: 0.5});
  assert.deepEqual(capWeights({}, 0.2), {});
});

test('tranches: the live portfolio is the 1/3 average of three tranches, each with its drifted weights', () => {
  const p0 = {A: 100, B: 100, C: 100};
  const t1 = makeTranche({A: 0.5, B: 0.5}, c => p0[c]);
  const t2 = makeTranche({B: 1}, c => p0[c]);
  const t3 = makeTranche({A: 0.5, C: 0.5}, c => p0[c]);
  const same = averageTranches([t1, t2, t3], c => p0[c]);
  close(same.A, (0.5 + 0.5) / 3); close(same.B, (0.5 + 1) / 3); close(same.C, 0.5 / 3);
  // A doubles: inside each tranche A's weight drifts up, each tranche still counts one third
  const p1 = {A: 200, B: 100, C: 100};
  close(trancheWeights(t1, c => p1[c]).A, 2 / 3);
  const drift = averageTranches([t1, t2, t3], c => p1[c]);
  close(drift.A, (2 / 3 + 2 / 3) / 3); close(drift.B, (1 / 3 + 1) / 3); close(drift.C, (1 / 3) / 3);
  close(Object.values(drift).reduce((a, b) => a + b, 0), 1);
  // at the start only two tranches exist: each counts half
  close(averageTranches([t1, t2], c => p0[c]).B, 0.75);
});

// A small world: 3 stocks, monthly formations, one product group each.
function world() {
  const calendar = [], bench = new Map(), prices = {A: new Map(), B: new Map(), C: new Map()};
  let i = 0;
  for (let m = '202501'; m <= '202512'; m = addMonths(m, 1)) for (const d of ['05', '16', '25']) {
    const date = m + d; calendar.push(date); i++;
    bench.set(date, 100 * 1.001 ** i); prices.A.set(date, 100 * 1.01 ** i); prices.B.set(date, 100); prices.C.set(date, 100 * 0.99 ** i);
  }
  const exMonths = months('202301', 36), hs = {a: {}, b: {}, c: {}};
  for (const m of exMonths) { const k = 2 ** (Number(m.slice(0, 4)) - 2023); hs.a[m] = 100 * k; hs.b[m] = 100; hs.c[m] = 100 / k; }
  return {calendar, bench, prices, shares: {A: 1, B: 1, C: 1}, links: {A: ['a'], B: ['b'], C: ['c']}, linksTwo: {A: ['a'], C: ['c']}, groups: [{id: 'a', hs: ['a']}, {id: 'b', hs: ['b']}, {id: 'c', hs: ['c']}], exports: {months: exMonths, hs}};
}

test('backtest: formations on the 16th, top 35% (1 of 3) held 3 months, 1/3 sleeves, costs on turnover', () => {
  const w = world();
  assert.deepEqual(formationDates(w.calendar).slice(0, 2), [{month: '202501', date: '20250116'}, {month: '202502', date: '20250216'}]);
  assert.deepEqual(backtest(w, {oneWayCost: 0}).formations[0].picked, ['A', 'B']); // ceil(3 × 0.35) = 2
  w.links = w.linksTwo; // two stocks: ceil(0.7) = 1
  const r = backtest(w, {oneWayCost: 0});
  assert.ok(r.formations.every(f => f.picked.length === 1 && f.picked[0] === 'A'));
  assert.equal(r.activeTranches, 3);
  close(r.holdings.A, 1);
  // with A only, the strategy return equals A's price move from the first formation
  close(r.curve.at(-1).value, w.prices.A.get(r.curve.at(-1).date) / w.prices.A.get('20250116'));
  const withCost = backtest(w, {oneWayCost: 0.002});
  close(withCost.curve.at(-1).value, r.curve.at(-1).value * (1 - 0.002)); // only the first buy trades (A stays A)
});

test('curve metrics: CAGR, monthly hit ratio against the market, up/down capture', () => {
  const curve = [], bench = [];
  for (let i = 0; i <= 24; i++) { const d = addMonths('202401', i) + '28'; curve.push({date: d, value: 1.02 ** i}); bench.push({date: d, value: 1.01 ** i}); }
  const m = curveMetrics(curve, bench);
  close(m.total, 1.02 ** 24 - 1);
  assert.equal(m.months, 24); assert.equal(m.hit, 1);
  assert.ok(Math.abs(m.cagr - (1.02 ** 12 - 1)) < 0.01);
  assert.equal(monthlyReturns(curve).length, 24);
});

test('research portfolio: report weights add up, sector weight split by market cap, held from the base close', async () => {
  const cfg = JSON.parse(await readFile(new URL('./research/portfolios/2026-11.json', import.meta.url), 'utf8'));
  assert.deepEqual(checkPortfolio(cfg), []);
  assert.equal(cfg.sectors.find(s => s.name === '반도체').weight, 0.30);
  assert.match(checkPortfolio({...cfg, sectors: cfg.sectors.slice(1)}).join(), /100%가 아닙니다/);
  const small = {baseDate: '20261116', stockWeighting: 'cap', sectors: [{name: 'X', weight: 0.6, stocks: [{code: '000001'}, {code: '000002'}]}, {name: 'Y', weight: 0.4, stocks: [{code: '000003'}, {code: '000004'}]}]};
  const w = stockWeights(small, {'000001': 3, '000002': 1, '000003': 5});
  close(w[0].weight, 0.45); close(w[1].weight, 0.15); close(w[2].weight, 0.4); assert.equal(w[3].missing, true);
  const day = ['20261113', '20261116', '20261117'], cm = vals => new Map(day.map((d, i) => [d, vals[i]]));
  const perf = performance(small, w, {'000001': cm([90, 100, 110]), '000002': cm([100, 100, 100]), '000003': cm([100, 100, 90])}, cm([1000, 1000, 1010]));
  assert.equal(perf.base, '20261116');
  close(perf.ret, 0.45 * 0.1 + 0.4 * -0.1);
  close(perf.kospi, 0.01);
  close(perf.sectors.find(s => s.name === 'X').ret, 0.075);
  // a KOSPI bar later than every stock close (today's intraday value) is not used
  const k = cm([1000, 1000, 1010]); k.set('20261118', 900);
  assert.equal(performance(small, w, {'000001': cm([90, 100, 110])}, k).end, '20261117');
});

test('사업보고서 mapping: only the product column, bundles held back, the specific group wins', () => {
  const md = '| 사업부문 | 품 목 | 구체적용도 | 매출액 | 비율 |\n|---|---|---|---|---|\n| 전지 | 2차전지 양극재 | 전기차, 스마트폰 | 1,000 | 60.0% |\n| 전자 | 화장품·생활용품 등(샴푸) | TV | 500 | 30.0% |\n| 기타 | 기타 | - | 100 | 10.0% |\n| 합계 | 합계 | - | 1,600 | 100.0% |';
  const rows = productRows(md);
  assert.equal(rows.length, 2);
  assert.deepEqual(Object.keys(groupsIn(rows[0].product)), ['battery_materials']); // not battery, not phones (usage column)
  close(rows[0].share, 0.6);
  assert.ok(Object.keys(groupsIn(rows[1].product)).length >= 2); // a bundle: held back by the builder
  assert.deepEqual(groupsIn('PET 필름'), {}); // "PE" is a whole token only
});

test('research prices: no intraday bar of today before the close, Kiwoom index points back to the real level', async () => {
  const {closedBars, indexLevel} = await import('./research-data.mjs');
  const bars = [{date: '20261209', close: 1}, {date: '20261210', close: 2}];
  assert.deepEqual(closedBars(bars, '20261210', '1100').map(b => b.date), ['20261209']);
  assert.deepEqual(closedBars(bars, '20261210', '1545').map(b => b.date), ['20261209', '20261210']);
  assert.deepEqual(indexLevel([{date: '20160104', close: 191876}, {date: '20160105', close: 193053}]).map(b => b.close), [1918.76, 1930.53]);
  assert.deepEqual(indexLevel([{date: '20261208', close: 5328.41}]).map(b => b.close), [5328.41]);
});

test('a price file saved before the close is reused only until the close', async () => {
  const {savedIsFresh, closedBars, indexLevel} = await import('./research-data.mjs');
  assert.equal(savedIsFresh({savedDate: '20261210', savedTime: '0840'}, '20261210', '1306'), true);
  assert.equal(savedIsFresh({savedDate: '20261210', savedTime: '0840'}, '20261210', '1600'), false); // refetch for today's close
  assert.equal(savedIsFresh({savedDate: '20261210'}, '20261210', '1600'), false); // older file without a time
  assert.equal(savedIsFresh({savedDate: '20261210', savedTime: '1545'}, '20261210', '1600'), true);
  assert.equal(savedIsFresh({savedDate: '20261209', savedTime: '1600'}, '20261210', '0900'), false);
  // the 2026-12-10 08:40 file: today's bar carries 12/09's close, KOSPI in points × 100 → cleaned when served
  const file = [{date: '20261209', close: 526088}, {date: '20261210', close: 526088}];
  assert.deepEqual(indexLevel(closedBars(file, '20261210', '1306')), [{date: '20261209', close: 5260.88}]);
});
