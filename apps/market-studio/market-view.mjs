// "시장" tab: index cards, all-stock collection (resumes from today's snapshot), sector heatmap and rankings.
import { renderGroupedTreemap, pct } from './treemap.mjs';
import { heatmapGroups, sectorRanking, topMovers, volumeSurge } from './market-stats.mjs';

const $ = id => document.getElementById(id);
const tone = n => n > 0 ? 'up' : n < 0 ? 'down' : '';
const state = {list: [], entries: {}, failures: {}, sectors: {}, sectorsAt: null, generation: 0, started: false};
// Shared with the screener tab (PR C) through this module.
export const market = state;

function sparkline(bars) {
  if (bars.length < 2) return null;
  const w = 160, h = 36, closes = bars.map(b => b.close), min = Math.min(...closes), max = Math.max(...closes), span = max - min || 1;
  const ns = 'http://www.w3.org/2000/svg', svg = document.createElementNS(ns, 'svg'), path = document.createElementNS(ns, 'path');
  svg.setAttribute('viewBox', `0 0 ${w} ${h}`);
  svg.setAttribute('class', 'spark');
  svg.setAttribute('aria-hidden', 'true');
  path.setAttribute('d', closes.map((c, i) => `${i ? 'L' : 'M'}${(i * w / (closes.length - 1)).toFixed(1)},${(h - 2 - (c - min) / span * (h - 4)).toFixed(1)}`).join(''));
  path.setAttribute('stroke', closes.at(-1) >= closes[0] ? '#d84d50' : '#3e6ec8');
  svg.appendChild(path);
  return svg;
}
function card(title, tag) {
  const el = document.createElement('article');
  el.className = 'card market';
  el.innerHTML = '<div class="market-head"><span></span><span class="tag"></span></div><div class="market-val">조회 중…</div><div class="muted"></div><div class="spark-box"></div>';
  el.querySelector('span').textContent = title;
  el.querySelector('.tag').textContent = tag;
  $('mkCards').appendChild(el);
  return el;
}
async function loadCards() {
  $('mkCards').replaceChildren();
  for (const [symbol, title] of [['KOSPI', '코스피'], ['SPX', 'S&P 500'], ['.DJI', '다우존스']]) {
    const el = card(title, symbol);
    try {
      const res = await fetch('/api/index?symbol=' + encodeURIComponent(symbol), {cache: 'no-store'}), d = await res.json();
      if (!res.ok) throw new Error(d.error || '조회 실패');
      el.querySelector('.market-val').textContent = d.price.toLocaleString('ko-KR', {maximumFractionDigits: 2});
      el.querySelector('.muted').textContent = `전일 대비 ${pct(d.change)} · 30일 ${d.bars.length ? d.bars[0].date.slice(4) + '~' + d.bars.at(-1).date.slice(4) : '기간 시세 없음'}`;
      el.querySelector('.muted').className = 'muted ' + tone(d.change);
      const spark = sparkline(d.bars);
      if (spark) el.querySelector('.spark-box').appendChild(spark);
    } catch (error) {
      el.querySelector('.market-val').textContent = '조회 실패';
      el.querySelector('.muted').textContent = error.message;
    }
  }
  const kosdaq = card('코스닥', '키움');
  try {
    const res = await fetch('/api/kosdaq', {cache: 'no-store'}), d = await res.json();
    if (!res.ok) throw new Error(d.error);
    kosdaq.querySelector('.market-val').textContent = d.price.toLocaleString('ko-KR', {maximumFractionDigits: 2});
    kosdaq.querySelector('.muted').textContent = `${pct(d.change)} · 시세 시각·실시간 미검증 · 기간 시세 미제공`;
  } catch (error) {
    kosdaq.querySelector('.market-val').textContent = '조회 불가';
    kosdaq.querySelector('.muted').textContent = `${error.message || '키움 연결 실패'} · 나무는 코스닥 지수 미제공`;
  }
  const fx = card('USD / KRW', 'FX');
  try {
    const res = await fetch('/api/fx', {cache: 'no-store'}), d = await res.json();
    if (!res.ok) throw new Error(d.error);
    fx.querySelector('.market-val').textContent = d.rate.toLocaleString('ko-KR', {maximumFractionDigits: 2});
    fx.querySelector('.muted').textContent = 'AAPL 시세의 환율 필드 · 전일 대비·30일 추이 미제공(나무 환율 코드 미확인)';
  } catch (error) {
    fx.querySelector('.market-val').textContent = '조회 실패';
    fx.querySelector('.muted').textContent = error.message || '환율 없음';
  }
  const macro = card('원자재 · 금리', '거시');
  macro.querySelector('.market-val').textContent = '미제공';
  macro.querySelector('.muted').textContent = '나무 PLUG 명세에 원자재·금리 코드가 없어 연결하지 않았습니다.';
}

function table(rows, columns) {
  const el = document.createElement('table');
  el.className = 'data-table';
  const head = document.createElement('tr');
  for (const [label] of columns) { const th = document.createElement('th'); th.textContent = label; head.appendChild(th); }
  el.createTHead().appendChild(head);
  const body = el.createTBody();
  for (const row of rows) {
    const tr = document.createElement('tr');
    for (const [, value, cls] of columns) { const td = document.createElement('td'); td.textContent = value(row); if (cls) td.className = cls(row); tr.appendChild(td); }
    body.appendChild(tr);
  }
  if (!rows.length) { const tr = body.insertRow(), td = tr.insertCell(); td.colSpan = columns.length; td.textContent = '수집된 데이터가 없습니다.'; }
  return el;
}
const nameCol = ['종목', r => `${r.name} (${r.code})`];
const changeCol = ['당일', r => pct(r.change), r => tone(r.change)];

function render() {
  const {list, entries, sectors} = state;
  if ($('mkHeat').clientWidth) {
    renderGroupedTreemap($('mkHeat'), heatmapGroups(list, entries, sectors).map(g => ({...g, items: g.items.map(i => ({...i, title: `${i.name} ${i.code} · ${entries[i.code] ? `${pct(i.change)} · 수신 ${new Date(entries[i.code].receivedAt).toLocaleTimeString('ko-KR')}` : state.failures[i.code] ? '실패: ' + state.failures[i.code] : '미수집'}`, onClick: () => { window.select?.({name: i.name, code: i.code, short: i.name.slice(0, 2)}); location.hash = 'chart'; }}))})));
  }
  const {gainers, losers} = topMovers(list, entries);
  $('mkGainers').replaceChildren(table(gainers, [nameCol, changeCol]));
  $('mkLosers').replaceChildren(table(losers, [nameCol, changeCol]));
  $('mkVolume').replaceChildren(table(volumeSurge(list, entries), [nameCol, ['거래량 배수', r => r.volumeRatio.toFixed(1) + '배'], changeCol]));
  $('mkSectors').replaceChildren(table(sectorRanking(list, entries, sectors), [['업종', r => r.sector], ['시총가중 등락률', r => pct(r.change), r => tone(r.change)], ['상승/하락', r => `${r.up}/${r.down}`], ['수집', r => `${r.collected}/${r.total}`]]));
}

async function collect(fresh) {
  const generation = ++state.generation, label = $('mkProgress');
  $('mkRestart').disabled = false;
  label.textContent = '종목마스터와 오늘 스냅샷을 불러오는 중';
  try {
    const [master, snapshot, sectors] = await Promise.all(['/master.json', '/api/snapshot', '/api/sectors'].map(u => fetch(u, {cache: 'no-store'}).then(r => { if (!r.ok) throw new Error(); return r.json(); })));
    state.list = master.sort((a, b) => b.cap - a.cap);
    state.entries = fresh ? {} : snapshot.entries;
    state.sectors = sectors.sectors || {};
    state.sectorsAt = sectors.generatedAt;
    state.snapshotDate = snapshot.date;
  } catch { label.textContent = '종목마스터 또는 스냅샷을 불러오지 못했습니다'; return; }
  state.failures = {};
  $('mkSectorNote').textContent = state.sectorsAt ? `업종: sectors.json (${state.sectorsAt.slice(0, 10)} 생성, 나무 현재가 응답의 업종명)` : Object.keys(state.sectors).length ? '업종: 모의 업종명(MOCK)' : '업종 파일(sectors.json)이 없어 주식은 "업종 미분류"로 묶습니다. README의 update-sectors.mjs 안내를 보세요.';
  const resumed = Object.keys(state.entries).length, todo = state.list.filter(s => !state.entries[s.code]);
  let done = 0, failed = 0, last = Date.now();
  const recent = [Date.now()]; // finish times of the last 20 stocks, for the measured pace
  const pace = () => recent.length > 1 ? ` · 종목당 ${((recent.at(-1) - recent[0]) / (recent.length - 1) / 1000).toFixed(1)}초(최근 ${recent.length - 1}개)` : '';
  const progress = () => { label.textContent = `${state.snapshotDate} 스냅샷 · 이어받음 ${resumed} · 이번 수집 ${done}/${todo.length} · 실패 ${failed}${done === todo.length ? ' · 완료' : pace()}`; };
  progress(); render();
  for (const stock of todo) {
    if (generation !== state.generation) return;
    try {
      const res = await fetch('/api/snap?code=' + encodeURIComponent(stock.code), {cache: 'no-store'}), data = await res.json();
      if (!res.ok) throw new Error(data.error || '조회 실패');
      if (generation !== state.generation) return;
      state.entries[stock.code] = data;
    } catch (error) {
      if (generation !== state.generation) return;
      state.failures[stock.code] = error.message;
      failed++;
    }
    done++;
    recent.push(Date.now());
    if (recent.length > 21) recent.shift();
    progress();
    // A full render rebuilds ~4,300 tiles; in Ego Lite that blocked the page for seconds, so redraw rarely and only when seen.
    if (Date.now() - last > 30000 && location.hash === '#market' && !document.hidden) { last = Date.now(); render(); }
  }
  render();
}

async function start() {
  if (state.started) return;
  state.started = true;
  loadCards();
  collect(false);
}
$('mkRestart').onclick = () => collect(true);
addEventListener('resize', () => { if (location.hash === '#market') render(); });
addEventListener('hashchange', () => { if (location.hash === '#market' && state.list.length) render(); });
document.addEventListener('visibilitychange', () => { if (!document.hidden && location.hash === '#market' && state.list.length) render(); });
addEventListener('ms-configured', start);
fetch('/api/status').then(r => r.json()).then(s => {
  if (s.configured) start();
  else $('mkProgress').textContent = '나무 PLUG 키를 설정하면 전 종목 수집을 시작합니다. 대시보드 탭에서 연결하세요.';
}).catch(() => { $('mkProgress').textContent = '로컬 서버에 연결할 수 없습니다.'; });
