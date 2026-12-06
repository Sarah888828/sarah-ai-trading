// Auto-refresh: market-hour plans (with US daylight saving), pausing, failures keeping old values, and the queue order
// person > auto-refresh > all-stock collection.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRefresher, intervalFor, PLANS } from './refresh.mjs';
import { sessionOpen } from './format.mjs';
import { createPacer } from './ratelimit.mjs';
import { cacheFor } from './portfolio.mjs';

test('sessions follow KST for Korea and New York time (with DST) for the US', () => {
  assert.equal(sessionOpen('KR', new Date('2026-12-07T00:30:00Z')), true);   // Mon 09:30 KST
  assert.equal(sessionOpen('KR', new Date('2026-12-07T06:31:00Z')), false);  // Mon 15:31 KST
  assert.equal(sessionOpen('KR', new Date('2026-12-06T01:00:00Z')), false);  // Sunday
  // Winter (EST): 09:30 New York = 23:30 KST; summer (EDT): 09:30 New York = 22:30 KST.
  assert.equal(sessionOpen('US', new Date('2026-12-07T14:20:00Z')), false);  // 09:20 EST
  assert.equal(sessionOpen('US', new Date('2026-12-07T14:40:00Z')), true);   // 09:40 EST
  assert.equal(sessionOpen('US', new Date('2026-07-06T13:40:00Z')), true);   // 09:40 EDT
  assert.equal(sessionOpen('US', new Date('2026-07-06T20:05:00Z')), false);  // 16:05 EDT
});

test('quotes refresh every minute in the session and slowly outside; flows stop outside the session', () => {
  const open = new Date('2026-12-07T01:00:00Z'), closed = new Date('2026-12-07T08:00:00Z'); // KR 10:00 / 17:00 (US closed)
  assert.equal(intervalFor('quote', ['KR'], open), PLANS.quote[0]);
  assert.equal(intervalFor('quote', ['KR'], closed), PLANS.quote[1]);
  assert.equal(intervalFor('flows', ['KR'], closed), null);
  assert.equal(intervalFor('rates', ['US'], closed), 60 * 60 * 1000);
  assert.ok(PLANS.quote[0] >= 30000 && PLANS.flows[0] >= 60000 && PLANS.calendar[0] >= 24 * 3600000);
});

function setup({visible = true, tab = 'market', at = '2026-12-07T01:00:00Z'} = {}) {
  let t = new Date(at), vis = visible, current = tab;
  const store = new Map();
  const storage = {getItem: k => store.get(k) ?? null, setItem: (k, v) => store.set(k, v)};
  const r = createRefresher({now: () => t, visible: () => vis, tab: () => current, storage, tick: false});
  return {r, store, advance: ms => { t = new Date(t.getTime() + ms); }, hide: () => { vis = false; }, show: () => { vis = true; }, go: name => { current = name; }};
}
const stampEl = () => ({textContent: '', classList: {on: false, toggle(_, v) { this.on = v; }}});

test('a panel runs when due, not while hidden or switched off, and a failure keeps the old value with a mark', async () => {
  const {r, store, advance, hide, show} = setup();
  let value = 'old', runs = 0, fail = false;
  const el = stampEl();
  const h = r.add({kind: 'quote', markets: ['KR'], stampEl: el, run: async ctx => { runs++; assert.equal(ctx.auto, true); if (fail) throw new Error('x'); value = 'new' + runs; }});
  h.loaded(true);
  assert.match(el.textContent, /^마지막 갱신 10:00:00$/);
  advance(30000); await r.tick();
  assert.equal(runs, 0); // not due yet
  advance(31000); hide(); await r.tick();
  assert.equal(runs, 0); // tab hidden
  show(); r.setEnabled(false); await r.tick();
  assert.equal(runs, 0); // switched off
  assert.equal(store.get('market-studio-auto'), 'off');
  r.setEnabled(true); await r.tick();
  assert.equal(runs, 1);
  assert.equal(value, 'new1');
  fail = true; advance(61000); await r.tick();
  assert.equal(runs, 2);
  assert.equal(value, 'new1'); // previous value kept
  assert.match(el.textContent, /^갱신 실패 10:02:02, 이전 값 유지$/);
  assert.equal(el.classList.on, true);
});

test('a tab-bound panel (내 자산) refreshes only while its tab is shown; the switch state is remembered', async () => {
  const {r, advance, go, store} = setup({tab: 'market'});
  let runs = 0;
  r.add({kind: 'portfolio', tab: 'portfolio', run: async () => { runs++; }}).loaded(true);
  advance(PLANS.portfolio[0] + 1000); await r.tick();
  assert.equal(runs, 0);
  go('portfolio'); await r.tick();
  assert.equal(runs, 1);
  r.setEnabled(false);
  const again = createRefresher({now: () => new Date(), visible: () => true, tab: () => 'market', storage: {getItem: k => store.get(k) ?? null, setItem() {}}, tick: false});
  assert.equal(again.enabled, false);
});

test('the queue serves a person first, then auto-refresh, then the all-stock collection, and counts each', async () => {
  let clock = 0;
  const pace = createPacer(350, async ms => { clock += ms; }, () => clock);
  const order = [];
  const job = name => () => { order.push(name); };
  const all = [pace(job('collect1'), true), pace(job('collect2'), 2), pace(job('auto'), 1), pace(job('person'))];
  await Promise.all(all);
  assert.deepEqual(order, ['collect1', 'person', 'auto', 'collect2']); // the first collection call had already started
  const c = pace.counts(60000);
  assert.deepEqual(c.recent, {person: 1, auto: 1, background: 2});
  assert.ok(clock >= 3 * 350); // still one call per 350ms
});

test('a cache shares one running load between callers that arrive together', async () => {
  let loads = 0, release;
  const c = cacheFor(1000, () => { loads++; return new Promise(r => { release = r; }); });
  const both = Promise.all([c(), c()]);
  release('v');
  assert.deepEqual(await both, ['v', 'v']);
  assert.equal(loads, 1);
});
