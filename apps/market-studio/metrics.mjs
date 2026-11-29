// Per-stock numbers for the market tab and screener, from one quote and up to 100 daily bars.
// 52-week figures are not computed: only ~100 trading days are available, so highs are "100일 기준".
const average = list => list.length ? list.reduce((s, v) => s + v, 0) / list.length : null;
const percent = (a, b) => a !== null && b ? (a / b - 1) * 100 : null;

// Wilder RSI over `period` changes; null when there are not enough closes.
export function rsi(closes, period = 14) {
  if (closes.length <= period) return null;
  let gain = 0, loss = 0;
  for (let i = 1; i <= period; i++) {
    const d = closes[i] - closes[i - 1];
    if (d > 0) gain += d; else loss -= d;
  }
  gain /= period; loss /= period;
  for (let i = period + 1; i < closes.length; i++) {
    const d = closes[i] - closes[i - 1];
    gain = (gain * (period - 1) + Math.max(d, 0)) / period;
    loss = (loss * (period - 1) + Math.max(-d, 0)) / period;
  }
  return loss === 0 ? 100 : 100 - 100 / (1 + gain / loss);
}

// bars: ascending [{date, close, high, volume}]; quote: {price, change, volume}; today: YYYYMMDD (KST).
// tradeDate is the last daily bar's date: the day the quote belongs to (on a weekend, Friday's close).
export function stockMetrics(bars, quote, today) {
  const tradeDate = bars.filter(b => b.date <= today).at(-1)?.date ?? null;
  // The quote is the trade date's price, so that day's bar would be counted twice (also on a closed day).
  const past = bars.filter(b => b.date < (tradeDate ?? today));
  const closes = [...past.map(b => b.close), quote.price];
  const back = n => closes.length > n ? closes[closes.length - 1 - n] : null;
  const vols = past.slice(-20).map(b => b.volume).filter(v => v > 0);
  const avgVolume20 = vols.length === 20 ? average(vols) : null;
  const ma = n => closes.length >= n ? average(closes.slice(-n)) : null;
  const ma20 = ma(20), ma60 = ma(60);
  const previousHigh = Math.max(...past.slice(-99).map(b => b.high));
  const high100 = Math.max(quote.price, previousHigh);
  return {
    price: quote.price,
    change: quote.change,
    volume: quote.volume,
    volumeRatio: avgVolume20 && quote.volume !== null ? quote.volume / avgVolume20 : null,
    return5: percent(quote.price, back(5)),
    return20: percent(quote.price, back(20)),
    rsi14: rsi(closes),
    vsMa20: percent(quote.price, ma20),
    vsMa60: percent(quote.price, ma60),
    fromHigh100: percent(quote.price, high100),
    newHigh100: past.length >= 99 && quote.price > previousHigh,
    barDays: closes.length,
    tradeDate,
  };
}
