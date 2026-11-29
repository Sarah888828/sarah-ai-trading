// "내 자산" tab: read-only balance, holdings heatmap and grow-up calculators.
import { renderTreemap, pct } from './treemap.mjs';
import { planToTarget, compound, lineChart } from './growup.mjs';

const $ = id => document.getElementById(id);
const won = n => n === null || n === undefined || !Number.isFinite(n) ? 'N/A' : `${Math.round(n).toLocaleString('ko-KR')}원`;
const num = (n, digits = 2) => n === null || n === undefined || !Number.isFinite(n) ? 'N/A' : n.toLocaleString('ko-KR', {maximumFractionDigits: digits});
const tone = n => n > 0 ? 'up' : n < 0 ? 'down' : '';
let data = null, loading = false;

function cell(row, text, cls = '') {
  const td = document.createElement('td');
  td.textContent = text;
  if (cls) td.className = cls;
  row.appendChild(td);
}
function card(label, value, sub = '', cls = '') {
  const el = document.createElement('article');
  el.className = 'card market';
  el.innerHTML = '<div class="market-head"></div><div class="market-val"></div><div class="muted"></div>';
  el.children[0].textContent = label;
  el.children[1].textContent = value;
  el.children[1].className += cls ? ' ' + cls : '';
  el.children[2].textContent = sub;
  return el;
}

async function load() {
  if (loading) return;
  loading = true;
  $('pfStatus').textContent = '나무 PLUG에서 잔고를 조회하는 중…';
  $('pfRefresh').disabled = true;
  try {
    const res = await fetch('/api/portfolio', {cache: 'no-store'});
    const body = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(body.error || `잔고 조회 실패 (HTTP ${res.status})`);
    data = body;
    render();
  } catch (error) {
    data = null;
    $('pfStatus').textContent = error.message || '잔고를 조회할 수 없습니다.';
    for (const id of ['pfCards', 'pfTable', 'pfProducts', 'pfHeat', 'pfCash']) $(id).replaceChildren();
    $('pfBody').hidden = true;
  } finally {
    loading = false;
    $('pfRefresh').disabled = false;
  }
}

function render() {
  const t = data.totals;
  $('pfBody').hidden = false;
  $('pfStatus').textContent = `계좌 ${data.accounts.join(', ')} · 수신 ${new Date(data.receivedAt).toLocaleString('ko-KR')} · 조회 전용${data.notes.length ? ' · ' + data.notes.join(' ') : ''}`;
  $('pfCards').replaceChildren(
    card('총평가액', won(t.totalKRW), '주식 + 금융상품 + 예수금(원화 환산)'),
    card('보유 주식', won(t.stocksKRW), `${data.holdings.length}종목`),
    card('금융상품', won(t.productsKRW), `${data.products.length}건 · 발행어음 등 비주식 상품`),
    card('주식 평가손익', won(t.profitKRW), pct(t.profitRate), tone(t.profitKRW)),
    card('예수금', won(t.cashKRW), data.cash.map(c => `${c.currency} ${num(c.amount)}`).join(' · ') || '없음'),
  );
  const table = document.createElement('table');
  table.className = 'data-table';
  table.innerHTML = '<thead><tr><th>계좌</th><th>종목</th><th>수량</th><th>평균매입가</th><th>현재가</th><th>평가금액</th><th>평가손익</th><th>수익률</th><th>당일</th><th>비중</th></tr></thead>';
  const body = document.createElement('tbody');
  for (const h of [...data.holdings].sort((a, b) => (b.valueKRW || 0) - (a.valueKRW || 0))) {
    const row = document.createElement('tr');
    cell(row, h.account);
    cell(row, `${h.name} (${h.market === 'KR' ? '' : h.market + ' '}${h.code})`);
    cell(row, num(h.qty, 6));
    cell(row, `${num(h.avgPrice)} ${h.currency}`);
    cell(row, `${num(h.price)} ${h.currency}`);
    cell(row, won(h.valueKRW));
    cell(row, won(h.profitKRW), tone(h.profitKRW));
    cell(row, pct(h.profitRate), tone(h.profitRate));
    cell(row, pct(h.change), tone(h.change));
    cell(row, h.weight === null ? 'N/A' : `${h.weight.toFixed(1)}%`);
    body.appendChild(row);
  }
  table.appendChild(body);
  $('pfTable').replaceChildren(table);
  if (!data.holdings.length) $('pfTable').textContent = '보유 종목이 없습니다.';
  const products = document.createElement('table');
  products.className = 'data-table';
  products.innerHTML = '<thead><tr><th>계좌</th><th>분류</th><th>상품명</th><th>평가금액(원)</th><th>평가손익(원)</th><th>통화</th><th>만기</th></tr></thead>';
  const productBody = products.createTBody();
  for (const p of [...data.products].sort((a, b) => b.valueKRW - a.valueKRW)) {
    const row = productBody.insertRow();
    cell(row, p.account); cell(row, p.category); cell(row, p.name); cell(row, won(p.valueKRW)); cell(row, won(p.profitKRW), tone(p.profitKRW)); cell(row, p.currency);
    cell(row, p.maturity ? `${p.maturity.slice(0, 4)}-${p.maturity.slice(4, 6)}-${p.maturity.slice(6, 8)}` : 'N/A');
  }
  $('pfProducts').replaceChildren(products);
  if (!data.products.length) $('pfProducts').textContent = '주식 외 금융상품이 없습니다.';
  drawHeat();
  $('goalTarget').placeholder = String(Math.round((t.stocksKRW || 0) * 1.5));
  $('cgStart').value ||= String(Math.round(t.totalKRW || 0));
}

function drawHeat() {
  if (!data || $('pfHeat').clientWidth === 0) return;
  renderTreemap($('pfHeat'), data.holdings.map(h => ({value: h.valueKRW, change: h.change, label: h.name, title: `${h.name} · 평가 ${won(h.valueKRW)} · 당일 ${pct(h.change)}`})));
}

function planGoal(event) {
  event.preventDefault();
  const out = $('goalOut');
  if (!data) { out.textContent = '먼저 잔고를 조회하세요.'; return; }
  const plan = planToTarget(data.holdings, Number($('goalTarget').value));
  if (plan.error) { out.textContent = plan.error; return; }
  const table = document.createElement('table');
  table.className = 'data-table';
  table.innerHTML = '<thead><tr><th>종목</th><th>비중</th><th>현재 평가</th><th>목표 금액</th><th>추가 매수</th><th>필요 금액</th></tr></thead>';
  const body = document.createElement('tbody');
  for (const r of plan.rows) {
    const row = document.createElement('tr');
    cell(row, r.name); cell(row, `${r.weight.toFixed(1)}%`); cell(row, won(r.valueKRW)); cell(row, won(r.goal)); cell(row, `${r.shares.toLocaleString('ko-KR')}주`); cell(row, won(r.cost));
    body.appendChild(row);
  }
  table.appendChild(body);
  const summary = document.createElement('p');
  summary.className = 'muted';
  summary.textContent = `추가 투입 ${won(plan.budget)} 중 매수 ${won(plan.spent)}, 남는 현금 ${won(plan.left)} · 현재 예수금 ${won(data.totals.cashKRW)}`;
  out.replaceChildren(table, summary);
}

function planCompound(event) {
  event.preventDefault();
  const start = Number($('cgStart').value), annualRate = Number($('cgRate').value), monthly = Number($('cgMonthly').value), years = Math.round(Number($('cgYears').value));
  if (![start, annualRate, monthly].every(Number.isFinite) || start < 0 || monthly < 0 || annualRate <= -100 || !(years >= 1 && years <= 60)) { $('cgOut').textContent = '시작 금액·적립금은 0 이상, 연수익률은 -100% 초과, 기간은 1~60년으로 입력하세요.'; return; }
  const rows = compound({start, annualRate, monthly, years});
  const table = document.createElement('table');
  table.className = 'data-table';
  table.innerHTML = '<thead><tr><th>연차</th><th>납입 원금</th><th>예상 평가액</th><th>수익</th></tr></thead>';
  const body = document.createElement('tbody');
  for (const r of rows.slice(1)) {
    const row = document.createElement('tr');
    cell(row, `${r.year}년`); cell(row, won(r.paid)); cell(row, won(r.value)); cell(row, won(r.value - r.paid), tone(r.value - r.paid));
    body.appendChild(row);
  }
  table.appendChild(body);
  const wrap = document.createElement('div');
  wrap.className = 'table-wrap';
  wrap.appendChild(table);
  const legend = document.createElement('p');
  legend.className = 'muted';
  legend.textContent = '실선: 예상 평가액 · 점선: 납입 원금';
  $('cgOut').replaceChildren(lineChart(rows), legend, wrap);
}

function onTab() {
  if (location.hash === '#portfolio') { if (!data) load(); else drawHeat(); }
}
$('pfRefresh').onclick = load;
$('goalForm').onsubmit = planGoal;
$('cgForm').onsubmit = planCompound;
addEventListener('hashchange', onTab);
addEventListener('resize', drawHeat);
onTab();
