import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createSnapshotStore, kstDate } from './snapshot.mjs';
import { stockMetrics, rsi } from './metrics.mjs';
import { heatmapGroups, sectorRanking, topMovers, volumeSurge } from './market-stats.mjs';

test('snapshot resumes after a restart on the same KST day and starts empty the next day', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'ms-snap-'));
  try {
    let clock = new Date('2026-11-29T14:59:00Z'); // 23:59 KST
    const first = createSnapshotStore(dir, () => clock, 10);
    await first.put('005930', {change: 1});
    await first.put('000660', {change: -2});
    await first.flush();
    const restarted = createSnapshotStore(dir, () => clock);
    assert.equal((await restarted.get()).date, '20261129');
    assert.deepEqual(Object.keys((await restarted.get()).entries).sort(), ['000660', '005930']);
    clock = new Date('2026-11-29T15:01:00Z'); // 00:01 KST next day
    assert.deepEqual((await restarted.get()).entries, {});
    assert.deepEqual((await readdir(dir)).sort(), ['snapshot-20261129.json']);
  } finally { await rm(dir, {recursive: true, force: true}); }
  assert.equal(kstDate(new Date('2026-11-29T15:00:00Z')), '20261130');
});

const bars = Array.from({length: 99}, (_, i) => ({date: String(20260701 + i), close: 100, high: 110, volume: 1000}));
test('volume ratio divides today by the previous 20-day average and ignores a bar dated today', () => {
  const today = '20261129';
  const m = stockMetrics([...bars, {date: today, close: 999, high: 999, volume: 999999}], {price: 120, change: 20, volume: 3000}, today);
  assert.equal(m.volumeRatio, 3);
  assert.ok(Math.abs(m.return5 - 20) < 1e-9);
  assert.ok(Math.abs(m.vsMa20 - (120 / ((100 * 19 + 120) / 20) - 1) * 100) < 1e-9);
  assert.equal(m.fromHigh100, 0);
  assert.equal(m.newHigh100, true); // 120 > previous 100-day high 110
  const short = stockMetrics(bars.slice(0, 10), {price: 100, change: 0, volume: 0}, today);
  assert.equal(short.volumeRatio, null); // fewer than 20 past days: not computed
  assert.equal(short.vsMa60, null);
  assert.equal(short.rsi14, null);
  assert.equal(short.newHigh100, false);
});

test('RSI is 100 with only gains and about 50 when gains equal losses', () => {
  assert.equal(rsi(Array.from({length: 20}, (_, i) => i + 1)), 100);
  assert.ok(Math.abs(rsi(Array.from({length: 31}, (_, i) => i % 2 ? 11 : 10)) - 50) < 5);
});

test('sector aggregation is market-cap weighted and only uses collected stocks', () => {
  const list = [
    {code: 'A', name: 'a', kind: 'STOCK', cap: 300},
    {code: 'B', name: 'b', kind: 'STOCK', cap: 100},
    {code: 'C', name: 'c', kind: 'STOCK', cap: 50},
    {code: 'E', name: 'e', kind: 'ETF', cap: 10},
    {code: 'Z', name: 'z', kind: 'STOCK', cap: 0},
  ];
  const sectors = {A: '반도체', B: '반도체', C: '은행'};
  const entries = {A: {change: 2, volume: 10, volumeRatio: 5}, B: {change: -2, volume: 10, volumeRatio: 1}, E: {change: -1, volume: 0, volumeRatio: 9}};
  const ranking = sectorRanking(list, entries, sectors);
  assert.deepEqual(ranking.map(r => [r.sector, r.change, r.collected, r.total]), [['반도체', 1, 2, 2], ['ETF', -1, 1, 1]]);
  const groups = heatmapGroups(list, entries, sectors);
  assert.deepEqual(groups.map(g => [g.label, g.items.length]), [['반도체', 2], ['은행', 1], ['ETF', 1]]); // cap 0 left out
  assert.equal(groups[1].items[0].change, null); // not collected yet
  const {gainers, losers} = topMovers(list, entries);
  assert.deepEqual([gainers.map(r => r.code), losers.map(r => r.code)], [['A'], ['B', 'E']]);
  assert.deepEqual(volumeSurge(list, entries).map(r => r.code), ['A', 'B']); // zero volume excluded
});
