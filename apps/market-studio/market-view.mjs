// "시장" tab: index cards, all-stock collection (resumes from today's snapshot), sector heatmap and rankings.
import { renderGroupedTreemap, pct } from './treemap.mjs';
import { heatmapGroups, sectorRanking, topMovers, volumeSurge, tradeDates } from './market-stats.mjs';
import { tradeBasis, receivedLabel, monthDay, portfolioFxNote, splitSector } from './format.mjs';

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
  el.innerHTML = '<div class="market-head"><span></span><span class="tag"></span></div><div class="market-val">조회 중…</div><div class="muted"></div><div class="muted basis"></div><div class="spark-box"></div>';
  el.querySelector('span').textContent = title;
  el.querySelector('.tag').textContent = tag;
  $('mkCards').appendChild(el);
  return el;
}
// Unavailable cards stay small and grey with a one-line reason.
function unavailable(el, value, reason) {
  el.classList.add('na');
  el.querySelector('.market-val').textContent = value;
  el.querySelector('.muted').textContent = reason;
}
let kiwoomReady = false; // from /api/status: without Kiwoom keys the card says so instead of calling /api/kosdaq
async function loadCards() {
  $('mkCards').replaceChildren();
  for (const [symbol, title, market] of [['KOSPI', '코스피', 'KR'], ['SPX', 'S&P 500', 'US'], ['.DJI', '다우존스', 'US']]) {
    const el = card(title, symbol);
    try {
      const res = await fetch('/api/index?symbol=' + encodeURIComponent(symbol), {cache: 'no-store'}), d = await res.json();
      if (!res.ok) throw new Error(d.error || '조회 실패');
      el.querySelector('.market-val').textContent = d.price.toLocaleString('ko-KR', {maximumFractionDigits: 2});
      el.querySelector('.muted').textContent = `전일 대비 ${pct(d.change)}`;
      el.querySelector('.muted').className = 'muted ' + tone(d.change);
      el.querySelector('.basis').textContent = `${tradeBasis(d.tradeDate, d.receivedAt, market)} 기준, 수신 ${receivedLabel(d.receivedAt)}`;
      const spark = sparkline(d.bars);
      if (spark) { el.querySelector('.spark-box').appendChild(spark); el.querySelector('.spark-box').title = `최근 ${d.bars.length}거래일 ${monthDay(d.bars[0].date)}~${monthDay(d.bars.at(-1).date)}`; }
    } catch (error) {
      unavailable(el, '조회 실패', error.message);
    }
  }
  const kosdaq = card('코스닥', '키움');
  if (!kiwoomReady) unavailable(kosdaq, '키움 키 없음', '키움 키를 설정하면 표시, 나무는 코스닥 지수 미제공');
  else try {
    const res = await fetch('/api/kosdaq', {cache: 'no-store'}), d = await res.json();
    if (!res.ok) throw new Error(d.error);
    kosdaq.querySelector('.market-val').textContent = d.price.toLocaleString('ko-KR', {maximumFractionDigits: 2});
    kosdaq.querySelector('.muted').textContent = `전일 대비 ${pct(d.change)}`;
    kosdaq.querySelector('.muted').className = 'muted ' + tone(d.change);
    kosdaq.querySelector('.basis').textContent = `기준일 미상(키움 응답에 시각 없음), 수신 ${receivedLabel(d.receivedAt)}`;
  } catch (error) {
    unavailable(kosdaq, '조회 불가', '키움 조회 실패, 나무는 코스닥 지수 미제공');
    kosdaq.title = error.message || '';
  }
  const fx = card('USD / KRW', 'FX');
  const fxNote = () => { fx.querySelector('.basis').textContent = portfolioFxNote(window.msPortfolioFx); };
  try {
    const res = await fetch('/api/fx', {cache: 'no-store'}), d = await res.json();
    if (!res.ok) throw new Error(d.error);
    fx.querySelector('.market-val').textContent = d.rate.toLocaleString('ko-KR', {maximumFractionDigits: 2});
    fx.querySelector('.muted').textContent = `AAPL 시세의 환율 필드, 수신 ${receivedLabel(d.receivedAt)}`;
    fxNote();
    addEventListener('ms-portfolio-fx', fxNote);
  } catch (error) {
    unavailable(fx, '조회 실패', error.message || '환율 없음');
  }
  unavailable(card('원자재 · 금리', '거시'), '미제공', '나무 PLUG에 원자재·금리 시세가 없습니다');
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
    for (const [, value, cls] of columns) { const td = document.createElement('td'), v = value(row); td.append(v); if (cls) td.className = cls(row); tr.appendChild(td); }
    body.appendChild(tr);
  }
  if (!rows.length) { const tr = body.insertRow(), td = tr.insertCell(); td.colSpan = columns.length; td.textContent = '수집된 데이터가 없습니다.'; }
  return el;
}
const nameCol = ['종목', r => `${r.name} (${r.code})`];
const changeCol = ['당일', r => pct(r.change), r => tone(r.change)];
// "코스피 전기·전자" → a small 코스피 badge and the industry name.
function sectorName(r) {
  const {market, industry} = splitSector(r.sector), box = document.createElement('span');
  if (market) { const b = document.createElement('i'); b.className = 'mk-badge'; b.textContent = market; box.append(b); }
  box.append(industry);
  return box;
}
let sectorsOpen = false;
const SECTOR_EDGE = 10;

// "11/27 종가 기준" from the entries' own trade dates; the receive time is only the clock of collection.
function basisText() {
  const {main, other, missing} = tradeDates(state.entries);
  if (!main && !missing) return '아직 수집한 종목이 없습니다';
  const parts = [main ? `${tradeBasis(main, new Date().toISOString())} 기준` : '기준 거래일 미기록'];
  if (other) parts.push(`다른 거래일 ${other.toLocaleString('ko-KR')}개`);
  if (missing) parts.push(`기준일 미기록 ${missing.toLocaleString('ko-KR')}개(이전 버전 수집분, 다시 수집하면 표시)`);
  return parts.join(', ');
}

function render() {
  const {list, entries, sectors} = state;
  $('mkBasis').textContent = basisText();
  if ($('mkHeat').clientWidth) {
    renderGroupedTreemap($('mkHeat'), heatmapGroups(list, entries, sectors).map(g => ({...g, items: g.items.map(i => ({...i, title: `${i.name} ${i.code}\n${entries[i.code] ? `${pct(i.change)} (${tradeBasis(entries[i.code].tradeDate, entries[i.code].receivedAt)})` : state.failures[i.code] ? '실패: ' + state.failures[i.code] : '미수집'}`, onClick: () => { window.select?.({name: i.name, code: i.code, short: i.name.slice(0, 2)}); location.hash = 'chart'; }}))})));
  }
  const {gainers, losers} = topMovers(list, entries);
  $('mkGainers').replaceChildren(table(gainers, [nameCol, changeCol]));
  $('mkLosers').replaceChildren(table(losers, [nameCol, changeCol]));
  $('mkVolume').replaceChildren(table(volumeSurge(list, entries), [nameCol, ['거래량 배수', r => r.volumeRatio.toFixed(1) + '배'], changeCol]));
  const ranking = sectorRanking(list, entries, sectors), long = ranking.length > SECTOR_EDGE * 2;
  const shown = long && !sectorsOpen ? [...ranking.slice(0, SECTOR_EDGE), null, ...ranking.slice(-SECTOR_EDGE)] : ranking;
  const el = table(shown.filter(Boolean), [['업종', sectorName], ['시총가중 등락률', r => pct(r.change), r => tone(r.change)], ['상승/하락', r => `${r.up}/${r.down}`], ['수집', r => `${r.collected}/${r.total}`]]);
  if (long && !sectorsOpen) { const gap = el.tBodies[0].insertRow(SECTOR_EDGE), td = gap.insertCell(); td.colSpan = 4; td.className = 'gap'; td.textContent = `중간 ${ranking.length - SECTOR_EDGE * 2}개 업종 생략`; }
  const more = $('mkSectorMore');
  more.hidden = !long;
  more.textContent = sectorsOpen ? '상위·하위 10개만 보기' : `${ranking.length}개 업종 모두 보기`;
  more.setAttribute('aria-expanded', String(sectorsOpen));
  $('mkSectors').replaceChildren(el);
}
$('mkSectorMore').onclick = () => { sectorsOpen = !sectorsOpen; render(); };

async function collect(fresh) {
  const generation = ++state.generation, label = $('mkProgress');
  $('mkRestart').disabled = false;
  label.textContent = '종목마스터와 오늘 스냅샷을 불러오는 중';
  try {
    const [master, snapshot, sectors, meta] = await Promise.all(['/master.json', '/api/snapshot', '/api/sectors', '/master-meta.json'].map(u => fetch(u, {cache: 'no-store'}).then(r => { if (!r.ok) throw new Error(); return r.json(); })));
    state.masterAt = meta.generatedAt;
    state.list = master.sort((a, b) => b.cap - a.cap);
    state.entries = fresh ? {} : snapshot.entries;
    state.sectors = sectors.sectors || {};
    state.sectorsAt = sectors.generatedAt;
    state.snapshotDate = snapshot.date;
  } catch { label.textContent = '종목마스터 또는 스냅샷을 불러오지 못했습니다'; return; }
  state.failures = {};
  $('mkSectorNote').textContent = state.sectorsAt ? `업종은 나무 현재가 응답의 업종명(${state.sectorsAt.slice(0, 10)} 생성), 면적은 종목마스터 시가총액(${state.masterAt || '생성일 미기록'} 생성, 전일 값)입니다.` : Object.keys(state.sectors).length ? `업종은 모의 업종명(MOCK), 면적은 종목마스터 시가총액(${state.masterAt || '생성일 미기록'} 생성, 전일 값)입니다.` : '업종 파일(sectors.json)이 없어 주식은 "업종 미분류"로 묶습니다. README의 update-sectors.mjs 안내를 보세요.';
  const resumed = Object.keys(state.entries).length, todo = state.list.filter(s => !state.entries[s.code]);
  let done = 0, failed = 0, last = Date.now();
  const recent = [Date.now()]; // finish times of the last 20 stocks, for the measured pace
  const pace = () => recent.length > 1 ? `, 종목당 ${((recent.at(-1) - recent[0]) / (recent.length - 1) / 1000).toFixed(1)}초(최근 ${recent.length - 1}개)` : '';
  // The snapshot file name stays YYYYMMDD of the collection day; the screen leads with the trade date (mkBasis).
  const progress = () => { label.textContent = `수집 ${Object.keys(state.entries).length.toLocaleString('ko-KR')}/${state.list.length.toLocaleString('ko-KR')}종목 (이어받음 ${resumed}, 이번 ${done}/${todo.length}, 실패 ${failed})${done === todo.length ? ', 완료' : pace()}`; label.title = `저장 파일 data/snapshot-${state.snapshotDate}.json (수집한 날)`; if (done % 50 === 0 || done === todo.length) $('mkBasis').textContent = basisText(); };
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
  kiwoomReady = s.kiwoom;
  if (s.configured) start();
  else $('mkProgress').textContent = '나무 PLUG 키를 설정하면 전 종목 수집을 시작합니다. 대시보드 탭에서 연결하세요.';
}).catch(() => { $('mkProgress').textContent = '로컬 서버에 연결할 수 없습니다.'; });
