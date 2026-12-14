// 일봉 백테스트 엔진 (전략 연구소). Pure: no network, no clock, no Math.random. Simulation only, never an order.
// Rules: a signal is decided at a bar's close from bars up to and including that bar; the trade fills at the NEXT
// bar's open. Long only, one position per symbol, whole shares, all available cash.
// Stop and target fill inside a bar: at the stop/target price, or at the open when the bar gaps past it. If one bar
// touches both, the stop is assumed first (the worse case).

// fee: 매수·매도 수수료율, tax: 매도 거래세율, slip: 체결가 불리하게 미끄러지는 비율(매수는 위, 매도는 아래).
export const DEFAULT_COSTS = {fee: 0.00015, tax: 0.002, slip: 0.0005};
// 2026년 국내 주식 매도 거래세(농특세 포함) 0.20%, 국내 ETF·ETN은 거래세 없음. Settings can override both.
export const taxFor = kind => kind === 'ETF' || kind === 'ETN' ? 0 : 0.002;

// ---------- indicators (index i uses bars 0..i only) ----------
export function smaOf(values, n) {
  let sum = 0;
  return values.map((v, i) => { sum += v; if (i >= n) sum -= values[i - n]; return i >= n - 1 ? sum / n : null; });
}
// Wilder RSI.
export function rsiOf(closes, n) {
  const out = closes.map(() => null);
  let gain = 0, loss = 0;
  for (let i = 1; i < closes.length; i++) {
    const d = closes[i] - closes[i - 1], g = Math.max(d, 0), l = Math.max(-d, 0);
    if (i <= n) { gain += g; loss += l; if (i === n) { gain /= n; loss /= n; } else continue; }
    else { gain = (gain * (n - 1) + g) / n; loss = (loss * (n - 1) + l) / n; }
    out[i] = loss === 0 ? 100 : 100 - 100 / (1 + gain / loss);
  }
  return out;
}
export function stdevOf(values, n) {
  const mean = smaOf(values, n);
  return values.map((_, i) => {
    if (mean[i] === null) return null;
    let s = 0;
    for (let j = i - n + 1; j <= i; j++) s += (values[j] - mean[i]) ** 2;
    return Math.sqrt(s / n);
  });
}
// Highest/lowest of the n bars BEFORE i (today excluded), so "close above the 20-day high" is a real breakout.
export function priorExtreme(values, n, pick) {
  return values.map((_, i) => i < n ? null : pick(...values.slice(i - n, i)));
}

// A prepared symbol: bars plus an indicator memo, so a population of strategies shares one RSI(14) array.
export function prepare(bars, extra = {}) {
  const ctx = {bars, close: bars.map(b => b.close), high: bars.map(b => b.high), low: bars.map(b => b.low), volume: bars.map(b => b.volume || 0), memo: new Map(), ...extra};
  ctx.ind = (key, make) => { if (!ctx.memo.has(key)) ctx.memo.set(key, make()); return ctx.memo.get(key); };
  return ctx;
}
const sma = (ctx, src, n) => ctx.ind(`sma:${src}:${n}`, () => smaOf(ctx[src], n));
const rsi = (ctx, n) => ctx.ind(`rsi:${n}`, () => rsiOf(ctx.close, n));
const sd = (ctx, n) => ctx.ind(`sd:${n}`, () => stdevOf(ctx.close, n));
const hh = (ctx, n) => ctx.ind(`hh:${n}`, () => priorExtreme(ctx.high, n, Math.max));
const ll = (ctx, n) => ctx.ind(`ll:${n}`, () => priorExtreme(ctx.low, n, Math.min));
// Bollinger band (n days, k standard deviations), %b = where the close sits in the band (0 = lower, 1 = upper),
// bandwidth = (upper − lower) ÷ middle.
const band = (ctx, n, k) => ctx.ind(`bb:${n}:${k}`, () => {
  const m = sma(ctx, 'close', n), s = sd(ctx, n);
  const up = m.map((v, i) => ok(v) ? v + k * s[i] : null), lo = m.map((v, i) => ok(v) ? v - k * s[i] : null);
  return {mid: m, up, lo, pb: ctx.close.map((c, i) => ok(m[i]) && up[i] > lo[i] ? (c - lo[i]) / (up[i] - lo[i]) : null), bw: m.map((v, i) => ok(v) && v > 0 ? (up[i] - lo[i]) / v : null)};
});
// Money Flow Index: typical price × volume, split into up and down days, over n days (bars up to i only).
export function mfiOf(high, low, close, volume, n) {
  const tp = close.map((c, i) => (high[i] + low[i] + c) / 3), out = close.map(() => null);
  for (let i = n; i < close.length; i++) {
    let pos = 0, neg = 0;
    for (let j = i - n + 1; j <= i; j++) { const f = tp[j] * volume[j]; if (tp[j] > tp[j - 1]) pos += f; else if (tp[j] < tp[j - 1]) neg += f; }
    out[i] = neg === 0 ? (pos === 0 ? 50 : 100) : 100 - 100 / (1 + pos / neg);
  }
  return out;
}
const mfi = (ctx, n) => ctx.ind(`mfi:${n}`, () => mfiOf(ctx.high, ctx.low, ctx.close, ctx.volume, n));

// 스퀴즈 돌파 scan. A squeeze day is a day whose bandwidth is the lowest of the last `win` days (today included). For
// `wait` days after the latest squeeze day, a close above the upper band is a buy. If a close fell below the lower band
// between the squeeze and that buy, the buy is tagged 헤드페이크 (the first break went the other way).
function squeezeScan(ctx, p) {
  return ctx.ind(`sq:${p.n}:${p.k}:${p.win}:${p.wait}`, () => {
    const b = band(ctx, p.n, p.k), low = priorExtreme(b.bw.map(v => v ?? Infinity), p.win - 1, Math.min);
    const entry = [], tag = [];
    let sq = -Infinity, broke = false;
    for (let i = 0; i < ctx.close.length; i++) {
      if (ok(b.bw[i]) && ok(low[i]) && b.bw[i] <= low[i]) { sq = i; broke = false; }
      const armed = i - sq <= p.wait;
      if (armed && ok(b.lo[i]) && ctx.close[i] < b.lo[i]) broke = true;
      entry.push(armed && ok(b.up[i]) && ctx.close[i] > b.up[i]); tag.push(entry[i] && broke ? '헤드페이크' : null);
    }
    return {entry, tag};
  });
}
// W 바닥 scan, without looking ahead:
// - A swing low at bar a is a low that is the lowest of bars a−m..a+m; it is only known at bar a+m.
// - First low (a): outside the lower band, i.e. low[a] < lower band or the close's %b < 0.
// - Second low (b, a < b ≤ a + gap, the next confirmed swing low): low[b] ≤ low[a] × (1 + tol) (lower or about the
//   same) while the close's %b at b is above 0 (inside the band).
// - Trigger: from bar b+m, the first close above the highest high between a and b is a buy. The W is dropped if a
//   close falls below low[b] first, or after `gap` days without a breakout.
function wScan(ctx, p) {
  return ctx.ind(`w:${p.n}:${p.k}:${p.m}:${p.gap}:${p.tol}`, () => {
    const b = band(ctx, p.n, p.k), {low, high, close} = ctx, entry = close.map(() => false);
    let first = null, w = null;
    for (let i = 2 * p.m; i < close.length; i++) {
      const a = i - p.m; // candidate swing low, confirmed today
      let swing = ok(b.lo[a]);
      for (let j = a - p.m; j <= i && swing; j++) if (j !== a && low[j] < low[a]) swing = false;
      if (swing) {
        const outside = low[a] < b.lo[a] || b.pb[a] < 0;
        if (first && a - first.i <= p.gap && low[a] <= first.low * (1 + p.tol) && b.pb[a] > 0) {
          let top = -Infinity; for (let j = first.i; j <= a; j++) top = Math.max(top, high[j]);
          w = {top, floor: low[a], until: i + p.gap}; first = null;
        } else if (outside) first = {i: a, low: low[a]};
        else if (first && a - first.i > p.gap) first = null;
      }
      if (w && (close[i] < w.floor || i > w.until)) w = null;
      if (w && close[i] > w.top) { entry[i] = true; w = null; }
    }
    return entry;
  });
}

const avgVolBefore = (ctx, n) => ctx.ind(`vb:${n}`, () => { const a = smaOf(ctx.volume, n); return a.map((_, i) => i < n ? null : a[i - 1]); });
const ok = v => v !== null && v !== undefined;
const pctText = v => `${+(v * 100).toFixed(1)}%`;

// ---------- 재료 블록 ----------
// params: the allowed values of each parameter (mutation and perturbation move between them).
// entry/exit return a boolean per bar; exit is the 반대 신호 (null when the block has none).
export const BLOCKS = {
  maCross: {
    params: {fast: [5, 10, 20], slow: [20, 60, 120], mode: ['cross', 'above']},
    valid: p => p.fast < p.slow,
    entry(ctx, p) { const f = sma(ctx, 'close', p.fast), s = sma(ctx, 'close', p.slow); return f.map((v, i) => ok(v) && ok(s[i]) && v > s[i] && (p.mode === 'above' || (i > 0 && ok(f[i - 1]) && ok(s[i - 1]) && f[i - 1] <= s[i - 1]))); },
    exit(ctx, p) { const f = sma(ctx, 'close', p.fast), s = sma(ctx, 'close', p.slow); return f.map((v, i) => ok(v) && ok(s[i]) && v < s[i]); },
    text: p => p.mode === 'cross' ? `${p.fast}일 이동평균이 ${p.slow}일 이동평균을 아래에서 위로 뚫을 때` : `${p.fast}일 이동평균이 ${p.slow}일 이동평균 위에 있을 때`,
    exitText: p => `${p.fast}일 이동평균이 ${p.slow}일 이동평균 아래로 내려가면`,
  },
  rsiLow: {
    params: {n: [2, 5, 14], level: [10, 20, 30, 40]},
    entry(ctx, p) { return rsi(ctx, p.n).map(v => ok(v) && v < p.level); },
    exit(ctx, p) { return rsi(ctx, p.n).map(v => ok(v) && v > 100 - p.level); },
    text: p => `RSI(${p.n})가 ${p.level} 아래일 때(과매도)`,
    exitText: p => `RSI(${p.n})가 ${100 - p.level} 위로 오르면`,
  },
  rsiHigh: {
    params: {n: [5, 14], level: [50, 60, 70]},
    entry(ctx, p) { return rsi(ctx, p.n).map(v => ok(v) && v > p.level); },
    exit(ctx, p) { return rsi(ctx, p.n).map(v => ok(v) && v < p.level - 15); },
    text: p => `RSI(${p.n})가 ${p.level} 위일 때(강세)`,
    exitText: p => `RSI(${p.n})가 ${p.level - 15} 아래로 내려가면`,
  },
  bollLow: {
    params: {n: [10, 20, 40], k: [1.5, 2, 2.5]},
    entry(ctx, p) { const m = sma(ctx, 'close', p.n), s = sd(ctx, p.n); return ctx.close.map((c, i) => ok(m[i]) && c < m[i] - p.k * s[i]); },
    exit(ctx, p) { const m = sma(ctx, 'close', p.n); return ctx.close.map((c, i) => ok(m[i]) && c > m[i]); },
    text: p => `종가가 볼린저 밴드(${p.n}일, ${p.k}표준편차) 아래 선 밑일 때`,
    exitText: p => `종가가 ${p.n}일 이동평균(밴드 가운데) 위로 오르면`,
  },
  bollHigh: {
    params: {n: [10, 20, 40], k: [1.5, 2, 2.5]},
    entry(ctx, p) { const m = sma(ctx, 'close', p.n), s = sd(ctx, p.n); return ctx.close.map((c, i) => ok(m[i]) && c > m[i] + p.k * s[i]); },
    exit(ctx, p) { const m = sma(ctx, 'close', p.n); return ctx.close.map((c, i) => ok(m[i]) && c < m[i]); },
    text: p => `종가가 볼린저 밴드(${p.n}일, ${p.k}표준편차) 위 선을 넘을 때`,
    exitText: p => `종가가 ${p.n}일 이동평균(밴드 가운데) 아래로 내려가면`,
  },
  breakout: {
    params: {n: [10, 20, 55]},
    entry(ctx, p) { const h = hh(ctx, p.n); return ctx.close.map((c, i) => ok(h[i]) && c > h[i]); },
    exit(ctx, p) { const l = ll(ctx, Math.ceil(p.n / 2)); return ctx.close.map((c, i) => ok(l[i]) && c < l[i]); },
    text: p => `종가가 직전 ${p.n}거래일 최고가를 넘을 때(돌파)`,
    exitText: p => `종가가 직전 ${Math.ceil(p.n / 2)}거래일 최저가 아래로 내려가면`,
  },
  volume: {
    params: {m: [1.5, 2, 3]},
    entry(ctx, p) { const a = avgVolBefore(ctx, 20); return ctx.volume.map((v, i) => ok(a[i]) && a[i] > 0 && v > p.m * a[i]); },
    exit: null,
    text: p => `거래량이 직전 20일 평균의 ${p.m}배를 넘을 때`,
  },
  // 볼린저 밴드 매매법 세 가지 (존 볼린저 「볼린저 밴드 투자기법」). template: true keeps them out of the general
  // condition pool; the lab tests each one alone with its own exit (반대 신호), searching only its numbers.
  bbSqueeze: {
    template: true, params: {n: [10, 20, 30], k: [1.5, 2, 2.5], win: [60, 125, 250], wait: [10, 20, 40]}, book: {n: 20, k: 2, win: 125, wait: 20},
    entry(ctx, p) { return squeezeScan(ctx, p).entry; },
    tag(ctx, p) { return squeezeScan(ctx, p).tag; },
    exit(ctx, p) { const b = band(ctx, p.n, p.k); return ctx.close.map((c, i) => ok(b.mid[i]) && c < b.mid[i]); },
    text: p => `밴드폭(${p.n}일, ${p.k}표준편차)이 최근 ${p.win}거래일 중 가장 좁아진 뒤 ${p.wait}거래일 안에 종가가 위 밴드를 넘을 때(스퀴즈 돌파)`,
    exitText: p => `종가가 ${p.n}일 이동평균(중심선) 아래로 내려가면`,
  },
  bbTrend: {
    template: true, params: {n: [10, 20, 30], k: [1.5, 2, 2.5], pb: [0.7, 0.8, 0.9], mfiN: [10, 14, 20], mfi: [70, 80, 90]}, book: {n: 20, k: 2, pb: 0.8, mfiN: 14, mfi: 80},
    entry(ctx, p) { const b = band(ctx, p.n, p.k), f = mfi(ctx, p.mfiN); return b.pb.map((v, i) => ok(v) && ok(f[i]) && v > p.pb && f[i] > p.mfi); },
    exit(ctx, p) { const b = band(ctx, p.n, p.k), f = mfi(ctx, p.mfiN); return b.pb.map((v, i) => ok(v) && ok(f[i]) && v < 1 - p.pb && f[i] < 100 - p.mfi); },
    text: p => `%b(${p.n}일, ${p.k}표준편차)가 ${p.pb} 위이고 MFI(${p.mfiN})가 ${p.mfi} 위일 때(추세 추종)`,
    exitText: p => `%b가 ${+(1 - p.pb).toFixed(2)} 아래이고 MFI가 ${100 - p.mfi} 아래로 내려가면`,
  },
  bbW: {
    template: true, params: {n: [10, 20, 30], k: [1.5, 2, 2.5], m: [2, 3, 5], gap: [20, 40, 60], tol: [0.01, 0.03]}, book: {n: 20, k: 2, m: 3, gap: 40, tol: 0.03},
    entry(ctx, p) { return wScan(ctx, p); },
    exit(ctx, p) { const b = band(ctx, p.n, p.k); return ctx.close.map((c, i) => ok(b.mid[i]) && (ctx.high[i] >= b.up[i] || c < b.mid[i])); },
    text: p => `W 바닥: 첫 저점은 밴드(${p.n}일, ${p.k}표준편차) 밖, ${p.gap}거래일 안의 두 번째 저점은 더 낮거나 비슷(+${p.tol * 100}% 이내)하지만 밴드 안, 그 뒤 두 저점 사이 고점을 종가로 넘을 때(저점은 앞뒤 ${p.m}일 중 최저)`,
    exitText: p => `고가가 위 밴드에 닿거나 종가가 ${p.n}일 이동평균(중심선) 아래로 내려가면`,
  },
  trend: {
    params: {n: [20, 60, 120]},
    entry(ctx, p) { const m = sma(ctx, 'close', p.n); return ctx.close.map((c, i) => ok(m[i]) && c > m[i]); },
    exit(ctx, p) { const m = sma(ctx, 'close', p.n); return ctx.close.map((c, i) => ok(m[i]) && c < m[i]); },
    text: p => `종가가 ${p.n}일 이동평균 위일 때(상승 추세)`,
    exitText: p => `종가가 ${p.n}일 이동평균 아래로 내려가면`,
  },
};
// 청산 선택지. null = 쓰지 않음.
export const EXITS = {stop: [0.03, 0.05, 0.07, 0.1], target: [0.05, 0.1, 0.15, 0.2, 0.3], hold: [5, 10, 20, 40, 60]};

const blockKey = b => `${b.type}:${Object.keys(BLOCKS[b.type].params).map(k => b[k]).join(',')}`;
const signalOf = (ctx, s) => ctx.ind(`sig:${s.entries.map(blockKey).join('&')}`, () => {
  const parts = s.entries.map(b => ctx.ind(`e:${blockKey(b)}`, () => BLOCKS[b.type].entry(ctx, b)));
  return ctx.close.map((_, i) => parts.every(p => p[i]));
});
// A block's per-bar label for an entry (e.g. 헤드페이크), kept on the trade it opens.
const tagOf = (ctx, s) => s.entries.length === 1 && BLOCKS[s.entries[0].type].tag ? ctx.ind(`t:${blockKey(s.entries[0])}`, () => BLOCKS[s.entries[0].type].tag(ctx, s.entries[0])) : null;
// 반대 신호 = the first entry block that has one.
const oppositeBlock = s => s.entries.find(b => BLOCKS[b.type].exit);
const oppositeOf = (ctx, s) => { const b = oppositeBlock(s); return b ? ctx.ind(`x:${blockKey(b)}`, () => BLOCKS[b.type].exit(ctx, b)) : null; };

// ---------- simulation ----------
// Trades only inside bars[from..to]; indicators may use earlier bars (warm-up), never later ones.
// Returns equity per bar of the range (mark-to-market at the close) and closed trades; a position still open at `to`
// is sold at that close (with costs) and marked open: true.
export function simulate(ctx, s, {from = 0, to = ctx.bars.length - 1, capital = 10_000_000, costs = DEFAULT_COSTS} = {}) {
  const {bars} = ctx, {fee, tax, slip} = {...DEFAULT_COSTS, ...costs};
  const signal = signalOf(ctx, s), opposite = s.opposite ? oppositeOf(ctx, s) : null, tags = tagOf(ctx, s);
  let cash = capital, qty = 0, pos = null, buy = false, sell = null;
  const trades = [], equity = [];
  const close = (i, px, reason, open = false) => {
    const gross = qty * px, net = gross - gross * fee - gross * tax;
    cash += net;
    trades.push({code: ctx.code, entryDate: pos.date, exitDate: bars[i].date, entryPrice: pos.price, exitPrice: px, qty, pnl: net - pos.cost, ret: (net - pos.cost) / pos.cost, bars: i - pos.i + 1, reason, ...(open ? {open} : {}), ...(pos.tag ? {tag: pos.tag} : {})});
    qty = 0; pos = null;
  };
  for (let i = from; i <= to; i++) {
    const b = bars[i];
    if (buy) {
      const px = b.open * (1 + slip), n = Math.floor(cash / (px * (1 + fee)));
      if (n > 0) { const cost = n * px * (1 + fee); cash -= cost; qty = n; pos = {date: b.date, price: px, cost, i, tag: tags?.[i - 1] || null}; }
      buy = false;
    } else if (sell && qty) { close(i, b.open * (1 - slip), sell); }
    sell = null;
    if (qty && s.stop && b.low <= pos.price * (1 - s.stop)) close(i, Math.min(b.open, pos.price * (1 - s.stop)) * (1 - slip), '손절');
    else if (qty && s.target && b.high >= pos.price * (1 + s.target)) close(i, Math.max(b.open, pos.price * (1 + s.target)) * (1 - slip), '익절');
    if (qty) {
      if (s.hold && i - pos.i + 1 >= s.hold) sell = '보유일';
      else if (opposite && opposite[i]) sell = '반대 신호';
    } else if (i < to && signal[i]) buy = true;
    if (i === to && qty) close(i, b.close * (1 - slip), '구간 끝', true);
    equity.push({date: b.date, value: cash + qty * b.close});
  }
  return {equity, trades, capital};
}

// Several symbols: the capital is split evenly, each runs on its own; equity is the per-day sum.
// The series must share dates (alignSeries), so index i is the same day everywhere.
export function evaluate(ctxs, s, opts = {}) {
  const capital = opts.capital ?? 10_000_000, part = capital / ctxs.length;
  const runs = ctxs.map(ctx => simulate(ctx, s, {...opts, capital: part, costs: ctx.costs || opts.costs}));
  const equity = runs[0].equity.map((e, i) => ({date: e.date, value: runs.reduce((sum, r) => sum + r.equity[i].value, 0)}));
  const trades = runs.flatMap(r => r.trades).sort((a, b) => a.exitDate.localeCompare(b.exitDate) || a.code?.localeCompare(b.code));
  return {equity, trades, capital, metrics: metrics(equity, trades, capital)};
}

// 단순 보유: buy at the first open of the range, hold, sell at the last close, with the same costs and whole shares as a
// strategy. Several symbols split the capital evenly, like evaluate.
export function buyHoldRun(ctxs, {from = 0, to = ctxs[0].bars.length - 1, capital = 10_000_000, costs = DEFAULT_COSTS} = {}) {
  const part = capital / ctxs.length, trades = [];
  const runs = ctxs.map(ctx => {
    const {fee, tax, slip} = {...DEFAULT_COSTS, ...(ctx.costs || costs)}, bars = ctx.bars;
    const px = bars[from].open * (1 + slip), qty = Math.floor(part / (px * (1 + fee))), cost = qty * px * (1 + fee), cash = part - cost;
    const equity = [];
    for (let i = from; i <= to; i++) equity.push(i === to ? cash + qty * bars[i].close * (1 - slip) * (1 - fee - tax) : cash + qty * bars[i].close);
    const pnl = equity.at(-1) - part;
    trades.push({code: ctx.code, pnl, ret: cost ? pnl / cost : 0});
    return equity;
  });
  const equity = runs[0].map((_, i) => ({date: ctxs[0].bars[from + i].date, value: runs.reduce((a, r) => a + r[i], 0)}));
  return {equity, trades, capital, metrics: metrics(equity, trades, capital)};
}

// Keep only the days every symbol traded, so a basket's equity can be summed day by day.
export function alignSeries(list) {
  const common = list.map(x => new Set(x.bars.map(b => b.date))).reduce((a, b) => new Set([...a].filter(d => b.has(d))));
  return list.map(x => ({...x, bars: x.bars.filter(b => common.has(b.date))}));
}

// ---------- 지표 ----------
// 순이익, 최대 낙폭(%·원), 낙폭 대비 수익(순이익 ÷ 최대 낙폭 금액), 수익팩터, 샤프(일간, 연 252일, 무위험 0),
// 승률, 거래 수, 정체 기간(새 고점 사이 가장 긴 거래일 수).
export function metrics(equity, trades, capital) {
  const values = equity.map(e => e.value), last = values.at(-1) ?? capital, net = last - capital;
  let peak = capital, ddPct = 0, ddKRW = 0, stagnation = 0, since = 0;
  for (const v of values) {
    if (v > peak) { peak = v; since = 0; } else since++;
    stagnation = Math.max(stagnation, since);
    ddKRW = Math.max(ddKRW, peak - v); ddPct = Math.max(ddPct, (peak - v) / peak);
  }
  const rets = values.map((v, i) => (i ? v / values[i - 1] : v / capital) - 1);
  const mean = rets.reduce((a, b) => a + b, 0) / (rets.length || 1);
  const sdv = Math.sqrt(rets.reduce((a, b) => a + (b - mean) ** 2, 0) / (rets.length || 1));
  const gp = trades.filter(t => t.pnl > 0).reduce((a, t) => a + t.pnl, 0), gl = -trades.filter(t => t.pnl < 0).reduce((a, t) => a + t.pnl, 0);
  const cap = v => Math.max(-99, Math.min(99, v));
  return {
    net, netPct: net / capital, ddPct, ddKRW,
    retDD: ddKRW > 0 ? cap(net / ddKRW) : net > 0 ? 99 : 0,
    pf: gl > 0 ? cap(gp / gl) : gp > 0 ? 99 : 0,
    sharpe: sdv > 0 ? mean / sdv * Math.sqrt(252) : 0,
    winRate: trades.length ? trades.filter(t => t.pnl > 0).length / trades.length : 0,
    trades: trades.length, stagnation, days: values.length,
  };
}

// ---------- 사람이 읽는 규칙 ----------
export function describe(s) {
  const entry = s.entries.map(b => BLOCKS[b.type].text(b)).join(', 그리고 ');
  const exits = [];
  if (s.stop) exits.push(`매수가보다 ${pctText(s.stop)} 내리면 손절`);
  if (s.target) exits.push(`${pctText(s.target)} 오르면 익절`);
  if (s.hold) exits.push(`${s.hold}거래일 보유하면 다음 날 시가에 매도`);
  const ob = s.opposite && oppositeBlock(s);
  if (ob) exits.push(`${BLOCKS[ob.type].exitText(ob)} 다음 날 시가에 매도(반대 신호)`);
  return {entry: `${entry} → 다음 날 시가에 매수`, exit: exits.length > 1 ? `${exits.join(', ')} 중 먼저 오는 것` : exits[0] || '청산 규칙 없음'};
}
