// One auto-refresh timer for every panel. Panels refresh often while their market is open, slowly or not at all
// otherwise, never while the browser tab is hidden or the switch is off, and only on their own tab when `tab` is set.
// A failed refresh keeps the previous values and only marks the panel's stamp. The all-stock collection is not a panel.
import { sessionOpen } from './format.mjs';

const S = 1000, M = 60 * S;
// [interval while a listed market is open, interval otherwise (null = stop)]. Kept within the 나무 per-second limit:
// with every panel on, about 8 calls a minute in the session against ~170 a minute for the collection.
export const PLANS = {
  quote: [60 * S, 15 * M],      // 지수·환율·원자재 (server cache 30s–60s)
  chart: [2 * M, null],         // 선택 종목 현재가+일봉 (2 calls)
  flows: [3 * M, null],         // 수급·거래대금 순위 (키움, server cache 60s)
  rates: [60 * M, 60 * M],      // 미 국채 일별 (server cache 1h)
  portfolio: [3 * M, 15 * M],   // 내 자산, only while that tab is shown (server cache 30s)
  news: [5 * M, 15 * M],
  calendar: [24 * 60 * M, 24 * 60 * M],
};
export function intervalFor(kind, markets, date = new Date()) {
  const [open, closed] = PLANS[kind];
  return markets.some(m => sessionOpen(m, date)) ? open : closed;
}
export const clockLabel = date => new Intl.DateTimeFormat('ko-KR', {timeZone: 'Asia/Seoul', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23'}).format(date);

// env: {now, visible, tab, storage, tick} injectable for tests; the browser defaults are used otherwise.
export function createRefresher(env = {}) {
  const now = env.now || (() => new Date());
  const visible = env.visible || (() => document.visibilityState === 'visible');
  const tab = env.tab || (() => location.hash.slice(1).split('/')[0] || 'dashboard');
  const storage = env.storage ?? (() => { try { return localStorage; } catch { return null; } })();
  let enabled = true;
  try { enabled = storage?.getItem('market-studio-auto') !== 'off'; } catch {}
  const panels = [];
  const listeners = new Set();
  function stamp(p, ok) {
    p.last = {at: now(), ok};
    if (p.stampEl) {
      p.stampEl.textContent = ok ? `마지막 갱신 ${clockLabel(p.last.at)}` : `갱신 실패 ${clockLabel(p.last.at)}, 이전 값 유지`;
      p.stampEl.classList.toggle('fail', !ok);
    }
  }
  const schedule = p => { const ms = intervalFor(p.kind, p.markets, now()); p.dueAt = ms === null ? null : now().getTime() + ms; };
  async function run(p) {
    if (p.running) return;
    p.running = true;
    try { await p.run({auto: true}); stamp(p, true); } catch { stamp(p, false); } finally { p.running = false; schedule(p); }
  }
  const api = {
    // run(ctx) must throw on failure and keep its old values; it gets {auto:true} so fetches can send x-ms-auto.
    add({kind, markets = ['KR', 'US'], tab: onlyTab = null, run: fn, stampEl = null}) {
      const p = {kind, markets, onlyTab, run: fn, stampEl, dueAt: null, running: false, last: null};
      panels.push(p);
      return {loaded: ok => { stamp(p, ok); schedule(p); }, panel: p};
    },
    // Called by the timer; also directly by tests.
    async tick() {
      if (!enabled || !visible()) return [];
      const due = panels.filter(p => p.dueAt !== null && now().getTime() >= p.dueAt && (!p.onlyTab || p.onlyTab === tab()));
      await Promise.all(due.map(run));
      return due;
    },
    get enabled() { return enabled; },
    setEnabled(on) {
      enabled = on;
      try { storage?.setItem('market-studio-auto', on ? 'on' : 'off'); } catch {}
      // A stopped panel (null) wakes up when its market reopens; re-plan everything after switching on.
      if (on) for (const p of panels) if (p.dueAt === null) schedule(p);
      listeners.forEach(f => f(on));
    },
    onChange(f) { listeners.add(f); },
    panels,
  };
  if (env.tick !== false && typeof setInterval === 'function') {
    setInterval(() => { for (const p of panels) if (p.dueAt === null && p.last) schedule(p); api.tick(); }, env.tickMs || 5 * S);
  }
  return api;
}

// The page's single refresher and the header switch ("자동 갱신 켜짐/꺼짐").
export const refresher = typeof document === 'undefined' ? null : createRefresher();
export const autoHeaders = ctx => ctx?.auto ? {'x-ms-auto': '1'} : {};
if (refresher) {
  const mount = () => {
    const box = document.querySelector('.top-right');
    if (!box || document.getElementById('autoToggle')) return;
    const b = document.createElement('button');
    b.id = 'autoToggle'; b.type = 'button'; b.className = 'auto-toggle';
    // Phones hide the word 자동 (the visible 갱신 켜짐 stays inside the accessible name) so the header fits on one line.
    const show = on => { const state = on ? '켜짐' : '꺼짐', lead = document.createElement('span'); lead.className = 'st-long'; lead.textContent = '자동 '; b.replaceChildren(lead, `갱신 ${state}`); b.setAttribute('aria-label', `자동 갱신 ${state}`); b.setAttribute('aria-pressed', String(on)); b.title = on ? '장중에는 자주, 장 밖에는 느리게 갱신합니다. 눌러서 끄기' : '눌러서 자동 갱신 켜기'; };
    show(refresher.enabled);
    b.onclick = () => refresher.setEnabled(!refresher.enabled);
    refresher.onChange(show);
    box.prepend(b);
  };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', mount); else mount();
}
