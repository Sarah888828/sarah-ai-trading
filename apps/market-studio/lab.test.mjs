// 전략 연구소: no future data in the engine, next-open fills, fee and tax arithmetic, the same seed gives the same
// result, and the out-of-sample bars cannot change anything before the final check.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { prepare, simulate, evaluate, metrics, rsiOf, priorExtreme, describe, alignSeries } from './backtest.mjs';
import { runLab, rng, randomStrategy, keyOf, splitRanges, monteCarloTrades } from './strategy-lab.mjs';

const day = i => { const d = new Date(Date.UTC(2022, 0, 3) + i * 86400000); return d.toISOString().slice(0, 10).replaceAll('-', ''); };
const bar = (i, close, open = close, extra = {}) => ({date: day(i), open, high: Math.max(open, close) * 1.01, low: Math.min(open, close) * 0.99, close, volume: 1000, ...extra});
// Seeded wavy series: a trend plus cycles plus noise, so strategies do trade.
function wave(n, seed = 3) {
  const r = rng(seed), out = [];
  let c = 10000;
  for (let i = 0; i < n; i++) { const o = c * (1 + (r() - 0.5) * 0.01); c = o * (1 + 0.0004 + Math.sin(i / 9) * 0.012 + (r() - 0.5) * 0.02); out.push(bar(i, Math.round(c), Math.round(o), {volume: Math.round(1000 + r() * 2000)})); }
  return out;
}
const NO_COST = {fee: 0, tax: 0, slip: 0};

test('indicators at a bar use only that bar and earlier ones', () => {
  assert.deepEqual(priorExtreme([1, 5, 3, 9, 2], 2, Math.max), [null, null, 5, 5, 9]); // today excluded
  const closes = wave(80).map(b => b.close), cut = closes.slice(0, 50);
  assert.deepEqual(rsiOf(closes, 14).slice(0, 50), rsiOf(cut, 14));
  assert.equal(rsiOf([1, 2, 3, 4], 3)[3], 100);
});

test('no future leak: bars after day k cannot change equity or trades before k', () => {
  const bars = wave(400), r = rng(11);
  for (let t = 0; t < 40; t++) {
    const s = randomStrategy(r), k = 150 + r.int(200);
    const garbage = bars.map((b, i) => i >= k ? {...b, open: b.open * 3, high: b.high * 3, low: b.low * 0.2, close: b.close * (i % 2 ? 3 : 0.3), volume: 1e9} : b);
    const a = simulate(prepare(bars), s, {costs: NO_COST}), b = simulate(prepare(garbage), s, {costs: NO_COST});
    assert.deepEqual(a.equity.slice(0, k), b.equity.slice(0, k), keyOf(s));
    const before = x => x.trades.filter(tr => tr.exitDate < bars[k].date);
    assert.deepEqual(before(a), before(b), keyOf(s));
  }
});

test('a signal on a close fills at the next open; holding days and the range end close the trade', () => {
  // Close jumps above the prior 10-day high on bar 12 → buy at bar 13 open; held 3 bars → sell at bar 16 open.
  const bars = Array.from({length: 20}, (_, i) => bar(i, i === 12 ? 120 : 100, i === 13 ? 111 : i === 16 ? 130 : 100));
  const s = {entries: [{type: 'breakout', n: 10}], stop: null, target: null, hold: 3, opposite: false};
  const {trades} = simulate(prepare(bars), s, {capital: 1_000_000, costs: NO_COST});
  assert.equal(trades.length, 1);
  assert.equal(trades[0].entryDate, bars[13].date);
  assert.equal(trades[0].entryPrice, 111);
  assert.equal(trades[0].exitDate, bars[16].date);
  assert.equal(trades[0].exitPrice, 130);
  assert.equal(trades[0].reason, '보유일');
  // A signal on the last bar of the range does not buy (no next bar inside the range).
  assert.equal(simulate(prepare(bars), s, {to: 12, costs: NO_COST}).trades.length, 0);
});

test('fee on both sides, sell tax and slippage are charged exactly', () => {
  const bars = Array.from({length: 20}, (_, i) => bar(i, i === 12 ? 120 : 100, i === 13 ? 100 : i === 15 ? 110 : 100));
  const s = {entries: [{type: 'breakout', n: 10}], stop: null, target: null, hold: 2, opposite: false};
  const costs = {fee: 0.001, tax: 0.002, slip: 0.01};
  const {trades, equity} = simulate(prepare(bars), s, {capital: 1_000_000, costs});
  const buyPx = 100 * 1.01, qty = Math.floor(1_000_000 / (buyPx * 1.001)), cost = qty * buyPx * 1.001;
  const sellPx = 110 * 0.99, gross = qty * sellPx, net = gross - gross * 0.001 - gross * 0.002;
  assert.equal(trades[0].qty, qty);
  assert.ok(Math.abs(trades[0].pnl - (net - cost)) < 1e-6);
  assert.ok(Math.abs(equity.at(-1).value - (1_000_000 - cost + net)) < 1e-6);
  // ETF-style zero tax keeps exactly the tax amount more.
  const noTax = simulate(prepare(bars), s, {capital: 1_000_000, costs: {...costs, tax: 0}});
  assert.ok(Math.abs(noTax.trades[0].pnl - trades[0].pnl - gross * 0.002) < 1e-6);
});

test('a stop fills at the stop price, or at the open when the bar gaps below it', () => {
  const mk = gapOpen => Array.from({length: 20}, (_, i) => i === 15 ? {...bar(i, 90, gapOpen), low: 80} : bar(i, i === 12 ? 120 : 100));
  const s = {entries: [{type: 'breakout', n: 10}], stop: 0.05, target: null, hold: null, opposite: false};
  const inside = simulate(prepare(mk(99)), s, {costs: NO_COST}).trades[0], gap = simulate(prepare(mk(92)), s, {costs: NO_COST}).trades[0];
  assert.equal(inside.reason, '손절'); assert.equal(inside.exitPrice, 95);
  assert.equal(gap.exitPrice, 92);
});

test('metrics: drawdown, return over drawdown, profit factor, win rate and stagnation', () => {
  const eq = [100, 120, 90, 95, 130, 125].map((value, i) => ({date: day(i), value}));
  const m = metrics(eq, [{pnl: 30}, {pnl: -10}, {pnl: 5}], 100);
  assert.equal(m.net, 25); assert.equal(m.ddKRW, 30); assert.ok(Math.abs(m.ddPct - 0.25) < 1e-12);
  assert.ok(Math.abs(m.retDD - 25 / 30) < 1e-12); assert.equal(m.pf, 3.5); assert.ok(Math.abs(m.winRate - 2 / 3) < 1e-12);
  assert.equal(m.stagnation, 2); assert.equal(m.trades, 3);
});

test('a basket splits the capital and sums equity on shared days', () => {
  const a = wave(300, 1), b = wave(300, 2).filter((_, i) => i !== 5);
  const [x, y] = alignSeries([{code: 'A', bars: a}, {code: 'B', bars: b}]);
  assert.equal(x.bars.length, 299); assert.deepEqual(x.bars.map(z => z.date), y.bars.map(z => z.date));
  const s = {entries: [{type: 'trend', n: 20}], stop: null, target: null, hold: 10, opposite: false};
  const both = evaluate([prepare(x.bars, {code: 'A'}), prepare(y.bars, {code: 'B'})], s, {capital: 2e6, costs: NO_COST});
  const one = simulate(prepare(x.bars), s, {capital: 1e6, costs: NO_COST}), two = simulate(prepare(y.bars), s, {capital: 1e6, costs: NO_COST});
  assert.ok(Math.abs(both.equity.at(-1).value - one.equity.at(-1).value - two.equity.at(-1).value) < 1e-6);
});

test('rules read as sentences', () => {
  const d = describe({entries: [{type: 'maCross', fast: 5, slow: 20, mode: 'cross'}, {type: 'rsiLow', n: 14, level: 30}], stop: 0.05, target: 0.1, hold: null, opposite: true});
  assert.match(d.entry, /5일 이동평균이 20일 이동평균을 아래에서 위로 뚫을 때, 그리고 RSI\(14\)가 30 아래일 때/);
  assert.match(d.exit, /5% 내리면 손절, 10% 오르면 익절, 5일 이동평균이 20일 이동평균 아래로 내려가면/);
});

const quick = {population: 30, generations: 8, candidates: 12, mcRuns: 100, perturbRuns: 20};
const costs = {fee: 0.00015, tax: 0.002, slip: 0.0005};

test('the same seed gives the same result; another seed explores differently', async () => {
  const series = [{code: 'T', name: '테스트', bars: wave(700), costs}];
  const a = await runLab(series, {...quick, seed: 5}), b = await runLab(series, {...quick, seed: 5}), c = await runLab(series, {...quick, seed: 6});
  assert.deepEqual(a, b);
  assert.notDeepEqual(a.generationBest, c.generationBest);
  assert.equal(a.funnel.map(f => f.stage).join('>'), '생성>후보>기본 기준>몬테카를로 순서·제외>몬테카를로 파라미터·비용>워크포워드>아웃오브샘플');
  for (let i = 1; i < a.funnel.length; i++) assert.ok(a.funnel[i].count <= a.funnel[i - 1].count);
});

test('out-of-sample bars change nothing before the final check', async () => {
  const bars = wave(700), R = splitRanges(bars.length, {train: 0.6, val: 0.2});
  const other = bars.map((b, i) => i >= R.oos[0] ? {...b, open: b.open * 0.5, high: b.high * 0.5, low: b.low * 0.5, close: b.close * 0.5} : b);
  const a = await runLab([{code: 'T', name: 't', bars, costs}], quick), b = await runLab([{code: 'T', name: 't', bars: other, costs}], quick);
  assert.deepEqual(a.funnel.slice(0, 6), b.funnel.slice(0, 6));
  assert.deepEqual(a.generationBest, b.generationBest);
});

test('zero survivors still explain why', async () => {
  const flat = Array.from({length: 600}, (_, i) => bar(i, 1000)); // never moves → no strategy trades
  const res = await runLab([{code: 'F', name: 'f', bars: flat, costs}], quick);
  assert.equal(res.passed.length, 0);
  assert.match(res.why.summary, /찾지 못했습니다|떨어졌습니다/);
  assert.throws(() => splitRanges(150, {train: 0.6, val: 0.2}), /일봉이 부족합니다/);
});

test('Monte Carlo resampling is seeded and its 95% bounds bracket the median', () => {
  const trades = [100, -50, 80, -30, 60, -20, 40, 10].map(pnl => ({pnl}));
  const a = monteCarloTrades(trades, 1000, rng(1), 200, 0.1), b = monteCarloTrades(trades, 1000, rng(1), 200, 0.1);
  assert.deepEqual(a, b);
  assert.ok(a.net5 <= a.netMedian);
  assert.ok(a.dd95 >= 0 && a.dd95 < 1);
});
