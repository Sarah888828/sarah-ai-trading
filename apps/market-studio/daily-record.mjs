// Daily 자산 추이 record without opening the 내 자산 tab: on weekdays after the Korean close, this server looks up the
// balance once and the store keeps that day's total. Before this, a day was stored only when someone opened the tab,
// so days nobody opened it (2026-12-01 to 12-05) are missing for good: the balance API only gives today's balance.
// The lookup goes through the same 나무 queue as everything else, at the auto-refresh level (after a person's requests),
// and shares the 30 s balance cache with the tab. Exchange holidays are not known; a holiday weekday stores the same total.
export const RECORD_AT = 16 * 60;      // 16:00 KST, half an hour after the 15:30 close
export const CHECK_EVERY = 10 * 60000; // how often the server looks whether today's record is due
export const MAX_TRIES = 3;            // failed lookups per day before giving up until the next day (each is ~10 나무 calls)

const parts = date => Object.fromEntries(new Intl.DateTimeFormat('en-US', {timeZone: 'Asia/Seoul', year: 'numeric', month: '2-digit', day: '2-digit', weekday: 'short', hour: '2-digit', minute: '2-digit', hourCycle: 'h23'})
  .formatToParts(date).map(p => [p.type, p.value]));

// The KST date (YYYYMMDD) whose record is due at `date`, or null: weekdays from RECORD_AT until midnight.
export function dueDay(date) {
  const p = parts(date);
  if (p.weekday === 'Sat' || p.weekday === 'Sun') return null;
  if (Number(p.hour) * 60 + Number(p.minute) < RECORD_AT) return null;
  return `${p.year}${p.month}${p.day}`;
}

// record(day) looks up the balance and resolves true once the store kept it; false or a throw counts as a failed try.
// The recorded day lives in memory only, so a restart after 16:00 records once more (one more balance lookup, same row).
// ready(): false while it cannot record at all (no 나무 keys yet); such checks do not use up a try.
export function createDailyRecorder({record, ready = () => true, now = () => new Date(), log = () => {}}) {
  let done = null, tries = {day: null, n: 0}, running = false;
  async function tick() {
    const day = dueDay(now());
    if (!day || day === done || running || !ready()) return false;
    if (tries.day !== day) tries = {day, n: 0};
    if (tries.n >= MAX_TRIES) return false;
    running = true;
    tries.n++;
    try {
      if (await record(day)) { done = day; log(`자산 기록: ${day} 저장`); return true; }
      log(`자산 기록: ${day} 저장 실패 (${tries.n}/${MAX_TRIES})`);
    } catch (error) {
      log(`자산 기록: ${day} 잔고 조회 실패 (${tries.n}/${MAX_TRIES}): ${String(error?.message || error).replace(/\d{6,}/g, '#').slice(0, 120)}`);
    } finally { running = false; }
    return false;
  }
  return {
    tick,
    start(every = CHECK_EVERY) { tick(); const t = setInterval(tick, every); t.unref?.(); return t; },
    get recorded() { return done; },
  };
}
