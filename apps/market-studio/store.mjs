// Client for the market-studio-store Worker (apps/store): daily history kept in D1.
// Used only when STORE_URL and STORE_TOKEN are set. Every failure is caught and kept as a status line,
// so a missing or broken store never stops the screen. The token stays on this server.
export const MAX_ROWS = 500; // the Worker's per-request row cap (apps/store/src/index.js)

export function createStoreClient({url, token, mock = false, fetchImpl = globalThis.fetch}) {
  if (!url || !token) return null;
  // MOCK data is fake; it may only go to a local store (wrangler dev), never the deployed one.
  if (mock && !/^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?(\/|$)/.test(url)) return null;
  const base = url.replace(/\/+$/, '');
  const status = {lastWrite: null};
  async function request(method, path, body) {
    const res = await fetchImpl(base + path, {method, headers: {authorization: `Bearer ${token}`, ...(body ? {'content-type': 'application/json'} : {})}, body: body ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout(10000)});
    if (!res.ok) throw new Error(`저장소 응답 HTTP ${res.status}`);
    return res.json();
  }
  // Writes never throw: the outcome is kept for the status line. bodies: one JSON body per request.
  async function write(path, bodies) {
    try {
      for (const body of bodies) await request('POST', path, body);
      status.lastWrite = {ok: true, path, at: new Date().toISOString()};
      return true;
    } catch (error) {
      status.lastWrite = {ok: false, path, at: new Date().toISOString(), error: error.name === 'TimeoutError' ? '저장소 응답 없음' : error.message};
      return false;
    }
  }
  return {
    status,
    read: path => request('GET', path),
    // Throws on failure (the journal shows where it saved).
    send: (method, path, body) => request(method, path, body),
    portfolio: payload => write('/v1/portfolio', [payload]),
    // Row lists go out MAX_ROWS at a time.
    rows: (path, rows) => write(path, Array.from({length: Math.ceil(rows.length / MAX_ROWS)}, (_, i) => ({rows: rows.slice(i * MAX_ROWS, (i + 1) * MAX_ROWS)}))),
  };
}

// For the update-*.mjs scripts: send rows when the root .env has STORE_URL and STORE_TOKEN, and say how it went.
export async function sendFromScript(path, rows) {
  const store = createStoreClient({url: process.env.STORE_URL, token: process.env.STORE_TOKEN});
  if (!store) return;
  const ok = await store.rows(path, rows);
  console.log(ok ? `저장소에 ${rows.length}행을 보냈습니다.` : `저장소 전송 실패(${store.status.lastWrite.error}). 파일은 저장되었습니다.`);
}

// Collects rows and sends them `size` at a time; a partial batch goes out `wait` ms after the last row.
export function createBatcher(send, size = 200, wait = 30000) {
  let rows = [], timer = null;
  const flush = () => { clearTimeout(timer); timer = null; const out = rows; rows = []; return out.length ? send(out) : Promise.resolve(); };
  return {
    add(row) {
      rows.push(row);
      if (rows.length >= size) flush();
      else timer ??= setTimeout(flush, wait);
    },
    flush,
  };
}

// One snapshot entry (metrics.mjs) as a quotes_daily row; null without a trade date (it is part of the key).
export function quoteRow(code, e) {
  if (!e.tradeDate) return null;
  return {trade_date: e.tradeDate, code, price: e.price, change: e.change, volume: e.volume, volume_ratio: e.volumeRatio, ret_1w: e.return5, ret_1m: e.return20,
    rsi14: e.rsi14, ma20_gap: e.vsMa20, ma60_gap: e.vsMa60, high100_gap: e.fromHigh100, received_at: e.receivedAt};
}

// Totals and per-stock values only. Account labels are dropped; a stock held in two accounts becomes one row.
export function portfolioPayload(data, date) {
  const t = data.totals, byCode = new Map();
  for (const h of data.holdings) {
    if (!h.code) continue;
    const row = byCode.get(h.code) ?? {market: h.market, code: h.code, name: h.name, value_krw: 0, profit_krw: 0, change: h.change, weight: 0};
    row.value_krw += h.valueKRW || 0;
    row.profit_krw += h.profitKRW || 0;
    row.weight += h.weight || 0;
    byCode.set(h.code, row);
  }
  return {date, total_krw: t.totalKRW, stocks_krw: t.stocksKRW, products_krw: t.productsKRW, cash_krw: t.cashKRW, profit_krw: t.profitKRW, profit_rate: t.profitRate, day_pl_krw: t.dayProfitKRW, holdings: [...byCode.values()]};
}
