// "자산 추이" card: daily total assets from the history store (GET /api/history), drawn like growup.mjs lineChart.
import { shortKRW, monthDay } from './format.mjs';

// Store rows (ascending by date) with today's point replaced by the balance on screen, so the line ends at the
// number above it even before the store has today's write. Without a balance (still loading, or failed) today's
// stored row stays: the server records it after the close even when nobody opens the tab.
export function trendPoints(rows, today, totalKRW) {
  const live = Number.isFinite(totalKRW);
  const points = rows.filter(r => !(live && r.date === today) && Number.isFinite(r.total_krw)).map(r => ({date: r.date, value: r.total_krw}));
  if (live) points.push({date: today, value: totalKRW});
  return points.sort((a, b) => a.date.localeCompare(b.date));
}

// The status line above the chart, and whether there is a line to draw (two or more days).
// balance: 'loading' | 'ok' | 'failed' (the 나무 balance can take 15 s or more; the chart does not wait for it).
export const RECORD_NOTE = '서버가 평일 16시(KST) 이후 하루 한 번 자동으로 기록하고, 잔고를 조회할 때도 그날 값을 고칩니다.';
export function trendStatus(points, {balance = 'ok', lastWrite = null} = {}) {
  const failed = lastWrite && !lastWrite.ok ? ` 마지막 저장 실패(${lastWrite.error}), 다음 조회나 자동 기록 때 다시 저장합니다.` : '';
  const today = balance === 'loading' ? ' 오늘 값은 잔고 조회가 끝나면 더합니다.' : balance === 'failed' ? ' 잔고 조회에 실패해 오늘 값은 빠졌습니다.' : ' 마지막 점은 위 총자산입니다.';
  if (!points.length) return {draw: false, text: `아직 기록이 없습니다. ${RECORD_NOTE}${failed}`};
  if (points.length === 1) return {draw: false, text: `기록이 ${monthDay(points[0].date)} 하루뿐이라 선을 그릴 수 없습니다. 이틀째 기록이 생기면 그래프가 나타납니다. ${RECORD_NOTE}${failed}`};
  return {draw: true, text: `최근 기록 ${points.length}일, 하루 한 점(그날 마지막 기록 값).${today}${failed}`};
}

// Rounded bounds so the line uses the height; total assets rarely move enough to read against a zero baseline.
export function valueRange(values) {
  const min = Math.min(...values), max = Math.max(...values), pad = Math.max((max - min) * 0.15, max * 0.005, 1);
  return {min: Math.max(0, min - pad), max: max + pad};
}

const won = n => `${Math.round(n).toLocaleString('ko-KR')}원`;
const signed = n => `${n > 0 ? '▲ ' : n < 0 ? '▼ ' : ''}${shortKRW(Math.abs(n))}`;

// SVG line with a crosshair readout on hover and on arrow keys (the chart is focusable).
// width: the container's pixel width, so 11px labels stay 11px on a phone.
export function trendChart(points, width = 640) {
  const w = Math.max(300, Math.round(width)), h = 220, left = 12, right = 84, top = 26, bottom = 30, {min, max} = valueRange(points.map(p => p.value));
  const x = i => left + (points.length === 1 ? (w - left - right) / 2 : i * (w - left - right) / (points.length - 1));
  const y = v => top + (max - v) / (max - min) * (h - top - bottom);
  const ns = 'http://www.w3.org/2000/svg', box = document.createElement('div'), svg = document.createElementNS(ns, 'svg');
  box.className = 'trend-chart';
  svg.setAttribute('viewBox', `0 0 ${w} ${h}`);
  svg.setAttribute('role', 'img');
  svg.setAttribute('tabindex', '0');
  svg.setAttribute('aria-label', `일별 총자산 그래프, ${monthDay(points[0].date)}부터 ${monthDay(points.at(-1).date)}까지 ${points.length}일. 좌우 화살표로 날짜별 값을 봅니다.`);
  const add = (tag, attrs, text, parent = svg) => { const e = document.createElementNS(ns, tag); for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v); if (text) e.textContent = text; parent.appendChild(e); return e; };
  for (const v of [max, min]) add('line', {x1: left, x2: w - right, y1: y(v), y2: y(v), stroke: '#e6eaf0'});
  add('text', {x: w - right + 8, y: y(max) + 4, 'font-size': 11, fill: '#6b7484'}, shortKRW(max));
  add('text', {x: w - right + 8, y: y(min) + 4, 'font-size': 11, fill: '#6b7484'}, shortKRW(min));
  add('text', {x: left, y: h - 8, 'font-size': 11, fill: '#6b7484'}, monthDay(points[0].date));
  if (points.length > 1) add('text', {x: w - right, y: h - 8, 'font-size': 11, fill: '#6b7484', 'text-anchor': 'end'}, monthDay(points.at(-1).date));
  add('path', {d: points.map((p, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)},${y(p.value).toFixed(1)}`).join(''), fill: 'none', stroke: '#2563eb', 'stroke-width': 2, 'stroke-linejoin': 'round', 'stroke-linecap': 'round'});
  const last = points.at(-1);
  add('circle', {cx: x(points.length - 1), cy: y(last.value), r: 4, fill: '#2563eb', stroke: 'white', 'stroke-width': 2});
  const hair = add('line', {y1: top - 8, y2: h - bottom, stroke: '#9aa5b3', 'stroke-width': 1, visibility: 'hidden'});
  const dot = add('circle', {r: 4.5, fill: '#2563eb', stroke: 'white', 'stroke-width': 2, visibility: 'hidden'});
  const tip = document.createElement('div');
  tip.className = 'trend-tip';
  tip.hidden = true;
  box.append(svg, tip);
  function show(i) {
    const p = points[i], prev = points[i - 1];
    for (const [e, k, v] of [[hair, 'x1', x(i)], [hair, 'x2', x(i)], [dot, 'cx', x(i)], [dot, 'cy', y(p.value)]]) e.setAttribute(k, v);
    hair.setAttribute('visibility', 'visible'); dot.setAttribute('visibility', 'visible');
    tip.replaceChildren();
    const b = document.createElement('b'); b.textContent = shortKRW(p.value); b.title = won(p.value);
    const s = document.createElement('span'); s.textContent = `${monthDay(p.date)}${prev ? `, 전 기록 대비 ${signed(p.value - prev.value)}` : ''}`;
    tip.append(b, s);
    tip.hidden = false;
    tip.style.left = `${x(i) / w * 100}%`;
    tip.classList.toggle('flip', x(i) > w * 0.6);
    svg.dataset.index = i;
  }
  const hide = () => { tip.hidden = true; hair.setAttribute('visibility', 'hidden'); dot.setAttribute('visibility', 'hidden'); };
  svg.addEventListener('pointermove', e => {
    const r = svg.getBoundingClientRect(), px = (e.clientX - r.left) / r.width * w;
    let best = 0;
    points.forEach((_, i) => { if (Math.abs(x(i) - px) < Math.abs(x(best) - px)) best = i; });
    show(best);
  });
  svg.addEventListener('pointerleave', hide);
  svg.addEventListener('blur', hide);
  svg.addEventListener('keydown', e => {
    const step = {ArrowLeft: -1, ArrowRight: 1}[e.key];
    if (!step) return;
    e.preventDefault();
    const i = svg.dataset.index === undefined ? points.length - 1 : Number(svg.dataset.index) + step;
    show(Math.max(0, Math.min(points.length - 1, i)));
  });
  return box;
}

// The same numbers as a table (newest first), for reading without the chart.
export function trendTable(points) {
  const details = document.createElement('details'), summary = document.createElement('summary'), table = document.createElement('table');
  summary.textContent = '표로 보기';
  table.className = 'data-table';
  table.innerHTML = '<thead><tr><th>날짜</th><th>총자산</th><th>전 기록 대비</th></tr></thead>';
  const body = table.createTBody();
  points.forEach((p, i) => {
    const row = body.insertRow(0), prev = points[i - 1];
    for (const [text, title] of [[monthDay(p.date), p.date], [shortKRW(p.value), won(p.value)], [prev ? signed(p.value - prev.value) : '', prev ? won(p.value - prev.value) : '']]) {
      const td = row.insertCell(); td.textContent = text; if (title) td.title = title;
    }
  });
  const wrap = document.createElement('div');
  wrap.className = 'table-wrap';
  wrap.appendChild(table);
  details.append(summary, wrap);
  return details;
}
