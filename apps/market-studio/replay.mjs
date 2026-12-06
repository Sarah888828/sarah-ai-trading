// 차트 복기(연습 모드). Pure; no orders, no network. Only bars up to `cursor` are ever handed out, and every indicator
// is computed from that visible slice, so a future bar cannot leak into the screen.
// Rules: you decide at a bar's close; the trade fills at the NEXT bar's open, then that bar is revealed.

// Bars after the latest corporate action are kept: a one-day move beyond ±30% (the KRX daily limit) means a split,
// merger or similar break in an unadjusted series, and a replay across it would show a fake jump.
export function cutAtBreak(bars) {
  for (let i = bars.length - 1; i > 0; i--) {
    const prev = bars[i - 1].close, gap = Math.max(Math.abs(bars[i].open / prev - 1), Math.abs(bars[i].close / prev - 1));
    if (gap > 0.3) return {bars: bars.slice(i), cut: {date: bars[i].date, removed: i}};
  }
  return {bars, cut: null};
}

// Simple moving average over the given (visible) bars; null until n closes exist.
export function sma(bars, n) {
  let sum = 0;
  return bars.map((b, i) => { sum += b.close; if (i >= n) sum -= bars[i - n].close; return i >= n - 1 ? sum / n : null; });
}

// A start leaves `history` bars before it and `steps` bars after it. rng() in [0, 1).
export function randomStart(length, rng = Math.random, {history = 60, steps = 40} = {}) {
  const lo = history - 1, hi = length - 1 - steps;
  if (hi < lo) return null;
  return lo + Math.floor(rng() * (hi - lo + 1));
}

export function createReplay(bars, start, steps = 40) {
  if (!(start >= 0 && start < bars.length - 1)) throw new Error('시작 시점이 데이터 범위를 벗어났습니다.');
  return {bars, start, end: Math.min(bars.length - 1, start + steps), cursor: start, holding: false, entry: null, equity: 1, base: 1, log: []};
}
// What the screen may see.
export const visible = st => st.bars.slice(0, st.cursor + 1);
export const done = st => st.cursor >= st.end;

// action: 'buy' | 'sell' | 'hold'. Buying while holding or selling while flat counts as 관망.
export function step(st, action) {
  if (done(st)) return st;
  const next = st.bars[st.cursor + 1], s = {...st, log: [...st.log]};
  let did = 'hold';
  if (action === 'buy' && !s.holding) { s.holding = true; s.entry = next.open; s.base = s.equity; did = 'buy'; }
  else if (action === 'sell' && s.holding) { s.equity = s.base * next.open / s.entry; s.holding = false; s.entry = null; did = 'sell'; }
  s.cursor++;
  if (s.holding) s.equity = s.base * next.close / s.entry;
  s.log.push({date: next.date, decidedOn: st.bars[st.cursor].date, action, did, price: did === 'hold' ? null : next.open, equity: s.equity});
  return s;
}

// Results once done: virtual return vs simply holding from the first fill (next bar's open) to the last close.
export function result(st) {
  const first = st.bars[st.start + 1], last = st.bars[st.cursor];
  const trades = st.log.filter(l => l.did !== 'hold').length;
  return {virtual: (st.equity - 1) * 100, hold: (last.close / first.open - 1) * 100, trades, from: st.bars[st.start].date, to: last.date, steps: st.cursor - st.start};
}
