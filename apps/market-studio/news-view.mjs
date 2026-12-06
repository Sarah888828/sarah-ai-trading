// 뉴스·일정 tab (news, calendar, disclosures), the market tab's "오늘 시장 한눈에" and the dashboard's stock news.
// Every panel loads on first view and then follows the shared refresher; a failed refresh keeps what is shown.
import { refresher, autoHeaders } from './refresh.mjs';
import { receivedLabel } from './format.mjs';

const $ = id => document.getElementById(id);
async function getJSON(url, ctx) {
  const res = await fetch(url, {cache: 'no-store', headers: autoHeaders(ctx)}), d = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(d.error || '불러오지 못했습니다');
  return d;
}
// First load shows the reason in `basisId` on failure; afterwards the refresher re-runs `load`.
async function panel({kind, markets, tab, load, basisId, stampId}) {
  const h = refresher?.add({kind, markets, tab, run: load, stampEl: $(stampId)});
  try { await load({}); h?.loaded(true); } catch (error) { $(basisId).textContent = `불러오지 못했습니다: ${error.message}`; h?.loaded(false); }
}
const WEEK = ['일', '월', '화', '수', '목', '금', '토'];
const dayLabel = ymd => { const d = new Date(Date.UTC(+ymd.slice(0, 4), +ymd.slice(4, 6) - 1, +ymd.slice(6))); return `${+ymd.slice(4, 6)}/${+ymd.slice(6)}(${WEEK[d.getUTCDay()]})`; };
const kstClock = iso => new Intl.DateTimeFormat('ko-KR', {timeZone: 'Asia/Seoul', month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', hourCycle: 'h23'}).format(new Date(iso));
const link = (text, href) => { const a = document.createElement('a'); a.href = href; a.target = '_blank'; a.rel = 'noopener noreferrer'; a.textContent = text; return a; };
function table(rows, columns, empty) {
  const el = document.createElement('table'), head = document.createElement('tr');
  el.className = 'data-table';
  for (const [label] of columns) { const th = document.createElement('th'); th.textContent = label; head.append(th); }
  el.createTHead().append(head);
  const body = el.createTBody();
  for (const row of rows) { const tr = body.insertRow(); for (const [, value] of columns) tr.insertCell().append(value(row)); }
  if (!rows.length) { const td = body.insertRow().insertCell(); td.colSpan = columns.length; td.textContent = empty; }
  return el;
}
function newsItems(items, empty) {
  if (!items.length) { const li = document.createElement('li'); li.textContent = empty; return [li]; }
  return items.map(n => { const li = document.createElement('li'), small = document.createElement('small'); small.textContent = `${n.source} · ${kstClock(n.publishedAt)}`; li.append(link(n.title, n.link), small); return li; });
}

// --- 오늘 시장 한눈에 (market tab) ---
async function briefLoad(ctx) {
  const d = await getJSON('/api/briefing', ctx);
  $('briefLines').replaceChildren(...(d.lines.length ? d.lines : ['아직 요약할 데이터가 없습니다.']).map(t => { const li = document.createElement('li'); li.textContent = t; return li; }));
  const missing = Object.entries(d.used).filter(([, v]) => !v).map(([k]) => k);
  $('briefBasis').textContent = `${d.mock ? '[모의] ' : ''}작성 ${receivedLabel(d.receivedAt)}${missing.length ? `, 빠진 데이터: ${missing.join('·')}` : ''}`;
}

// --- 증시 뉴스 ---
let newsTab = 'KR', newsData = null;
function renderNews() {
  $('nwTabs').replaceChildren(...[['KR', '국내'], ['US', '미국']].map(([key, label]) => {
    const b = document.createElement('button'); b.type = 'button'; b.textContent = label; b.setAttribute('aria-pressed', String(key === newsTab));
    b.onclick = () => { newsTab = key; renderNews(); }; return b;
  }));
  if (!newsData) return;
  const sources = newsData.sources.filter(s => s.market === newsTab);
  const failed = sources.filter(s => !s.ok).map(s => `${s.name}(${s.error})`);
  $('nwBasis').textContent = `${newsData.mock ? '[모의] ' : ''}${sources.map(s => s.name).join('·')} RSS, 수신 ${receivedLabel(newsData.receivedAt)}${failed.length ? `. 못 받은 곳: ${failed.join(', ')}` : ''}`;
  $('nwList').replaceChildren(...newsItems(newsData[newsTab].slice(0, 12), '받은 뉴스가 없습니다.'));
}
async function newsLoad(ctx) { newsData = await getJSON('/api/news', ctx); renderNews(); }

// --- 경제 지표 일정 ---
async function calLoad(ctx) {
  const d = await getJSON('/api/calendar', ctx);
  const ok = d.sources.filter(s => s.ok).map(s => s.name), bad = d.sources.filter(s => !s.ok).map(s => `${s.name}(${s.error})`);
  $('calBasis').textContent = `${d.mock ? '[모의] ' : ''}한국시간 기준. 출처: ${ok.join(', ') || '없음'}${bad.length ? `. 못 받은 곳: ${bad.join(', ')}` : ''}. 수신 ${receivedLabel(d.receivedAt)}`;
  $('calTable').replaceChildren(table(d.events, [
    ['날짜', e => `${dayLabel(e.date)}${e.time ? ' ' + e.time : ''}`],
    ['일정', e => { const box = document.createElement('span'), s = document.createElement('small'); box.textContent = `[${e.country === 'KR' ? '한국' : '미국'}] ${e.title}`; s.className = 'mk-src'; s.style.display = 'block'; s.textContent = [e.note, e.source].filter(Boolean).join(' · '); box.append(s); return box; }],
  ], '앞으로 60일 안의 일정이 없습니다.'));
  $('calNotes').replaceChildren(...d.notes.map(t => { const li = document.createElement('li'); li.textContent = t; return li; }));
}

// --- 공시 ---
const dartColumns = [['날짜', r => `${+r.date.slice(4, 6)}/${+r.date.slice(6)}`], ['회사', r => `${r.corp} (${r.market})`], ['공시', r => link(r.title, r.link)]];
async function majorLoad(ctx) {
  const d = await getJSON('/api/dart/major', ctx);
  const todayRows = d.rows.filter(r => r.date === d.today), latest = d.rows[0]?.date;
  $('dmBasis').textContent = `${d.mock ? '[모의] ' : ''}OpenDART 주요사항보고(유상증자·합병 등), 상장사만. ${todayRows.length ? `오늘 ${todayRows.length}건` : `오늘은 공시가 없습니다(주말·공휴일이면 없음)${latest ? `, 가장 최근 공시일 ${+latest.slice(4, 6)}/${+latest.slice(6)}` : ''}`}. 수신 ${receivedLabel(d.receivedAt)}`;
  $('dmTable').replaceChildren(table(d.rows.slice(0, 20), dartColumns, '최근 7일 공시가 없습니다.'));
}
async function irLoad(ctx) {
  const d = await getJSON('/api/dart/ir', ctx);
  $('irBasis').textContent = `${d.mock ? '[모의] ' : ''}OpenDART 거래소공시의 "기업설명회(IR) 개최" 공시, 공시일 기준(행사 날짜는 원문에서 확인). ${+d.month.slice(4)}월 ${d.rows.length}건, 수신 ${receivedLabel(d.receivedAt)}`;
  $('irTable').replaceChildren(table(d.rows.slice(0, 40), dartColumns, '이번 달 IR 개최 공시가 없습니다.'));
}

// --- 선택 종목 뉴스 (dashboard) ---
const stockBox = document.createElement('section');
stockBox.className = 'card heat';
stockBox.innerHTML = '<h2>선택 종목 뉴스</h2><p class="basis-line" id="snBasis" role="status">종목을 고르면 증시 뉴스 제목에서 찾습니다.</p><ul class="news-list" id="snList"></ul><div class="stamp" id="snStamp"></div>';
(document.getElementById('disclosuresData')?.closest('section') || document.querySelector('.chart-card'))?.after(stockBox);
let stock = null, stockPanel = null;
async function stockNewsLoad(ctx) {
  if (!stock) return;
  const d = await getJSON('/api/news?name=' + encodeURIComponent(stock.name), ctx);
  $('snBasis').textContent = `${d.mock ? '[모의] ' : ''}"${stock.name}"이 제목에 들어간 기사, 연합뉴스·한국경제·매일경제·CNBC·MarketWatch RSS에서 찾음(RSS에 없는 기사는 안 보임). 수신 ${receivedLabel(d.receivedAt)}`;
  $('snList').replaceChildren(...newsItems(d.items, '최근 RSS 뉴스 제목에 이 종목이 없습니다.'));
}
async function onStock(s) {
  stock = s;
  stockPanel ??= refresher?.add({kind: 'news', markets: ['KR', 'US'], tab: 'dashboard', run: stockNewsLoad, stampEl: $('snStamp')});
  try { await stockNewsLoad({}); stockPanel?.loaded(true); } catch (error) { $('snBasis').textContent = `불러오지 못했습니다: ${error.message}`; stockPanel?.loaded(false); }
}
addEventListener('ms-stock', e => onStock(e.detail));
if (window.msCurrentStock) onStock(window.msCurrentStock());

// The briefing starts with the page; the news tab's panels start the first time that tab is opened.
panel({kind: 'quote', markets: ['KR', 'US'], load: briefLoad, basisId: 'briefBasis', stampId: 'briefStamp'});
let newsStarted = false;
function onTab() {
  if (newsStarted || location.hash.slice(1).split('/')[0] !== 'news') return;
  newsStarted = true;
  renderNews();
  panel({kind: 'news', markets: ['KR', 'US'], tab: 'news', load: newsLoad, basisId: 'nwBasis', stampId: 'nwStamp'});
  panel({kind: 'calendar', markets: ['KR', 'US'], tab: 'news', load: calLoad, basisId: 'calBasis', stampId: 'calStamp'});
  panel({kind: 'news', markets: ['KR'], tab: 'news', load: majorLoad, basisId: 'dmBasis', stampId: 'dmStamp'});
  panel({kind: 'calendar', markets: ['KR'], tab: 'news', load: irLoad, basisId: 'irBasis', stampId: 'irStamp'});
}
addEventListener('hashchange', onTab);
onTab();
