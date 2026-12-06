// 매매일지 (personal, no sharing): entry checks, search and summaries. Pure; shared by server.mjs, the view and tests.
// Rows use the store's column names. side 'replay' is a practice result: price = 가상 수익률(%), qty = 같은 기간 보유 수익률(%).
// No account number is ever part of an entry.

export const TAGS = ['계획대로', '조급함', '욕심', '두려움', '추격 매수', '손절 늦음', '익절 빠름', '물타기', '근거 부족', '뉴스 반응'];
const FIELDS = ['id', 'date', 'code', 'name', 'side', 'price', 'qty', 'reason', 'tags', 'memo', 'created_at', 'updated_at'];
const text = (v, max) => typeof v === 'string' && v.trim() ? v.trim().slice(0, max) : null;
const num = v => { const n = typeof v === 'number' ? v : Number(String(v ?? '').replaceAll(',', '')); return v !== null && v !== '' && Number.isFinite(n) ? n : null; };

export const newId = (rand = () => Math.random()) => Array.from({length: 4}, () => Math.floor(rand() * 0x10000).toString(16).padStart(4, '0')).join('') + '-' + Date.now().toString(36);

// Input from the form (or a replay) → a stored row, or an Error with a Korean message.
export function normalizeEntry(input, now = new Date(), id = newId()) {
  const date = String(input.date ?? '').replaceAll('-', '');
  if (!/^\d{8}$/.test(date)) throw new Error('날짜를 YYYY-MM-DD로 넣어 주세요.');
  const side = input.side;
  if (!['buy', 'sell', 'replay'].includes(side)) throw new Error('매수·매도를 골라 주세요.');
  const code = text(input.code, 20), price = num(input.price), qty = num(input.qty);
  if (code && !/^[0-9A-Za-z.\-\/]{1,20}$/.test(code)) throw new Error('종목코드 형식이 맞지 않습니다.');
  if (side !== 'replay' && !(price > 0 && qty > 0)) throw new Error('가격과 수량은 0보다 커야 합니다.');
  const tags = (Array.isArray(input.tags) ? input.tags : String(input.tags ?? '').split(',')).map(t => String(t).trim()).filter(Boolean);
  const at = now.toISOString();
  const existing = typeof input.id === 'string' && /^[a-z0-9-]{8,40}$/.test(input.id);
  return {id: existing ? input.id : id, date, code, name: text(input.name, 100), side, price, qty, reason: text(input.reason, 1000),
    tags: [...new Set(tags)].join(',').slice(0, 100) || null, memo: text(input.memo, 1000), created_at: existing && input.created_at ? String(input.created_at) : at, updated_at: at};
}
export const pick = row => Object.fromEntries(FIELDS.map(f => [f, row[f] ?? null]));

// Search: words must all appear in name/code/reason/tags/memo; from/to are YYYYMMDD; side filters one kind.
export function filterEntries(rows, {q = '', from = '', to = '', side = ''} = {}) {
  const words = String(q).toLowerCase().split(/\s+/).filter(Boolean);
  return rows.filter(r => (!from || r.date >= from) && (!to || r.date <= to) && (!side || r.side === side)
    && words.every(w => [r.name, r.code, r.reason, r.tags, r.memo].some(v => String(v ?? '').toLowerCase().includes(w))))
    .sort((a, b) => b.date.localeCompare(a.date) || String(b.created_at).localeCompare(String(a.created_at)));
}

// Average-cost P&L per stock over the rows given (already filtered by period): each sell realises
// (sell price − average buy price) × qty and counts as a win when that is positive. A sell beyond the bought
// quantity in the period is counted as `unmatched` and left out of P&L.
export function summarize(rows) {
  const byCode = new Map();
  const real = rows.filter(r => r.side === 'buy' || r.side === 'sell').sort((a, b) => a.date.localeCompare(b.date) || String(a.created_at).localeCompare(String(b.created_at)));
  for (const r of real) {
    const key = r.code || r.name || '(종목 없음)';
    const s = byCode.get(key) || {code: r.code, name: r.name, buys: 0, sells: 0, wins: 0, losses: 0, realized: 0, unmatched: 0, qty: 0, cost: 0};
    byCode.set(key, s);
    if (r.name) s.name = r.name;
    if (r.side === 'buy') { s.buys++; s.qty += r.qty; s.cost += r.qty * r.price; continue; }
    s.sells++;
    const matched = Math.min(r.qty, s.qty);
    if (matched <= 0) { s.unmatched++; continue; }
    const avg = s.cost / s.qty, pl = (r.price - avg) * matched;
    s.realized += pl; s.cost -= avg * matched; s.qty -= matched;
    if (pl > 0) s.wins++; else if (pl < 0) s.losses++;
    if (matched < r.qty) s.unmatched++;
  }
  const stocks = [...byCode.values()].map(({cost, ...s}) => ({...s, holdingQty: s.qty, winRate: s.wins + s.losses ? s.wins / (s.wins + s.losses) * 100 : null}))
    .map(({qty, ...s}) => s).sort((a, b) => b.realized - a.realized);
  const wins = stocks.reduce((n, s) => n + s.wins, 0), losses = stocks.reduce((n, s) => n + s.losses, 0);
  const replays = rows.filter(r => r.side === 'replay' && Number.isFinite(r.price) && Number.isFinite(r.qty));
  return {stocks, total: {trades: real.length, wins, losses, winRate: wins + losses ? wins / (wins + losses) * 100 : null, realized: stocks.reduce((n, s) => n + s.realized, 0), unmatched: stocks.reduce((n, s) => n + s.unmatched, 0)},
    replay: {count: replays.length, beatHold: replays.filter(r => r.price > r.qty).length, avgVirtual: replays.length ? replays.reduce((n, r) => n + r.price, 0) / replays.length : null}};
}
