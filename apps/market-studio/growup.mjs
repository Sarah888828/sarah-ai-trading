// Grow-up calculators. Pure functions; the SVG chart is the only DOM code.
import { shortKRW } from './format.mjs';

// Grow the total assets to `target` at today's weights. Weights are over stocks + products; cash is not a
// weight but the money available to invest. Stocks buy whole shares (rounded down), products take the exact amount.
export function planToTarget(holdings, products, cash, target) {
  const sum = list => list.reduce((s, x) => s + (x || 0), 0);
  const stocks = holdings.filter(h => h.valueKRW > 0 && h.priceKRW > 0), deposits = products.filter(p => p.valueKRW > 0);
  const invested = sum(stocks.map(h => h.valueKRW)) + sum(deposits.map(p => p.valueKRW));
  const cashKRW = sum(cash.map(c => c.amountKRW));
  // Stocks without a price cannot be bought more; they stay as they are and still count toward the total.
  const fixed = sum(holdings.filter(h => !stocks.includes(h)).map(h => h.valueKRW));
  const current = invested + fixed + cashKRW;
  if (!invested) return {error: '평가금액이 있는 주식이나 금융상품이 없습니다.'};
  if (!(target > current)) return {error: `목표 금액은 현재 총자산(${Math.round(current).toLocaleString('ko-KR')}원)보다 커야 합니다.`};
  const scale = (target - fixed) / invested;
  const rows = [
    ...stocks.map(h => {
      const goal = h.valueKRW * scale, shares = Math.floor((goal - h.valueKRW) / h.priceKRW);
      return {kind: 'stock', name: h.name, code: h.code, weight: h.valueKRW / invested * 100, valueKRW: h.valueKRW, goal, priceKRW: h.priceKRW, shares, cost: shares * h.priceKRW};
    }),
    ...deposits.map(p => ({kind: 'product', name: p.name, code: p.category, weight: p.valueKRW / invested * 100, valueKRW: p.valueKRW, goal: p.valueKRW * scale, shares: null, cost: p.valueKRW * (scale - 1)})),
  ].sort((a, b) => b.valueKRW - a.valueKRW);
  const need = sum(rows.map(r => r.cost));
  return {rows, current, cash: cashKRW, need, deposit: Math.max(0, need - cashKRW), left: Math.max(0, cashKRW - need)};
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

export const chartMaxLabel = max => `최대 ${shortKRW(max)}`;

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
  add('text', {x: pad, y: 18, 'font-size': 11, fill: '#6e7787'}, chartMaxLabel(max));
  add('text', {x: pad, y: h - 12, 'font-size': 11, fill: '#6e7787'}, '0년');
  add('text', {x: w - pad, y: h - 12, 'font-size': 11, fill: '#6e7787', 'text-anchor': 'end'}, `${rows.at(-1).year}년`);
  return svg;
}
