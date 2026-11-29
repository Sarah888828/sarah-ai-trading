import test from 'node:test';
import assert from 'node:assert/strict';
import { timingSafeEqual } from 'node:crypto';
import worker from '../src/index.js';

// Workers provide crypto.subtle.timingSafeEqual; Node does not.
crypto.subtle.timingSafeEqual ??= (a, b) => timingSafeEqual(a, b);

const writes = [];
const db = { prepare: () => ({ bind: (...args) => ({ args }) }), batch: async (stmts) => { writes.push(stmts); } };
const post = (headers = {}) => new Request('http://x/api/trades', {
  method: 'POST', headers: { 'Content-Type': 'application/json', ...headers },
  body: JSON.stringify({ stock_code: 'DEMO', trade_type: 'buy', price: 1, quantity: 1 }),
});

test('writes are forbidden when API_TOKEN is not set', async () => {
  const res = await worker.fetch(post({ Authorization: 'Bearer ' }), { DB: db });
  assert.equal(res.status, 403);
});

test('writes are forbidden with a missing or wrong token', async () => {
  const env = { DB: db, API_TOKEN: 'right' };
  assert.equal((await worker.fetch(post(), env)).status, 403);
  assert.equal((await worker.fetch(post({ Authorization: 'Bearer wrong' }), env)).status, 403);
  const del = new Request('http://x/api/positions?code=DEMO', { method: 'DELETE' });
  assert.equal((await worker.fetch(del, env)).status, 403);
  assert.equal(writes.length, 0);
});

test('the right token writes, without a wildcard CORS header', async () => {
  const res = await worker.fetch(post({ Authorization: 'Bearer right' }), { DB: db, API_TOKEN: 'right' });
  assert.equal(res.status, 200);
  assert.equal(res.headers.get('Access-Control-Allow-Origin'), null);
  assert.equal(writes.length, 1);
});

test('CORS preflight allows GET only', async () => {
  const res = await worker.fetch(new Request('http://x/api/trades', { method: 'OPTIONS' }), {});
  assert.equal(res.headers.get('Access-Control-Allow-Methods'), 'GET, OPTIONS');
});
