// "시장" tab: index cards, all-stock collection (resumes from today's snapshot), sector heatmap and rankings.
import { renderGroupedTreemap, pct } from './treemap.mjs';
import { heatmapGroups, sectorRanking, topMovers, volumeSurge, tradeDates, tradeValueTop } from './market-stats.mjs';
import { eokLabel, usdLabel } from './macro.mjs';
import { refresher, autoHeaders } from './refresh.mjs';
import { tradeBasis, receivedLabel, monthDay, portfolioFxNote, splitSector, capLabel } from './format.mjs';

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
  el.innerHTML = '<div class="market-head"><span></span><span class="tag"></span></div><div class="market-val">조회 중…</div><div class="muted"></div><div class="muted basis"></div><div class="mk-src"></div><div class="spark-box"></div><div class="stamp"></div>';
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
// value: big number text; change: % (or a ready text); basis: the data's own date/time; src: where it came from.
function fill(el, {value, change, changeText, basis, src}) {
  el.classList.remove('na');
  el.querySelector('.market-val').textContent = value;
  const line = el.querySelector('.muted');
  line.textContent = changeText ?? `전일 대비 ${pct(change)}`;
  line.className = 'muted ' + tone(change);
  el.querySelector('.basis').textContent = basis;
  el.querySelector('.mk-src').textContent = src;
}
async function getJSON(url, ctx) {
  const res = await fetch(url, {cache: 'no-store', headers: autoHeaders(ctx)}), d = await res.json().catch(() => ({}));
  if (!res.ok) throw Object.assign(new Error(d.error || '조회 실패'), {needKey: d.needKey});
  return d;
}
const mockTag = d => d.mock ? '[모의] ' : '';
const fixed = (n, digits = 2) => n.toLocaleString('ko-KR', {minimumFractionDigits: digits, maximumFractionDigits: digits});
let kiwoomReady = false; // from /api/status: without Kiwoom keys the Kiwoom cards and tables say so instead of calling
// Loaders fetch first and touch the card only on success, so a failed auto-refresh leaves the old values in place.
const loaders = {
  index: (symbol, market) => async (el, ctx) => {
    const d = await getJSON('/api/index?symbol=' + encodeURIComponent(symbol), ctx);
    fill(el, {value: d.price.toLocaleString('ko-KR', {maximumFractionDigits: 2}), change: d.change, basis: `${tradeBasis(d.tradeDate, d.receivedAt, market)} 기준, 수신 ${receivedLabel(d.receivedAt)}`, src: '나무 PLUG 지수 일별 시세'});
    const spark = sparkline(d.bars), box = el.querySelector('.spark-box');
    box.replaceChildren();
    if (spark) { box.appendChild(spark); box.title = `최근 ${d.bars.length}거래일 ${monthDay(d.bars[0].date)}~${monthDay(d.bars.at(-1).date)}`; }
  },
  kosdaq: async (el, ctx) => {
    const d = await getJSON('/api/kosdaq', ctx);
    fill(el, {value: d.price.toLocaleString('ko-KR', {maximumFractionDigits: 2}), change: d.change, basis: `${d.dataTime ? `마지막 체결 ${d.dataTime}` : '체결 시각 없음'}${d.closed ? '(장 마감 값)' : ''}, 응답에 날짜 없음, 수신 ${receivedLabel(d.receivedAt)}`, src: d.source});
  },
  fx: async (el, ctx) => {
    const d = await getJSON('/api/fx', ctx);
    fill(el, {value: d.rate.toLocaleString('ko-KR', {maximumFractionDigits: 2}), changeText: `수신 ${receivedLabel(d.receivedAt)}`, basis: portfolioFxNote(window.msPortfolioFx), src: '나무 해외주식 AAPL 시세의 환율 필드'});
  },
  gold: async (el, ctx) => {
    const d = await getJSON('/api/macro?item=gold', ctx);
    fill(el, {value: `${d.price.toLocaleString('ko-KR')}원/g`, change: d.change, basis: `마지막 체결 ${d.time || '시각 미상'}(응답에 날짜 없음), 수신 ${receivedLabel(d.receivedAt)}`, src: `${mockTag(d)}나무 · KRX 금시장 ${d.name || '금 99.99_1kg'}`});
  },
  wti: async (el, ctx) => {
    const d = await getJSON('/api/macro?item=wti', ctx);
    fill(el, {value: `$${fixed(d.price)}`, change: d.change, basis: `${monthDay(d.tradeDate) || '거래일 미상'} 거래분, 마지막 체결 ${d.time || '시각 미상'}(한국시간)`, src: `${mockTag(d)}나무 해외선물 · NYMEX ${d.contract || d.code}`});
  },
  // Both Treasury cards share one request (cached an hour on the server).
  rates: async ([el2, el10], ctx) => {
    const d = await getJSON('/api/macro?item=rates', ctx);
    for (const [el, key] of [[el2, 'y2'], [el10, 'y10']]) {
      const bp = d.previous ? Math.round((d.latest[key] - d.previous[key]) * 100) : null;
      fill(el, {value: `${fixed(d.latest[key])}%`, change: bp, changeText: bp === null ? '전일 값 없음' : `전일 대비 ${bp > 0 ? '+' : ''}${bp}bp`, basis: `${monthDay(d.latest.date)} 고시(일별, 미국 영업일)`, src: `${mockTag(d)}미 재무부 국채 수익률 곡선`});
    }
  },
};
// First load shows the reason on failure; afterwards the refresher re-runs the loader on its plan.
async function panel(target, load, kind, markets) {
  const els = Array.isArray(target) ? target : [target];
  const handle = refresher?.add({kind, markets, run: ctx => load(target, ctx), stampEl: els.at(-1).querySelector('.stamp')});
  try { await load(target, {}); handle?.loaded(true); }
  catch (error) { for (const el of els) unavailable(el, '조회 실패', error.message); handle?.loaded(false); }
}
async function loadCards() {
  $('mkCards').replaceChildren();
  const cards = {kospi: card('코스피', 'KOSPI'), kosdaq: card('코스닥', '키움'), k200f: card('코스피200 선물', 'K200F'), spx: card('S&P 500', 'SPX'), comp: card('나스닥 종합', 'COMP'), dji: card('다우존스', '.DJI'),
    fx: card('USD / KRW', 'FX'), gold: card('금', 'KRX'), wti: card('WTI 원유', 'NYMEX'), y2: card('미국 국채 2년', 'UST'), y10: card('미국 국채 10년', 'UST')};
  unavailable(cards.k200f, '미제공', '나무 국내선물 시세 API를 확인하지 못했고(포털 점검 중) 키움 REST는 선물을 주지 않습니다');
  addEventListener('ms-portfolio-fx', () => { if (!cards.fx.classList.contains('na')) cards.fx.querySelector('.basis').textContent = portfolioFxNote(window.msPortfolioFx); });
  const kosdaq = kiwoomReady ? panel(cards.kosdaq, loaders.kosdaq, 'quote', ['KR'])
    : unavailable(cards.kosdaq, '키움 키 없음', '키움 API 키를 등록하면 표시됩니다. 나무는 코스닥 지수를 주지 않습니다.');
  // Requests go to the server together; 나무 calls still run one by one in its queue, ahead of the all-stock collection.
  await Promise.all([panel(cards.kospi, loaders.index('KOSPI', 'KR'), 'quote', ['KR']), kosdaq, panel(cards.spx, loaders.index('SPX', 'US'), 'quote', ['US']),
    panel(cards.comp, loaders.index('COMP', 'US'), 'quote', ['US']), panel(cards.dji, loaders.index('.DJI', 'US'), 'quote', ['US']),
    panel(cards.fx, loaders.fx, 'quote', ['KR', 'US']), panel(cards.gold, loaders.gold, 'quote', ['KR']), panel(cards.wti, loaders.wti, 'quote', ['KR', 'US']),
    panel([cards.y2, cards.y10], loaders.rates, 'rates', ['US'])]);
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
  renderValue();
}
$('mkSectorMore').onclick = () => { sectorsOpen = !sectorsOpen; render(); };

// 투자자별 순매수 (키움). Without a key the box says what is missing; 나무 has no market-wide investor totals.
const NEED_KIWOOM = '키움 API 키가 없어 표시할 수 없습니다. 나무 PLUG는 이 데이터를 주지 않습니다. 루트 .env에 KIWOOM_APP_KEY·KIWOOM_APP_SECRET을 넣고 서버를 다시 시작하면 나옵니다.';
// Fetches first, draws only on success (a failed auto-refresh keeps the old tables).
async function flowsLoad(ctx) {
  const d = await getJSON('/api/flows', ctx);
  $('mkFlowBox').classList.remove('na');
  $('mkFlowBasis').textContent = `${d.mock ? '[모의] ' : ''}키움 ${d.source.replace('키움 ', '')}, 당일 누적(장중에는 잠정), 단위 억원, 수신 ${receivedLabel(d.receivedAt)}`;
  const money = key => [ {foreign: '외국인', institution: '기관', individual: '개인'}[key], r => eokLabel(r[key]), r => tone(r[key])];
  $('mkFlows').replaceChildren(table(d.markets, [['시장', r => r.market === 'KOSPI' ? '코스피' : '코스닥'], money('foreign'), money('institution'), money('individual')]));
  const grid = document.createElement('div'); grid.className = 'mk-netgrid';
  for (const [key, title] of [['foreign', '외국인 순매수 상위'], ['institution', '기관 순매수 상위']]) {
    const box = document.createElement('div'), h = document.createElement('h3');
    h.textContent = title;
    box.append(h, table(d.top[key], [['종목', r => r.name], ['순매수', r => eokLabel(r.amount), () => 'up']]));
    grid.append(box);
  }
  $('mkNetTop').replaceChildren(grid);
}
async function loadFlows() {
  if (!kiwoomReady) { $('mkFlowBasis').textContent = NEED_KIWOOM; $('mkFlowBox').classList.add('na'); return; }
  const handle = refresher?.add({kind: 'flows', markets: ['KR'], run: flowsLoad, stampEl: $('mkFlowStamp')});
  try { await flowsLoad({}); handle?.loaded(true); }
  catch (error) { $('mkFlowBasis').textContent = `불러오지 못했습니다: ${error.message}`; handle?.loaded(false); }
}

// 거래대금 상위 10: 국내는 전 종목 수집분(추가 호출 없음), 미국은 키움 usa20540.
const VALUE_TABS = {KOSPI: '코스피', KOSDAQ: '코스닥', NYSE: 'NYSE', NASDAQ: 'NASDAQ'};
let valueTab = 'KOSPI', usTop = null;
function renderValue() {
  $('mkValueTabs').replaceChildren(...Object.entries(VALUE_TABS).map(([key, label]) => {
    const b = document.createElement('button');
    b.type = 'button'; b.textContent = label; b.setAttribute('aria-pressed', String(key === valueTab));
    b.onclick = () => { valueTab = key; renderValue(); if ((key === 'NYSE' || key === 'NASDAQ') && !usTop) loadUsTop(); };
    return b;
  }));
  const basis = $('mkValueBasis');
  if (valueTab === 'KOSPI' || valueTab === 'KOSDAQ') {
    const rows = tradeValueTop(state.list, state.entries, valueTab), estimated = rows.filter(r => r.estimated).length;
    const total = state.list.filter(s => s.market === valueTab && s.kind === 'STOCK'), done = total.filter(s => Number.isFinite(state.entries[s.code]?.change)).length;
    basis.textContent = `나무 현재가의 누적 거래대금, 전 종목 수집분 기준(주식만, ETF·ETN 제외). ${basisText()}. ${VALUE_TABS[valueTab]} 주식 ${done.toLocaleString('ko-KR')}/${total.length.toLocaleString('ko-KR')}종목 수집${done < total.length ? ', 수집이 끝나면 순위가 바뀔 수 있습니다' : ''}.${estimated ? ` ${estimated}종목은 현재가×거래량 추정(이전 수집분).` : ''}`;
    $('mkValue').replaceChildren(table(rows, [['종목', r => `${r.name} (${r.code})`], ['거래대금', r => `${capLabel(r.value / 1e8)}${r.estimated ? '*' : ''}`], changeCol]));
    return;
  }
  if (!kiwoomReady) { basis.textContent = NEED_KIWOOM; $('mkValue').replaceChildren(); return; }
  if (!usTop) { basis.textContent = '불러오는 중'; $('mkValue').replaceChildren(); return; }
  if (usTop.error) { basis.textContent = `불러오지 못했습니다: ${usTop.error}`; $('mkValue').replaceChildren(); return; }
  basis.textContent = `${usTop.mock ? '[모의] ' : ''}키움 usa20540, 미국 당일(주식만), 수신 ${receivedLabel(usTop.receivedAt)}. 키움 시세는 지연일 수 있습니다.`;
  $('mkValue').replaceChildren(table(usTop[valueTab], [['종목', r => `${r.name} (${r.code})`], ['거래대금', r => usdLabel(r.value)], changeCol]));
}
async function usTopLoad(ctx) { usTop = await getJSON('/api/us-top', ctx); renderValue(); }
let usHandle = null;
async function loadUsTop() {
  usHandle ??= refresher?.add({kind: 'flows', markets: ['US'], run: usTopLoad, stampEl: $('mkValueStamp')});
  try { await usTopLoad({}); usHandle?.loaded(true); } catch (error) { usTop = {error: error.message}; renderValue(); usHandle?.loaded(false); }
}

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
  loadFlows();
  renderValue();
  if (kiwoomReady) loadUsTop();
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
