// 차트 복기·매매일지: no future bar ever reaches the screen, fills at the next open, journal checks and summaries,
// and the journal's file fallback with a one-time upload once the store answers.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readdir, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { cutAtBreak, sma, randomStart, createReplay, visible, done, step, result } from './replay.mjs';
import { normalizeEntry, filterEntries, summarize } from './journal.mjs';
import { createJournalStore } from './journal-store.mjs';

const bar = (i, close, open = close) => ({date: String(20260101 + i), open, high: Math.max(open, close) + 1, low: Math.min(open, close) - 1, close, volume: 1});
const series = (n, f) => Array.from({length: n}, (_, i) => bar(i, f(i)));

test('visible bars and indicators never depend on future bars', () => {
  const a = series(120, i => 100 + i), b = a.map((x, i) => i > 70 ? {...x, close: 1, open: 1, high: 1, low: 1} : x);
  let sa = createReplay(a, 69, 20), sb = createReplay(b, 69, 20);
  assert.deepEqual(visible(sa), visible(sb));
  assert.deepEqual(sma(visible(sa), 20), sma(visible(sb), 20));
  assert.equal(visible(sa).length, 70);
  sa = step(sa, 'hold'); sb = step(sb, 'hold');
  assert.equal(visible(sa).length, 71); // one more bar per decision
  assert.deepEqual(sma(visible(sa), 5), sma(visible(sb), 5));
  assert.deepEqual(sma([bar(0, 1), bar(1, 2), bar(2, 3)], 2), [null, 1.5, 2.5]);
});

test('a decision fills at the next bar open; the result compares with holding over the same bars', () => {
  const bars = [bar(0, 100), bar(1, 110, 105), bar(2, 120, 115), bar(3, 90, 100)];
  let s = createReplay(bars, 0, 3);
  s = step(s, 'buy');                     // decided at 100 close, filled at 105 open
  assert.equal(s.log[0].price, 105);
  assert.ok(Math.abs(s.equity - 110 / 105) < 1e-12);
  s = step(s, 'buy');                     // already holding → 관망
  assert.equal(s.log[1].did, 'hold');
  s = step(s, 'sell');                    // filled at 100 open
  assert.ok(done(s));
  const r = result(s);
  assert.ok(Math.abs(r.virtual - (100 / 105 - 1) * 100) < 1e-9);
  assert.ok(Math.abs(r.hold - (90 / 105 - 1) * 100) < 1e-9);
  assert.equal(r.trades, 2);
  assert.equal(step(s, 'buy'), s); // nothing after the end
  assert.throws(() => createReplay(bars, 3), /범위/);
});

test('a jump beyond the ±30% limit cuts the history; random starts keep 60 bars before and the steps after', () => {
  const bars = [bar(0, 50000), bar(1, 51000), bar(2, 1020), bar(3, 1030)]; // a 50:1 split
  const {bars: kept, cut} = cutAtBreak(bars);
  assert.deepEqual(kept.map(b => b.close), [1020, 1030]);
  assert.equal(cut.date, '20260103');
  assert.equal(cutAtBreak(series(5, i => 100 + i)).cut, null);
  assert.equal(randomStart(200, () => 0, {history: 60, steps: 40}), 59);
  assert.equal(randomStart(200, () => 0.9999, {history: 60, steps: 40}), 159);
  assert.equal(randomStart(90, () => 0.5, {history: 60, steps: 40}), null);
});

const now = new Date('2026-12-06T08:00:00Z');
test('journal entries are checked, never carry extra fields, and keep the id when edited', () => {
  const e = normalizeEntry({date: '2026-12-04', code: '005930', name: '삼성전자', side: 'buy', price: '71,000', qty: 10, tags: ['조급함', '조급함', ' 욕심 '], account: '1234-5678'}, now, 'abcd1234-new');
  assert.equal(e.date, '20261204'); assert.equal(e.price, 71000); assert.equal(e.tags, '조급함,욕심');
  assert.ok(!('account' in e));
  assert.equal(normalizeEntry({...e, id: 'abcd1234-keep', side: 'sell'}, now).id, 'abcd1234-keep');
  assert.throws(() => normalizeEntry({date: '2026-12-04', side: 'buy', price: 0, qty: 1}, now), /0보다/);
  assert.throws(() => normalizeEntry({date: '12/04', side: 'buy', price: 1, qty: 1}, now), /날짜/);
  assert.throws(() => normalizeEntry({date: '2026-12-04', side: 'short', price: 1, qty: 1}, now), /매수·매도/);
  assert.equal(normalizeEntry({date: '20261204', side: 'replay', price: 3.2, qty: 1.1}, now).side, 'replay'); // practice: % values
});

test('average-cost summary: wins, losses, realised P&L per stock, unmatched sells and replay results', () => {
  const r = (date, code, side, price, qty, extra = {}) => ({id: `x${date}${code}${side}`, date, code, name: code, side, price, qty, created_at: date, ...extra});
  const rows = [r('20261201', 'A', 'buy', 100, 10), r('20261202', 'A', 'buy', 200, 10), r('20261203', 'A', 'sell', 180, 5), r('20261204', 'A', 'sell', 120, 5),
    r('20261204', 'B', 'sell', 50, 3), r('20261205', 'C', 'replay', 4, 2), r('20261205', 'D', 'replay', -1, 3)];
  const s = summarize(rows);
  const a = s.stocks.find(x => x.code === 'A');
  assert.equal(a.realized, (180 - 150) * 5 + (120 - 150) * 5);
  assert.deepEqual([a.wins, a.losses, a.holdingQty], [1, 1, 10]);
  assert.equal(s.stocks.find(x => x.code === 'B').unmatched, 1);
  assert.deepEqual(s.replay, {count: 2, beatHold: 1, avgVirtual: 1.5});
  assert.equal(s.total.winRate, 50);
  assert.deepEqual(filterEntries(rows, {q: 'a', from: '20261202', to: '20261203'}).map(x => x.date), ['20261203', '20261202']);
  assert.deepEqual(filterEntries(rows, {side: 'replay'}).length, 2);
});

test('without a journal in the store the server file is used; once the store answers the file is uploaded once', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'ms-journal-')), file = join(dir, 'journal.json');
  try {
    let deployed = false; const remote = [];
    const store = {send: async (method, path, body) => {
      if (!deployed) throw new Error('저장소 응답 HTTP 404');
      if (method === 'GET') return {rows: [...remote]};
      if (method === 'POST') { remote.push(...body.rows); return {ok: true}; }
      return {ok: true};
    }};
    const j = createJournalStore({store, file, now: () => now});
    const row = normalizeEntry({date: '20261204', code: '005930', side: 'buy', price: 1, qty: 1}, now, 'abcd1234-0001');
    assert.equal(await j.save(row), 'file');
    const first = await j.list();
    assert.equal(first.where, 'file'); assert.match(first.note, /배포되지 않았습니다/); assert.equal(first.rows.length, 1);
    deployed = true;
    const second = await j.list();
    assert.equal(second.where, 'store'); assert.equal(second.rows.length, 1); assert.match(second.note, /1건을 기록 저장소로 옮겼습니다/);
    assert.deepEqual(await readdir(dir), ['journal-uploaded-2026-12-06.json']);
    assert.equal((await j.list()).note, null); // uploaded only once
    assert.match(await readFile(join(dir, 'journal-uploaded-2026-12-06.json'), 'utf8'), /abcd1234-0001/);
    assert.equal((await createJournalStore({store: null, file}).list()).where, 'file');
  } finally { await rm(dir, {recursive: true, force: true}); }
});
