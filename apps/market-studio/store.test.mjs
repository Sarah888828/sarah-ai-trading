import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createStoreClient, createBatcher, quoteRow, portfolioPayload, MAX_ROWS } from './store.mjs';

test('the store is off without URL and token, and MOCK never writes to a deployed store', () => {
  assert.equal(createStoreClient({url: '', token: 't'}), null);
  assert.equal(createStoreClient({url: 'https://s.workers.dev', token: ''}), null);
  assert.equal(createStoreClient({url: 'https://s.workers.dev', token: 't', mock: true}), null);
  assert.ok(createStoreClient({url: 'http://127.0.0.1:8788', token: 't', mock: true}));
});

test('a failing or silent store never throws; the outcome is kept for the status line', async () => {
  const down = createStoreClient({url: 'http://127.0.0.1:1', token: 't', fetchImpl: async () => { throw Object.assign(new Error('x'), {name: 'TimeoutError'}); }});
  assert.equal(await down.portfolio({date: '20261129'}), false);
  assert.deepEqual([down.status.lastWrite.ok, down.status.lastWrite.error], [false, '저장소 응답 없음']);
  const sent = [];
  const up = createStoreClient({url: 'http://s/', token: 'tok', fetchImpl: async (url, init) => { sent.push({url, init}); return {ok: true, json: async () => ({})}; }});
  assert.equal(await up.rows('/v1/sectors', Array(MAX_ROWS + 1).fill({code: 'A'})), true);
  assert.deepEqual(sent.map(s => JSON.parse(s.init.body).rows.length), [MAX_ROWS, 1]);
  assert.equal(sent[0].url, 'http://s/v1/sectors');
  assert.equal(sent[0].init.headers.authorization, 'Bearer tok');
});

test('snapshot rows go out 200 at a time, the rest after a pause', async t => {
  t.mock.timers.enable({apis: ['setTimeout']});
  const sent = [];
  const batch = createBatcher(rows => { sent.push(rows.length); return Promise.resolve(); }, 200, 30000);
  for (let i = 0; i < 450; i++) batch.add({i});
  assert.deepEqual(sent, [200, 200]);
  t.mock.timers.tick(30000);
  assert.deepEqual(sent, [200, 200, 50]);
});

test('rows carry no account; a stock in two accounts is one row', () => {
  assert.equal(quoteRow('005930', {price: 1}), null); // no trade date
  assert.equal(quoteRow('005930', {tradeDate: '20261127', return5: 2, vsMa20: -1}).ret_1w, 2);
  const data = {accounts: ['••••1234', '••••5678'], totals: {totalKRW: 300, stocksKRW: 200, productsKRW: 50, cashKRW: 50, profitKRW: 10, profitRate: 5, dayProfitKRW: 1},
    holdings: [{account: '••••1234', market: 'KR', code: '005930', name: '삼성전자', valueKRW: 120, profitKRW: 6, change: 1, weight: 60},
      {account: '••••5678', market: 'KR', code: '005930', name: '삼성전자', valueKRW: 80, profitKRW: 4, change: 1, weight: 40}]};
  const p = portfolioPayload(data, '20261129');
  assert.deepEqual(p.holdings, [{market: 'KR', code: '005930', name: '삼성전자', value_krw: 200, profit_krw: 10, change: 1, weight: 100}]);
  assert.equal(p.total_krw, 300);
  assert.doesNotMatch(JSON.stringify(p), /1234|5678|account/);
});

test('the trend ends at the balance on screen, replacing the store row for today', async () => {
  const {trendPoints, valueRange} = await import('./trend.mjs');
  const rows = [{date: '20261127', total_krw: 100}, {date: '20261129', total_krw: 90}, {date: '20261128', total_krw: null}];
  assert.deepEqual(trendPoints(rows, '20261129', 120), [{date: '20261127', value: 100}, {date: '20261129', value: 120}]);
  assert.deepEqual(trendPoints(rows, '20261129', undefined), [{date: '20261127', value: 100}, {date: '20261129', value: 90}]); // no balance: the stored row for today stays
  const r = valueRange([4.2e8, 4.3e8]);
  assert.ok(r.min < 4.2e8 && r.min > 0 && r.max > 4.3e8);
  assert.ok(valueRange([5e8]).max > valueRange([5e8]).min); // one point still has a height
});

test('the trend draws from two records, and fewer records get a note instead of an empty box', async () => {
  const {trendStatus, trendPoints} = await import('./trend.mjs');
  const none = trendStatus([]);
  assert.equal(none.draw, false);
  assert.match(none.text, /아직 기록이 없습니다.*평일 16시/);
  const one = trendStatus(trendPoints([{date: '20261204', total_krw: 100}], '20261207', undefined), {balance: 'failed'});
  assert.equal(one.draw, false);
  assert.match(one.text, /12\/4 하루뿐.*이틀째 기록이 생기면/);
  // The real store on 2026-12-07 had 11/29, 11/30, 12/6 and 12/7; with the balance still loading the chart is drawn anyway.
  const rows = ['20261129', '20261130', '20261206', '20261207'].map((date, i) => ({date, total_krw: 100 + i}));
  const loading = trendStatus(trendPoints(rows, '20261207', undefined), {balance: 'loading'});
  assert.equal(loading.draw, true);
  assert.match(loading.text, /최근 기록 4일.*잔고 조회가 끝나면/);
  const two = trendStatus(trendPoints(rows.slice(0, 1), '20261207', 120), {balance: 'ok', lastWrite: {ok: false, error: '저장소 응답 없음'}});
  assert.equal(two.draw, true);
  assert.match(two.text, /최근 기록 2일.*마지막 점은 위 총자산.*저장 실패\(저장소 응답 없음\)/);
});

test('the 자산 추이 card asks the store when the tab opens, not after the slow balance lookup', async () => {
  const {readFile} = await import('node:fs/promises');
  const src = await readFile(new URL('./portfolio-view.mjs', import.meta.url), 'utf8');
  const load = src.slice(src.indexOf('async function load('), src.indexOf('async function loadTrend('));
  assert.ok(load.indexOf('loadTrend()') > -1 && load.indexOf('loadTrend()') < load.indexOf("fetch('/api/portfolio'"));
  const html = await readFile(new URL('./index.html', import.meta.url), 'utf8');
  const body = html.slice(html.indexOf('<div id="pfBody"'));
  // The card sits outside #pfBody, which is hidden while the balance is missing.
  assert.ok(body.indexOf('id="pfTrend"') > body.indexOf('id="pfProducts"'));
  assert.match(body.slice(body.indexOf('id="pfProducts"'), body.indexOf('id="pfTrend"')), /<\/div>\s*<section class="card heat pf-trend">/);
});

test('the daily record is due on weekdays from 16:00 KST, once a day, with at most three tries', async () => {
  const {dueDay, createDailyRecorder, MAX_TRIES} = await import('./daily-record.mjs');
  assert.equal(dueDay(new Date('2026-12-07T06:59:00Z')), null);        // Mon 15:59 KST
  assert.equal(dueDay(new Date('2026-12-07T07:00:00Z')), '20261207');  // Mon 16:00 KST
  assert.equal(dueDay(new Date('2026-12-07T14:59:00Z')), '20261207');  // Mon 23:59 KST
  assert.equal(dueDay(new Date('2026-12-07T15:00:00Z')), null);        // Tue 00:00 KST
  assert.equal(dueDay(new Date('2026-12-05T08:00:00Z')), null);        // Sat 17:00 KST
  assert.equal(dueDay(new Date('2026-12-06T08:00:00Z')), null);        // Sun
  assert.equal(dueDay(new Date('2026-12-04T09:00:00Z')), '20261204');  // Fri 18:00 KST

  let at = new Date('2026-12-07T08:00:00Z'), calls = 0, answer = true, ready = false;
  const logs = [];
  const r = createDailyRecorder({now: () => at, ready: () => ready, log: m => logs.push(m), record: async () => { calls++; if (answer === 'throw') throw new Error('계좌 12345678 조회 실패'); return answer; }});
  assert.equal(await r.tick(), false); // no 나무 keys yet: nothing called, no try used
  ready = true;
  assert.equal(await r.tick(), true);
  assert.equal(await r.tick(), false); // already recorded today
  assert.deepEqual([calls, r.recorded], [1, '20261207']);
  at = new Date('2026-12-08T01:00:00Z'); // Tue 10:00 KST: not yet
  assert.equal(await r.tick(), false);
  at = new Date('2026-12-08T07:30:00Z');
  answer = 'throw';
  for (let i = 0; i < MAX_TRIES + 2; i++) await r.tick();
  assert.equal(calls, 1 + MAX_TRIES); // gives up for the day after three failed lookups
  assert.ok(logs.every(m => !/12345678/.test(m))); // account-like digits never reach the log
  at = new Date('2026-12-09T07:30:00Z');
  answer = true;
  assert.equal(await r.tick(), true); // a new day starts over
});

test('the daily record waits for the store write and uses the auto-refresh queue level', async () => {
  const {readFile} = await import('node:fs/promises');
  const src = await readFile(new URL('./server.mjs', import.meta.url), 'utf8');
  assert.match(src, /record:async\(\)=>\{ await collecting\.run\('auto',\(\)=>portfolio\(\)\); return lastPortfolioWrite; \}/);
  assert.match(src, /if\(store&&process\.env\.DAILY_RECORD!=='0'\)dailyRecord\.start\(\)/);
});
