// What the store keeps: column names and types per table. Only these columns are ever written.
export const MAX_ROWS = 500; // rows per request; Market Studio's store.mjs sends at most this many
export const DATE = /^\d{8}$/;
export const CODE = /^[0-9A-Za-z.\-\/]{1,20}$/; // KR codes, overseas tickers such as BRK.B or BRK/B
// Field types: key fields must match; values that do not are stored as null.
export const check = {
  date: v => DATE.test(v),
  code: v => CODE.test(v),
  year: v => /^20\d\d$/.test(v),
  id: v => typeof v === 'string' && /^[a-z0-9-]{8,40}$/.test(v),
};
export const clean = {
  num: v => (typeof v === 'number' && Number.isFinite(v) ? v : null),
  text: v => (typeof v === 'string' && v.trim() ? v.trim().slice(0, 100) : null),
  time: v => (typeof v === 'string' && !Number.isNaN(Date.parse(v)) ? v.slice(0, 40) : null),
  fs: v => (v === 'CFS' || v === 'OFS' ? v : null),
  ymd: v => (DATE.test(v) ? v : null),
  side: v => (['buy', 'sell', 'replay'].includes(v) ? v : null),
  code: v => (CODE.test(v) ? v : null),
  note: v => (typeof v === 'string' && v.trim() ? v.trim().slice(0, 1000) : null),
};

export const TABLES = {
  quotes: {table: 'quotes_daily', key: {trade_date: 'date', code: 'code'},
    values: {price: 'num', change: 'num', volume: 'num', volume_ratio: 'num', ret_1w: 'num', ret_1m: 'num', rsi14: 'num', ma20_gap: 'num', ma60_gap: 'num', high100_gap: 'num', received_at: 'time'}},
  fundamentals: {table: 'fundamentals', key: {year: 'year', code: 'code'},
    values: {revenue: 'num', revenue_prev: 'num', operating_income: 'num', net_income: 'num', equity: 'num', fs: 'fs'}},
  sectors: {table: 'sectors', key: {code: 'code'}, values: {sector: 'text', updated_at: 'time'}},
  portfolio: {table: 'portfolio_daily', key: {date: 'date'},
    values: {total_krw: 'num', stocks_krw: 'num', products_krw: 'num', cash_krw: 'num', profit_krw: 'num', profit_rate: 'num', day_pl_krw: 'num'}},
  holdings: {table: 'holdings_daily', key: {date: 'date', code: 'code'},
    values: {market: 'text', name: 'text', value_krw: 'num', profit_krw: 'num', change: 'num', weight: 'num'}},
  // 매매일지: free text is capped at 1000 characters; the Worker refuses rows without a valid date or side.
  journal: {table: 'journal', key: {id: 'id'},
    values: {date: 'ymd', code: 'code', name: 'text', side: 'side', price: 'num', qty: 'num', reason: 'note', tags: 'text', memo: 'note', created_at: 'time', updated_at: 'time'}},
};
