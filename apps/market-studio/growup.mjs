// Grow-up calculators. Pure functions; the SVG chart is the only DOM code.

// Keep current weights, grow the stock total to `target`; whole shares only (rounded down).
export function planToTarget(holdings, target) {
  const usable = holdings.filter(h => h.valueKRW > 0 && h.priceKRW > 0);
  const current = usable.reduce((s, h) => s + h.valueKRW, 0);
  if (!current) return {error: '평가금액과 현재가가 있는 보유 종목이 없습니다.'};
  if (!(target > current)) return {error: `목표 금액은 현재 보유 평가액(${Math.round(current).toLocaleString('ko-KR')}원)보다 커야 합니다.`};
  const rows = usable.map(h => {
    const weight = h.valueKRW / current, goal = target * weight;
    const shares = Math.floor((goal - h.valueKRW) / h.priceKRW);
    return {name: h.name, code: h.code, weight: weight * 100, valueKRW: h.valueKRW, goal, priceKRW: h.priceKRW, shares, cost: shares * h.priceKRW};
  });
  const budget = target - current, spent = rows.reduce((s, r) => s + r.cost, 0);
  return {rows, current, budget, spent, left: budget - spent};
}

// Monthly compounding at the equivalent monthly rate; the contribution is added at each month end.
export function compound({start, annualRate, monthly, years}) {
  const r = (1 + annualRate / 100) ** (1 / 12) - 1;
  let value = start, paid = start;
  const rows = [{year: 0, value, paid}];
  for (let m = 1; m <= years * 12; m++) {
    value = value * (1 + r) + monthly;
    paid += monthly;
    if (m % 12 === 0) rows.push({year: m / 12, value, paid});
  }
  return rows;
}

export function lineChart(rows) {
  const w = 640, h = 220, pad = 36, max = Math.max(...rows.map(r => r.value), 1);
  const x = i => pad + i * (w - pad * 2) / Math.max(1, rows.length - 1), y = v => h - pad + (pad * 2 - h) * v / max;
  const path = key => rows.map((r, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)},${y(r[key]).toFixed(1)}`).join('');
  const ns = 'http://www.w3.org/2000/svg', svg = document.createElementNS(ns, 'svg');
  svg.setAttribute('viewBox', `0 0 ${w} ${h}`);
  svg.setAttribute('role', 'img');
  svg.setAttribute('aria-label', '연도별 예상 평가액과 납입 원금 그래프');
  const add = (tag, attrs, text) => { const e = document.createElementNS(ns, tag); for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v); if (text) e.textContent = text; svg.appendChild(e); };
  add('line', {x1: pad, y1: h - pad, x2: w - pad, y2: h - pad, stroke: '#dfe4ea'});
  add('path', {d: path('paid'), fill: 'none', stroke: '#9aa5b3', 'stroke-width': 2, 'stroke-dasharray': '5 4'});
  add('path', {d: path('value'), fill: 'none', stroke: '#2563eb', 'stroke-width': 2.5});
  add('text', {x: pad, y: 18, 'font-size': 11, fill: '#6e7787'}, `최대 ${Math.round(max / 1e4).toLocaleString('ko-KR')}만원`);
  add('text', {x: pad, y: h - 12, 'font-size': 11, fill: '#6e7787'}, '0년');
  add('text', {x: w - pad, y: h - 12, 'font-size': 11, fill: '#6e7787', 'text-anchor': 'end'}, `${rows.at(-1).year}년`);
  return svg;
}
