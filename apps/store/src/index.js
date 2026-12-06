// market-studio-store: Market Studio's daily history in D1 (market-studio-db). API only, no static pages.
// Every path needs `Authorization: Bearer <STORE_TOKEN>`; no CORS headers, so browsers on other sites cannot read it.
// Only the columns listed in TABLES are stored. Unknown fields (an account number, a key) are dropped, never written.
import { bearerMatches } from '../../worker/src/auth.js';
import { MAX_ROWS, TABLES, CODE, check, clean } from './tables.js';

const MAX_BODY = 1_000_000;

const json = (body, status = 200) => new Response(JSON.stringify(body), {status, headers: {'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store'}});
class BadRequest extends Error {}

// Values in column order, or a BadRequest when a key field is missing or malformed.
function rowValues(spec, row, index) {
  if (!row || typeof row !== 'object') throw new BadRequest(`rows[${index}] is not an object`);
  for (const [col, type] of Object.entries(spec.key)) if (!check[type](row[col])) throw new BadRequest(`rows[${index}].${col} is invalid`);
  return [...Object.keys(spec.key).map(c => row[c]), ...Object.entries(spec.values).map(([c, type]) => clean[type](row[c]))];
}
function upsert(db, spec) {
  const keys = Object.keys(spec.key), cols = [...keys, ...Object.keys(spec.values)];
  const sql = `INSERT INTO ${spec.table} (${cols.join(', ')}) VALUES (${cols.map(() => '?').join(', ')}) ON CONFLICT(${keys.join(', ')}) DO UPDATE SET ${Object.keys(spec.values).map(c => `${c} = excluded.${c}`).join(', ')}`;
  return db.prepare(sql);
}
function rowList(body) {
  if (!Array.isArray(body.rows)) throw new BadRequest('rows must be an array');
  if (body.rows.length > MAX_ROWS) throw new BadRequest(`at most ${MAX_ROWS} rows per request`);
  return body.rows;
}

async function readBody(request) {
  const text = await request.text();
  if (text.length > MAX_BODY) throw new BadRequest('body too large');
  try { return JSON.parse(text); } catch { throw new BadRequest('body is not JSON'); }
}

async function writeRows(env, name, rows) {
  const spec = TABLES[name], stmt = upsert(env.DB, spec);
  const statements = rows.map((row, i) => stmt.bind(...rowValues(spec, row, i)));
  if (statements.length) await env.DB.batch(statements);
  return json({ok: true, rows: statements.length});
}

// Today's totals plus its holdings; the day's holdings are replaced so a sold stock does not linger.
async function writePortfolio(env, body) {
  const holdings = Array.isArray(body.holdings) ? body.holdings : [];
  if (holdings.length > MAX_ROWS) throw new BadRequest(`at most ${MAX_ROWS} holdings per request`);
  const total = rowValues(TABLES.portfolio, body, 0);
  const hold = upsert(env.DB, TABLES.holdings);
  await env.DB.batch([
    upsert(env.DB, TABLES.portfolio).bind(...total),
    env.DB.prepare('DELETE FROM holdings_daily WHERE date = ?').bind(body.date),
    ...holdings.map((h, i) => hold.bind(...rowValues(TABLES.holdings, {...h, date: body.date}, i))),
  ]);
  return json({ok: true, holdings: holdings.length});
}

const days = (url, fallback) => Math.min(3650, Math.max(1, Math.floor(Number(url.searchParams.get('days'))) || fallback));

export default {
  async fetch(request, env) {
    if (!bearerMatches(request, env.STORE_TOKEN)) return json({error: 'Unauthorized'}, 401);
    const url = new URL(request.url), route = `${request.method} ${url.pathname}`;
    try {
      if (route === 'POST /v1/quotes') return await writeRows(env, 'quotes', rowList(await readBody(request)));
      if (route === 'POST /v1/fundamentals') return await writeRows(env, 'fundamentals', rowList(await readBody(request)));
      if (route === 'POST /v1/sectors') {
        const at = new Date().toISOString();
        return await writeRows(env, 'sectors', rowList(await readBody(request)).map(r => ({...r, updated_at: at})));
      }
      if (route === 'POST /v1/portfolio') return await writePortfolio(env, await readBody(request));
      if (route === 'GET /v1/portfolio/history') {
        const {results} = await env.DB.prepare('SELECT * FROM (SELECT * FROM portfolio_daily ORDER BY date DESC LIMIT ?) ORDER BY date').bind(days(url, 90)).all();
        return json({rows: results});
      }
      if (route === 'GET /v1/quotes') {
        const code = url.searchParams.get('code') || '';
        if (!CODE.test(code)) throw new BadRequest('code is invalid');
        const {results} = await env.DB.prepare('SELECT * FROM (SELECT * FROM quotes_daily WHERE code = ? ORDER BY trade_date DESC LIMIT ?) ORDER BY trade_date').bind(code, days(url, 60)).all();
        return json({rows: results});
      }
      if (route === 'GET /v1/journal') {
        const {results} = await env.DB.prepare('SELECT * FROM journal ORDER BY date DESC, created_at DESC LIMIT 5000').all();
        return json({rows: results});
      }
      if (route === 'POST /v1/journal') {
        const rows = rowList(await readBody(request));
        rows.forEach((r, i) => { if (!clean.ymd(r?.date) || !clean.side(r?.side)) throw new BadRequest(`rows[${i}] needs date and side`); });
        return await writeRows(env, 'journal', rows);
      }
      if (route === 'DELETE /v1/journal') {
        const id = url.searchParams.get('id') || '';
        if (!check.id(id)) throw new BadRequest('id is invalid');
        await env.DB.prepare('DELETE FROM journal WHERE id = ?').bind(id).run();
        return json({ok: true});
      }
      return json({error: 'Not found'}, 404);
    } catch (error) {
      if (error instanceof BadRequest) return json({error: error.message}, 400);
      return json({error: 'Store error'}, 500);
    }
  },
};
