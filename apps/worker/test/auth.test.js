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

// GET /api/positions, /api/trades and /api/account return the owner's holdings and trades.
const rows = { stock_code: 'DEMO', stock_name: 'Demo', buy_price: 100, quantity: 2, buy_date: '2026-12-01', trade_type: 'buy', price: 100, amount: 200, profit_rate: 0, trade_date: '2026-12-01' };
const readDb = { prepare: () => ({ all: async () => ({ results: [rows] }), bind: () => ({ all: async () => ({ results: [rows] }) }) }) };
const get = (path, headers = {}) => new Request('http://x' + path, { headers });

for (const path of ['/api/positions', '/api/trades', '/api/account']) {
  test(`GET ${path} needs the API token`, async () => {
    assert.equal((await worker.fetch(get(path), { DB: readDb, API_TOKEN: 'right' })).status, 403);
    assert.equal((await worker.fetch(get(path, { Authorization: 'Bearer wrong' }), { DB: readDb, API_TOKEN: 'right' })).status, 403);
    assert.equal((await worker.fetch(get(path, { Authorization: 'Bearer ' }), { DB: readDb })).status, 403); // no API_TOKEN set
  });
  test(`GET ${path} with the right token has no wildcard CORS header`, async () => {
    const res = await worker.fetch(get(path, { Authorization: 'Bearer right', Origin: 'https://evil.example' }), { DB: readDb, API_TOKEN: 'right' });
    assert.equal(res.status, 200);
    assert.equal(res.headers.get('Access-Control-Allow-Origin'), null);
    const body = await res.json();
    assert.ok(path === '/api/account' ? body.invested === 200 : (body.positions || body.trades).length === 1);
  });
}

test('the dashboard sends the token on the private reads', async () => {
  const { readFile } = await import('node:fs/promises');
  const html = await readFile(new URL('../static/index.html', import.meta.url), 'utf8');
  for (const path of ['/api/account', '/api/positions', '/api/trades']) assert.match(html, new RegExp(`'${path}': 1`));
  assert.match(html, /Authorization: 'Bearer ' \+ apiToken\(\)/);
  assert.doesNotMatch(html, /localStorage\.setItem\('apiToken'/);
});
