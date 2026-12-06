import test from 'node:test';
import assert from 'node:assert/strict';
import { timingSafeEqual } from 'node:crypto';
import { readFileSync } from 'node:fs';
import worker from '../src/index.js';
import { MAX_ROWS } from '../src/tables.js';

// Workers provide crypto.subtle.timingSafeEqual; Node does not.
crypto.subtle.timingSafeEqual ??= (a, b) => timingSafeEqual(a, b);

// Records every statement that would run: SQL text and bound values.
function fakeDb(results = []) {
  const batches = [];
  return {
    batches,
    ran: [],
    prepare(sql) { const db = this; return { all: async () => ({ results }), bind: (...args) => ({ sql, args, all: async () => ({ results }), run: async () => { db.ran.push({ sql, args }); } }) }; },
    batch: async stmts => { batches.push(stmts); },
  };
}
const env = (db = fakeDb()) => ({ DB: db, STORE_TOKEN: 'right' });
const call = (path, { method = 'GET', token = 'right', body } = {}) => worker.fetch(new Request('http://x' + path, {
  method, headers: { ...(token ? { Authorization: `Bearer ${token}` } : {}), 'Content-Type': 'application/json' }, body: body && JSON.stringify(body),
}), env.db ?? env());

test('every path needs the token: none, wrong or unset is 401, and no CORS header', async () => {
  for (const [path, method] of [['/v1/portfolio/history', 'GET'], ['/v1/quotes', 'POST'], ['/', 'GET'], ['/v1/quotes', 'OPTIONS']]) {
    for (const token of [null, 'wrong']) {
      const res = await call(path, { method, token, body: method === 'POST' ? { rows: [] } : undefined });
      assert.equal(res.status, 401, `${method} ${path} ${token}`);
      assert.equal(res.headers.get('Access-Control-Allow-Origin'), null);
    }
  }
  const unset = await worker.fetch(new Request('http://x/v1/portfolio/history', { headers: { Authorization: 'Bearer ' } }), { DB: fakeDb() });
  assert.equal(unset.status, 401);
});

test('quotes are upserted in one D1 batch and the row cap is enforced', async () => {
  const db = fakeDb();
  const rows = [{ trade_date: '20261127', code: '005930', price: 71000, change: 1.2, rsi14: 55 }, { trade_date: '20261127', code: '000660', price: 'bad' }];
  const res = await worker.fetch(new Request('http://x/v1/quotes', { method: 'POST', headers: { Authorization: 'Bearer right' }, body: JSON.stringify({ rows }) }), env(db));
  assert.equal(res.status, 200);
  assert.equal(db.batches.length, 1);
  const [first, second] = db.batches[0];
  assert.match(first.sql, /^INSERT INTO quotes_daily .* ON CONFLICT\(trade_date, code\) DO UPDATE SET price = excluded\.price/);
  assert.deepEqual(first.args.slice(0, 4), ['20261127', '005930', 71000, 1.2]);
  assert.equal(second.args[2], null); // a non-number value is stored as null
  const tooMany = await worker.fetch(new Request('http://x/v1/quotes', { method: 'POST', headers: { Authorization: 'Bearer right' }, body: JSON.stringify({ rows: Array(MAX_ROWS + 1).fill(rows[0]) }) }), env(db));
  assert.equal(tooMany.status, 400);
  const badKey = await worker.fetch(new Request('http://x/v1/quotes', { method: 'POST', headers: { Authorization: 'Bearer right' }, body: JSON.stringify({ rows: [{ code: '005930' }] }) }), env(db));
  assert.equal(badKey.status, 400);
  assert.equal(db.batches.length, 1);
});

test('an account number or key sent along is never stored', async () => {
  const db = fakeDb();
  const secret = '12345678901';
  const body = { date: '20261129', total_krw: 1e8, acct_no: secret, account: '••••8901', token: 'tok-xyz',
    holdings: [{ code: '005930', name: '삼성전자', value_krw: 5e7, acct_no: secret, account: '••••8901', appkey: 'tok-xyz' }] };
  const res = await worker.fetch(new Request('http://x/v1/portfolio', { method: 'POST', headers: { Authorization: 'Bearer right' }, body: JSON.stringify(body) }), env(db));
  assert.equal(res.status, 200);
  const written = JSON.stringify(db.batches);
  for (const value of [secret, '8901', 'tok-xyz', 'acct', 'account', 'appkey']) assert.ok(!written.includes(value), value);
  assert.match(db.batches[0][1].sql, /^DELETE FROM holdings_daily WHERE date = \?/); // the day's holdings are replaced
  const schema = readFileSync(new URL('../migrations/0001_create_store_tables.sql', import.meta.url), 'utf8').replace(/--.*$/gm, '');
  assert.doesNotMatch(schema, /acct|account|token|app_?key|secret/i);
});

test('history reads the last N days in date order', async () => {
  const db = fakeDb([{ date: '20261128', total_krw: 1 }]);
  const res = await worker.fetch(new Request('http://x/v1/portfolio/history?days=30', { headers: { Authorization: 'Bearer right' } }), env(db));
  assert.deepEqual(await res.json(), { rows: [{ date: '20261128', total_krw: 1 }] });
  const bad = await worker.fetch(new Request('http://x/v1/quotes?code=%27', { headers: { Authorization: 'Bearer right' } }), env(db));
  assert.equal(bad.status, 400);
});

test('journal rows keep only the listed columns, need a date and side, and can be deleted by id', async () => {
  const db = fakeDb([{ id: 'abcd1234-0001', date: '20261204', side: 'buy' }]);
  const post = body => worker.fetch(new Request('http://x/v1/journal', { method: 'POST', headers: { Authorization: 'Bearer right' }, body: JSON.stringify(body) }), env(db));
  const row = { id: 'abcd1234-0001', date: '20261204', code: '005930', name: '삼성전자', side: 'buy', price: 71000, qty: 10, reason: '이유'.repeat(600), tags: '조급함', memo: null, account: '1234-5678', created_at: '2026-12-06T08:00:00Z' };
  assert.equal((await post({ rows: [row] })).status, 200);
  const stmt = db.batches[0][0];
  assert.match(stmt.sql, /^INSERT INTO journal \(id, date, code, name, side, price, qty, reason, tags, memo, created_at, updated_at\)/);
  assert.ok(!stmt.args.includes('1234-5678')); // an unknown field (an account number) is never written
  assert.equal(stmt.args[7].length, 1000); // long text is capped
  assert.equal((await post({ rows: [{ ...row, side: 'short' }] })).status, 400);
  assert.equal((await post({ rows: [{ ...row, date: '2026-12-04' }] })).status, 400);
  assert.equal((await post({ rows: [{ ...row, id: 'BAD ID' }] })).status, 400);
  const list = await worker.fetch(new Request('http://x/v1/journal', { headers: { Authorization: 'Bearer right' } }), env(db));
  assert.deepEqual((await list.json()).rows.map(r => r.id), ['abcd1234-0001']);
  const del = await worker.fetch(new Request('http://x/v1/journal?id=abcd1234-0001', { method: 'DELETE', headers: { Authorization: 'Bearer right' } }), env(db));
  assert.equal(del.status, 200);
  assert.deepEqual(db.ran.at(-1).args, ['abcd1234-0001']);
  assert.equal((await worker.fetch(new Request('http://x/v1/journal', { method: 'DELETE' }), env(db))).status, 401);
});

test('the journal migration has no account, key or token column', () => {
  const sql = readFileSync(new URL('../migrations/0002_create_journal.sql', import.meta.url), 'utf8');
  assert.doesNotMatch(sql.replace(/--.*$/gm, ''), /account|acct|app_?key|api_?key|token|secret/i);
});
