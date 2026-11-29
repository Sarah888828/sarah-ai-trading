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
  assert.deepEqual(trendPoints(rows, '20261129', undefined), [{date: '20261127', value: 100}]); // balance failed: store rows only
  const r = valueRange([4.2e8, 4.3e8]);
  assert.ok(r.min < 4.2e8 && r.min > 0 && r.max > 4.3e8);
  assert.ok(valueRange([5e8]).max > valueRange([5e8]).min); // one point still has a height
});
