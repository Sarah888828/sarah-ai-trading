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
