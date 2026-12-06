// Korean money input/output and the quote basis label. Pure functions, shared by the view and tests.

// "5억", "4억 5천만", "500,000,000", "3000만", "1.5억", "50만원" → won; anything else → null.
export function parseKRW(text) {
  const s = String(text ?? '').replace(/[\s,]|원$/g, '');
  if (!s) return null;
  const big = {조: 1e12, 억: 1e8, 만: 1e4}, small = {천: 1e3, 백: 1e2, 십: 10};
  let total = 0, section = 0, num = null, used = 0;
  for (const [token, digits, unit] of s.matchAll(/(\d+(?:\.\d+)?)|([조억만천백십])/g)) {
    used += token.length;
    if (digits) { if (num !== null) return null; num = Number(digits); }
    else if (small[unit]) { section += (num ?? 1) * small[unit]; num = null; }
    else { section += num ?? 0; if (!section) return null; total += section * big[unit]; section = 0; num = null; }
  }
  if (used !== s.length) return null;
  const won = total + section + (num ?? 0);
  return Number.isFinite(won) ? Math.round(won) : null;
}

// 428,840,000 → "4억 2,884만 원"; ≥ 10만 rounds to 만, smaller amounts stay exact. signed adds +/−.
export function shortKRW(n, signed = false) {
  if (n === null || n === undefined || !Number.isFinite(n)) return 'N/A';
  const sign = signed && Math.round(n) > 0 ? '+' : Math.round(n) < 0 ? '−' : '';
  const a = Math.abs(n), man = Math.round(a / 1e4);
  let text;
  if (a < 1e5) text = `${Math.round(a).toLocaleString('ko-KR')}원`;
  else if (man < 1e4) text = `${man.toLocaleString('ko-KR')}만 원`;
  else text = `${Math.floor(man / 1e4).toLocaleString('ko-KR')}억${man % 1e4 ? ` ${(man % 1e4).toLocaleString('ko-KR')}만` : ''} 원`;
  return sign + text;
}

// Local clock of a market: weekday 0–6, minutes since midnight and the M/D date.
function clock(date, timeZone) {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-US', {timeZone, year: 'numeric', month: 'numeric', day: 'numeric', weekday: 'short', hour: 'numeric', minute: 'numeric', hourCycle: 'h23'}).formatToParts(date).map(x => [x.type, x.value]));
  return {y: +p.year, m: +p.month, d: +p.day, day: ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].indexOf(p.weekday), minutes: +p.hour * 60 + +p.minute};
}
// shortcut: weekends only, exchange holidays are not known; a holiday shows that day's date. Upgrade with a holiday list.
function session(date, timeZone, open, close) {
  const c = clock(date, timeZone);
  if (c.day >= 1 && c.day <= 5 && c.minutes >= open && c.minutes < close) return {live: true, time: `${String(Math.floor(c.minutes / 60)).padStart(2, '0')}:${String(c.minutes % 60).padStart(2, '0')}`};
  const day = new Date(Date.UTC(c.y, c.m - 1, c.d));
  const closedToday = !(c.day >= 1 && c.day <= 5 && c.minutes >= close);
  if (closedToday) do day.setUTCDate(day.getUTCDate() - 1); while (day.getUTCDay() % 6 === 0);
  return {live: false, closedToday, date: `${day.getUTCMonth() + 1}/${day.getUTCDate()}`};
}
const MARKETS = {KR: ['국내', 'Asia/Seoul', 9 * 60, 15 * 60 + 30], US: ['미국', 'America/New_York', 9 * 60 + 30, 16 * 60]};
// "국내 11/27 종가, 미국 11/27 종가 기준" for the markets held; live sessions show the receive time instead.
export function marketBasis(receivedAt, markets) {
  const parts = Object.entries(MARKETS).filter(([key]) => markets.includes(key)).map(([, [label, tz, open, close]]) => ({label, ...session(new Date(receivedAt), tz, open, close)}));
  if (!parts.length) return '';
  const same = parts.length > 1 && parts.every(p => !p.live && p.date === parts[0].date);
  const text = same ? `${parts.map(p => p.label).join('·')} ${parts[0].date} 종가 기준`
    : parts.map(p => p.live ? `${p.label} 장중 ${p.time}` : `${p.label} ${p.date} 종가`).join(', ') + ' 기준';
  return parts.some(p => !p.live && p.closedToday) ? `${text}(마지막 거래일)` : text;
}

// "20261127" → "11/27"; anything else → null.
export const monthDay = ymd => /^\d{8}$/.test(String(ymd)) ? `${+ymd.slice(4, 6)}/${+ymd.slice(6)}` : null;
// Basis of a quote from the response's own trade date (일봉 마지막 bsop_date, 지수 일자), not the receive time:
// "11/27 종가", or "11/30 장중" when that date is the market's today and the session was open at receivedAt.
export function tradeBasis(tradeDate, receivedAt, market = 'KR') {
  const day = monthDay(tradeDate);
  if (!day) return '기준일 미상';
  const [, tz, open, close] = MARKETS[market];
  const c = clock(new Date(receivedAt), tz), local = `${c.y}${String(c.m).padStart(2, '0')}${String(c.d).padStart(2, '0')}`;
  const live = tradeDate === local && c.day >= 1 && c.day <= 5 && c.minutes >= open && c.minutes < close;
  return `${day} ${live ? '장중' : '종가'}`;
}
// Receive time as a secondary note: "11/29 15:51".
export function receivedLabel(iso) {
  const c = clock(new Date(iso), 'Asia/Seoul');
  return `${c.m}/${c.d} ${String(Math.floor(c.minutes / 60)).padStart(2, '0')}:${String(c.minutes % 60).padStart(2, '0')}`;
}

// Market cap in 억원 → "1,154조", "4.5조", "5,480억".
export function capLabel(eok) {
  if (eok === null || eok === undefined || !Number.isFinite(eok)) return 'N/A';
  if (eok < 1e4) return `${Math.round(eok).toLocaleString('ko-KR')}억`;
  const jo = eok / 1e4;
  return `${jo < 10 ? (Math.round(jo * 10) / 10).toLocaleString('ko-KR') : Math.round(jo).toLocaleString('ko-KR')}조`;
}

// Second line of every USD/KRW card: the rate 내 자산 converted with, so the two sources are never mixed up.
export const portfolioFxNote = fx => fx ? `내 자산 환산은 ${fx.rate.toLocaleString('ko-KR', {maximumFractionDigits: 1})}원(나무 잔고 기준환율)` : '내 자산 환산은 나무 잔고 기준환율을 씁니다(내 자산 탭을 열면 표시)';

// "코스피 전기·전자" → {market: '코스피', industry: '전기·전자'}; names without the prefix keep market null.
export function splitSector(name) {
  const m = String(name).match(/^(코스피|코스닥)\s+(.+)$/);
  return m ? {market: m[1], industry: m[2]} : {market: null, industry: String(name)};
}

// Is the KR (09:00–15:30 KST) or US regular session (09:30–16:00 New York, so DST is handled) open at `date`?
// Weekends only: exchange holidays are not known, so a holiday counts as open (refresh just finds the same value).
export function sessionOpen(market, date = new Date()) {
  const [, tz, open, close] = MARKETS[market];
  const c = clock(date, tz);
  return c.day >= 1 && c.day <= 5 && c.minutes >= open && c.minutes < close;
}
