// "내 자산" tab: read-only balance, holdings heatmap and grow-up calculators.
import { renderTreemap, pct } from './treemap.mjs';
import { planToTarget, compound, lineChart } from './growup.mjs';
import { parseKRW, shortKRW, marketBasis } from './format.mjs';
import { trendPoints, trendChart, trendTable, trendStatus } from './trend.mjs';
import { refresher, autoHeaders } from './refresh.mjs';

const $ = id => document.getElementById(id);
const won = n => n === null || n === undefined || !Number.isFinite(n) ? 'N/A' : `${Math.round(n).toLocaleString('ko-KR')}원`;
const num = (n, digits = 2) => n === null || n === undefined || !Number.isFinite(n) ? 'N/A' : n.toLocaleString('ko-KR', {maximumFractionDigits: digits});
const tone = n => n > 0 ? 'up' : n < 0 ? 'down' : '';
// The sign is spelled out and paired with an arrow, so rise/fall never relies on color alone.
const signedPct = n => !Number.isFinite(n) ? 'N/A' : `${n > 0 ? '▲ ' : n < 0 ? '▼ ' : ''}${pct(n).replace('-', '−')}`;
// Input value for a won amount: "5억 4,000만" (rounded to 만 so the field stays short).
const inputKRW = n => shortKRW(Math.round(n / 1e4) * 1e4).replace(/ 원$/, '');
let data = null, loading = false;

function cell(row, text, cls = '', title = '') {
  const td = document.createElement('td');
  td.textContent = text;
  if (cls) td.className = cls;
  if (title) td.title = title;
  row.appendChild(td);
  return td;
}
// Main figure with a smaller second line (percent, code, weight …) under it.
function cell2(row, text, small, cls = '', title = '') {
  const td = cell(row, text, cls, title);
  const s = document.createElement('small');
  s.textContent = small;
  td.appendChild(s);
  return td;
}
function nameCell(row, name, small) {
  const td = cell(row, '', 'name');
  const b = document.createElement('b');
  b.textContent = name;
  b.title = name;
  const s = document.createElement('small');
  s.textContent = small;
  td.append(b, s);
}
// "4억 2,884만 원" with the unit words set smaller than the digits; the exact amount is the tooltip.
function money(el, n, signed) {
  el.replaceChildren();
  for (const part of shortKRW(n, signed).split(/(억|만|원)/)) {
    if (/^(억|만|원)$/.test(part)) { const u = document.createElement('small'); u.textContent = part; el.appendChild(u); }
    else if (part.trim()) el.append(part.trim());
  }
  el.title = won(n);
}
function kpi(label, n, {signed = false, delta, note = '', hero = false} = {}) {
  const el = document.createElement('div');
  el.className = 'kpi' + (hero ? ' hero' : '');
  el.innerHTML = '<div class="kpi-label"></div><div class="kpi-value"></div>';
  el.children[0].textContent = label;
  money(el.children[1], n, signed);
  if (signed) el.children[1].className += ' ' + tone(n);
  if (delta !== undefined) { const d = document.createElement('div'); d.className = 'kpi-delta ' + tone(delta); d.textContent = signedPct(delta); el.appendChild(d); }
  if (note) { const d = document.createElement('div'); d.className = 'kpi-note'; d.textContent = note; el.appendChild(d); }
  return el;
}
function part(label, n, share, note) {
  const el = document.createElement('div');
  el.className = 'part';
  el.innerHTML = '<div class="part-label"></div><div class="part-value"></div><div class="part-note"></div>';
  el.children[0].textContent = label;
  el.children[1].textContent = shortKRW(n);
  el.children[1].title = won(n);
  if (share !== null) { const s = document.createElement('span'); s.textContent = `${share.toFixed(0)}%`; el.children[1].appendChild(s); }
  el.children[2].textContent = note;
  el.children[2].title = note;
  return el;
}

// Auto-refresh only while this tab is shown and after a first successful load; a failure keeps the shown balances.
const pfStamp = document.createElement('p');
pfStamp.className = 'stamp';
$('pfStatus').after(pfStamp);
let pfPanel = null;
async function autoLoad(ctx) {
  if (loading || !data) return;
  loading = true;
  try {
    const res = await fetch('/api/portfolio', {cache: 'no-store', headers: autoHeaders(ctx)});
    const body = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(body.error || `HTTP ${res.status}`);
    data = body;
    render();
    drawTrend();
  } finally { loading = false; }
}
async function load(fresh = false) {
  if (loading) return;
  loading = true;
  loadTrend(); // in parallel: the store answers in well under a second, the balance often takes 15 s
  $('pfStatus').textContent = '나무 PLUG에서 잔고를 조회하는 중…';
  $('pfRefresh').disabled = true;
  // First load: show the body as a placeholder of the same shape so later sections do not jump when the balance arrives.
  if (!data) { $('pfBody').hidden = false; $('pfBody').classList.add('pf-loading'); $('pfBody').setAttribute('aria-busy', 'true'); }
  try {
    const res = await fetch('/api/portfolio' + (fresh ? '?fresh=1' : ''), {cache: 'no-store'});
    const body = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(body.error || `잔고 조회 실패 (HTTP ${res.status})`);
    data = body;
    render();
    pfPanel ??= refresher?.add({kind: 'portfolio', markets: ['KR', 'US'], tab: 'portfolio', run: autoLoad, stampEl: pfStamp});
    pfPanel?.loaded(true);
  } catch (error) {
    data = null;
    $('pfStatus').textContent = error.message || '잔고를 조회할 수 없습니다.';
    for (const id of ['pfCards', 'pfParts', 'pfTable', 'pfProducts', 'pfHeat']) $(id).replaceChildren();
    $('pfBody').hidden = true;
  } finally {
    loading = false;
    $('pfRefresh').disabled = false;
    $('pfBody').classList.remove('pf-loading'); $('pfBody').removeAttribute('aria-busy');
    drawTrend(); // today's point from the balance (or the note that it failed)
    loadTrend(); // and the store again, for today's write result
  }
}

// 자산 추이: the store's daily totals via this server (the store token never reaches the browser).
// Fetched as soon as the tab opens, not after the balance: the 나무 balance can take 15 s or more, and the chart
// used to sit empty all that time. When the balance arrives, drawTrend() puts today's point on the line.
// Any store problem only changes the status line; the rest of the tab is unaffected.
let history = null, trend = null, trendLoading = false;
async function loadTrend() {
  if (trendLoading) return;
  trendLoading = true;
  const status = $('pfTrendStatus');
  if (!history) status.textContent = '기록 저장소에서 일별 총자산을 불러오는 중…';
  try {
    const res = await fetch('/api/history?days=90', {cache: 'no-store'});
    const body = await res.json().catch(() => ({}));
    if (body.configured === false) { history = {configured: false}; return; }
    if (!res.ok) throw new Error(body.error || `HTTP ${res.status}`);
    history = {configured: true, rows: Array.isArray(body.rows) ? body.rows : [], lastWrite: body.lastWrite};
  } catch (error) {
    // Keep the rows already drawn; only say the refresh failed.
    history = history?.rows ? {...history, error: error.message} : {configured: true, error: error.message || '기록 저장소를 읽지 못했습니다.'};
  } finally {
    trendLoading = false;
    drawTrend();
  }
}
function drawTrend() {
  const status = $('pfTrendStatus'), out = $('pfTrend');
  if (!history) return;
  trend = null;
  if (!history.configured) { status.textContent = '기록 저장소가 설정되지 않아 추이가 없습니다. 루트 .env에 STORE_URL과 STORE_TOKEN을 넣고 서버를 다시 시작하면, 평일 장 마감 뒤와 잔고를 조회할 때 그날 총자산이 저장됩니다.'; out.replaceChildren(); return; }
  if (!history.rows) { status.textContent = history.error; out.replaceChildren(); return; }
  const today = new Intl.DateTimeFormat('en-CA', {timeZone: 'Asia/Seoul', year: 'numeric', month: '2-digit', day: '2-digit'}).format(new Date()).replaceAll('-', '');
  const points = trendPoints(history.rows, today, data?.totals.totalKRW);
  const {draw, text} = trendStatus(points, {balance: data ? 'ok' : loading ? 'loading' : 'failed', lastWrite: history.lastWrite});
  status.textContent = text + (history.error ? ` 새로 읽기 실패(${history.error}), 이전 기록을 보여 줍니다.` : '');
  if (!draw) { out.replaceChildren(); return; }
  trend = points;
  out.replaceChildren(trendChart(points, out.clientWidth || 640), trendTable(points));
}
function redrawTrend() {
  const chart = $('pfTrend').querySelector('.trend-chart');
  if (trend && chart && $('pfTrend').clientWidth) chart.replaceWith(trendChart(trend, $('pfTrend').clientWidth));
}

function render() {
  const t = data.totals;
  $('pfBody').hidden = false;
  // Numbered labels mean the masks collided, so only the count is shown up top.
  const accountText = data.accounts.some(a => a.startsWith('계좌')) ? `계좌 ${data.accounts.length}개` : `계좌 ${data.accounts.join(', ')}`;
  $('pfStatus').textContent = `${accountText}, ${new Date(data.receivedAt).toLocaleString('ko-KR', {month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit'})} 조회. 조회 전용입니다.${data.notes.length ? ' ' + data.notes.join(' ') : ''}`;
  const basis = marketBasis(data.receivedAt, [...new Set(data.holdings.filter(h => h.change !== null).map(h => h.market))]);
  const share = n => t.totalKRW > 0 ? n / t.totalKRW * 100 : null;
  $('pfCards').replaceChildren(
    kpi('총자산', t.totalKRW, {hero: true, note: '주식, 금융상품, 예수금(원화 환산) 합계'}),
    kpi('오늘 손익', t.dayProfitKRW, {signed: true, delta: t.dayProfitRate, note: `${basis || '등락률 없음'}. 주식만 합산${t.dayMissing ? `, ${t.dayMissing}종목은 등락률 없음` : ''}`}),
    kpi('총 평가손익', t.profitKRW, {signed: true, delta: t.profitRate, note: '주식 매입금액 대비'}),
  );
  $('pfParts').replaceChildren(
    part('주식', t.stocksKRW, share(t.stocksKRW), `${data.holdings.length}종목`),
    part('금융상품', t.productsKRW, share(t.productsKRW), `${data.products.length}건, 오늘 손익 제외`),
    part('예수금', t.cashKRW, share(t.cashKRW), data.cash.filter(c => c.amount).map(c => c.currency === 'KRW' ? `원화 ${num(c.amount, 0)}` : `${c.currency} ${num(c.amount)}${c.rate ? `(환율 ${num(c.rate, 1)})` : ''}`).join(', ') || '없음'),
  );
  $('pfParts').lastChild.lastChild.title = '외화 예수금은 나무 해외 예수금 응답의 기준환율(sby_bse_xcg_rt)로 원화 환산합니다. 해외 주식 평가금액은 나무가 준 원화 금액을 그대로 씁니다.';
  // The dashboard and market FX cards show this rate next to the quote-field rate, so both sources are named.
  const usd = data.cash.find(c => c.currency === 'USD' && c.rate);
  window.msPortfolioFx = usd ? {rate: usd.rate, receivedAt: data.receivedAt} : null;
  dispatchEvent(new Event('ms-portfolio-fx'));
  const multi = data.accounts.length > 1 ? ' multi' : '';
  const detail = $('pfDetail').getAttribute('aria-pressed') === 'true' ? ' show-detail' : '';
  const table = document.createElement('table');
  table.className = 'data-table' + multi + detail;
  table.innerHTML = '<thead><tr><th>종목</th><th>평가금액</th><th>오늘 손익</th><th>총 손익</th><th class="wcol">비중</th><th class="detail">수량</th><th class="detail">평균매입가</th><th class="detail">현재가</th><th class="acct">계좌</th></tr></thead>';
  const body = table.createTBody();
  for (const h of [...data.holdings].sort((a, b) => (b.valueKRW || 0) - (a.valueKRW || 0))) {
    const row = body.insertRow();
    nameCell(row, h.name, h.market === 'KR' ? h.code : `${h.market} ${h.code}`);
    cell(row, shortKRW(h.valueKRW), '', won(h.valueKRW));
    cell2(row, shortKRW(h.dayProfitKRW, true), signedPct(h.change), tone(h.change), won(h.dayProfitKRW));
    cell2(row, shortKRW(h.profitKRW, true), signedPct(h.profitRate), tone(h.profitKRW), h.avgPrice > 0 ? won(h.profitKRW) : '매입가 없음');
    cell(row, h.weight === null ? 'N/A' : `${h.weight.toFixed(1)}%`, 'wcol');
    cell(row, num(h.qty, 6), 'detail');
    cell(row, `${num(h.avgPrice)} ${h.currency}`, 'detail');
    cell(row, `${num(h.price)} ${h.currency}`, 'detail');
    cell(row, h.account, 'acct');
  }
  const foot = table.createTFoot().insertRow();
  cell(foot, '합계');
  cell(foot, shortKRW(t.stocksKRW), '', won(t.stocksKRW));
  cell2(foot, shortKRW(t.dayProfitKRW, true), signedPct(t.dayProfitRate), tone(t.dayProfitKRW), won(t.dayProfitKRW));
  cell2(foot, shortKRW(t.profitKRW, true), signedPct(t.profitRate), tone(t.profitKRW), won(t.profitKRW));
  cell(foot, '100%', 'wcol');
  for (const cls of ['detail', 'detail', 'detail', 'acct']) cell(foot, '', cls);
  $('pfTable').replaceChildren(table);
  if (!data.holdings.length) $('pfTable').textContent = '보유 종목이 없습니다.';
  const products = document.createElement('table');
  products.className = 'data-table' + multi;
  products.innerHTML = '<thead><tr><th>상품</th><th>평가금액</th><th>평가손익</th><th class="wcol">만기</th><th class="acct">계좌</th></tr></thead>';
  const productBody = products.createTBody();
  for (const p of [...data.products].sort((a, b) => b.valueKRW - a.valueKRW)) {
    const row = productBody.insertRow();
    nameCell(row, p.name, p.currency === 'KRW' ? p.category : `${p.category}, ${p.currency}`);
    cell(row, shortKRW(p.valueKRW), '', won(p.valueKRW));
    cell(row, shortKRW(p.profitKRW, true), tone(p.profitKRW), won(p.profitKRW));
    cell(row, p.maturity ? `${p.maturity.slice(0, 4)}-${p.maturity.slice(4, 6)}-${p.maturity.slice(6, 8)}` : '없음', 'wcol');
    cell(row, p.account, 'acct');
  }
  $('pfProducts').replaceChildren(products);
  if (!data.products.length) $('pfProducts').textContent = '주식 외 금융상품이 없습니다.';
  drawHeat();
  $('goalTarget').value ||= inputKRW(t.totalKRW * 1.2);
  $('cgStart').value ||= inputKRW(t.totalKRW);
  goalHint();
}

function drawHeat() {
  if (!data || $('pfHeat').clientWidth === 0) return;
  renderTreemap($('pfHeat'), data.holdings.map(h => ({value: h.valueKRW, change: h.change, label: h.name, sub: shortKRW(h.dayProfitKRW, true), title: `${h.name}: 평가 ${won(h.valueKRW)}, 오늘 ${signedPct(h.change)} (${won(h.dayProfitKRW)})`})));
}

// Echo how the typed amount was read, so "4억 5천" is never silently misread.
function goalHint() {
  const text = $('goalTarget').value, n = parseKRW(text), total = data?.totals.totalKRW;
  $('goalHint').textContent = n === null ? (text ? '금액을 읽을 수 없습니다. 예: 5억, 4억 5천만, 500,000,000' : '')
    : `${won(n)}${total > 0 ? `, 현재 총자산의 ${(n / total * 100).toFixed(0)}%` : ''}`;
}

function planGoal(event) {
  event?.preventDefault();
  const out = $('goalOut');
  if (!data) { out.textContent = '먼저 잔고를 조회하세요.'; return; }
  const target = parseKRW($('goalTarget').value);
  if (target === null) { out.textContent = '목표 총자산을 금액으로 입력하세요. 예: 5억, 4억 5천만, 500,000,000'; return; }
  const plan = planToTarget(data.holdings, data.products, data.cash, target);
  if (plan.error) { out.textContent = plan.error; return; }
  const sum = document.createElement('div');
  sum.className = 'pf-plan-sum';
  for (const [label, n] of [['필요 금액', plan.need], ['예수금(투입 가능)', plan.cash], [plan.deposit ? '추가 입금' : '남는 현금', plan.deposit || plan.left]]) {
    const d = document.createElement('div');
    d.textContent = label;
    const b = document.createElement('b');
    b.textContent = shortKRW(n);
    b.title = won(n);
    d.appendChild(b);
    sum.appendChild(d);
  }
  const table = document.createElement('table');
  table.className = 'data-table';
  table.innerHTML = '<thead><tr><th>종목·상품</th><th class="wcol">현재</th><th>목표</th><th>추가</th><th>필요 금액</th></tr></thead>';
  const body = table.createTBody();
  for (const r of plan.rows) {
    const row = body.insertRow();
    nameCell(row, r.name, `비중 ${r.weight.toFixed(1)}%`);
    cell(row, shortKRW(r.valueKRW), 'wcol', won(r.valueKRW));
    cell(row, shortKRW(r.goal), '', won(r.goal));
    cell(row, r.kind === 'stock' ? `${r.shares.toLocaleString('ko-KR')}주` : '예치');
    cell(row, shortKRW(r.cost), '', won(r.cost));
  }
  const note = document.createElement('p');
  note.className = 'muted';
  note.textContent = '현재가 기준입니다. 수수료, 세금, 환율 변동은 반영하지 않습니다.';
  out.replaceChildren(sum, table, note);
}

function planCompound(event) {
  event.preventDefault();
  const start = parseKRW($('cgStart').value), annualRate = Number($('cgRate').value), monthly = parseKRW($('cgMonthly').value), years = Math.round(Number($('cgYears').value));
  if (start === null || monthly === null || !Number.isFinite(annualRate) || annualRate <= -100 || !(years >= 1 && years <= 60)) { $('cgOut').textContent = '시작 금액과 적립금은 금액(예: 4억, 50만)으로, 연수익률은 -100% 초과, 기간은 1~60년으로 입력하세요.'; return; }
  const rows = compound({start, annualRate, monthly, years});
  const table = document.createElement('table');
  table.className = 'data-table';
  table.innerHTML = '<thead><tr><th>연차</th><th>납입 원금</th><th>예상 평가액</th><th>수익</th></tr></thead>';
  const body = table.createTBody();
  for (const r of rows.slice(1)) {
    const row = body.insertRow();
    cell(row, `${r.year}년`);
    cell(row, shortKRW(r.paid), '', won(r.paid));
    cell(row, shortKRW(r.value), '', won(r.value));
    cell(row, shortKRW(r.value - r.paid, true), tone(r.value - r.paid), won(r.value - r.paid));
  }
  const wrap = document.createElement('div');
  wrap.className = 'table-wrap';
  wrap.appendChild(table);
  const legend = document.createElement('p');
  legend.className = 'muted';
  legend.textContent = '실선은 예상 평가액, 점선은 납입 원금입니다.';
  $('cgOut').replaceChildren(lineChart(rows), legend, wrap);
}

function onTab() {
  if (location.hash === '#portfolio') { if (!data) load(); else { drawHeat(); redrawTrend(); } }
}
$('pfRefresh').onclick = () => load(true);
$('goalForm').onsubmit = planGoal;
$('goalTarget').oninput = goalHint;
$('goalPresets').onclick = event => {
  const k = Number(event.target.dataset?.grow);
  if (!k || !data) return;
  $('goalTarget').value = inputKRW(data.totals.totalKRW * k);
  goalHint();
  planGoal();
};
$('pfDetail').onclick = () => {
  const on = $('pfDetail').getAttribute('aria-pressed') !== 'true';
  $('pfDetail').setAttribute('aria-pressed', String(on));
  $('pfDetail').textContent = on ? '수량·단가 숨기기' : '수량·단가 보기';
  $('pfTable').querySelector('table')?.classList.toggle('show-detail', on);
};
$('cgForm').onsubmit = planCompound;
addEventListener('hashchange', onTab);
addEventListener('resize', drawHeat);
addEventListener('resize', redrawTrend);
onTab();
