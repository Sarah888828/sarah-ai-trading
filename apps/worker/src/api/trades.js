function json(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'Access-Control-Allow-Origin': '*' },
  });
}

export async function handleApiTrades(request, env, ctx) {
  try {
    const { results } = await env.DB.prepare(
      'SELECT t.trade_type, t.stock_code, s.stock_name, t.price, t.quantity, (t.price * t.quantity) AS amount, t.profit_rate, t.traded_at FROM trade_logs t JOIN stocks s ON s.stock_code = t.stock_code ORDER BY t.traded_at DESC LIMIT 50'
    ).all();
    const trades = (results || []).map(r => ({
      type: r.trade_type,
      stock_code: r.stock_code,
      stock_name: r.stock_name || r.stock_code,
      price: r.price,
      quantity: r.quantity,
      amount: r.amount,
      profit_rate: r.profit_rate,
      date: r.traded_at ? r.traded_at.substring(0, 16).replace('T', ' ') : '',
    }));
    return json({ trades, count: trades.length });
  } catch (e) {
    console.error("Trades database query failed:", e);
    return json({ error: "Trades database query failed" }, 500);
  }
}

export async function handleApiTradesPost(request, env, ctx) {
  try {
    const body = await request.json();
    if (!body.stock_code) return json({ error: 'stock_code required' }, 400);
    await env.DB.batch([
      env.DB.prepare('INSERT OR IGNORE INTO stocks (stock_code, stock_name) VALUES (?, ?)')
        .bind(body.stock_code, body.stock_name || body.stock_code),
      env.DB.prepare('INSERT INTO trade_logs (trade_type, stock_code, price, quantity, profit_rate) VALUES (?, ?, ?, ?, ?)')
        .bind(body.trade_type, body.stock_code, body.price, body.quantity, body.profit_rate ?? null),
    ]);
    return json({ accepted: true });
  } catch (e) {
    console.error('Trade write failed:', e);
    return json({ error: 'Trade write failed' }, 500);
  }
}