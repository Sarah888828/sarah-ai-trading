// 전략 연구소 > 리서치: 리포트의 업종 배분을 기준일부터 실제 가격으로 따라간 성과(/api/research/portfolio)와
// 수출 모멘텀 규칙 백테스트(/api/research/export-momentum). Display only; no order code anywhere.
const $ = id => document.getElementById(id);
const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text !== undefined) e.textContent = text; return e; };
const pct = (v, d = 1) => v === null || v === undefined || !Number.isFinite(v) ? '–' : `${v > 0 ? '+' : v < 0 ? '−' : ''}${Math.abs(v * 100).toFixed(d)}%`;
const share = (v, d = 1) => v === null || v === undefined || !Number.isFinite(v) ? '–' : `${(v * 100).toFixed(d)}%`;
const num = (v, d = 2) => v === null || v === undefined || !Number.isFinite(v) ? '–' : v.toFixed(d);
const md = d => d ? `${d.slice(0, 4)}.${+d.slice(4, 6)}.${+d.slice(6)}` : '–';
const ymLabel = m => m ? `${m.slice(0, 4)}년 ${+m.slice(4, 6)}월` : '–';
const tone = v => v > 0 ? 'up' : v < 0 ? 'down' : '';
const tok = n => getComputedStyle(document.documentElement).getPropertyValue(n).trim();

function table(head, rows, {numericFrom = 1} = {}) {
  const wrap = el('div', 'table-wrap'), t = el('table', 'data-table'), thead = el('thead'), tr = el('tr');
  head.forEach(h => tr.append(el('th', '', h))); thead.append(tr); t.append(thead);
  const tb = el('tbody');
  for (const r of rows) {
    const row = el('tr');
    r.forEach((c, i) => { const td = el('td'); if (c instanceof Node) td.append(c); else if (c && typeof c === 'object') { td.textContent = c.text; if (c.cls) td.className = c.cls; if (c.title) td.title = c.title; } else td.textContent = c ?? '–'; if (i < numericFrom) td.style.textAlign = 'left'; row.append(td); });
    tb.append(row);
  }
  t.append(tb); wrap.append(t); return wrap;
}
const kpis = items => { const box = el('div', 'rs-kpis'); for (const [label, value, cls] of items) { const d = el('div'); d.append(el('span', '', label), el('b', cls || '', value)); box.append(d); } return box; };

// Line chart of growth curves (1 = start). series: [{name, points: [{date, value}], color, dash}]
function lineChart(series, {height = 220} = {}) {
  const ns = 'http://www.w3.org/2000/svg', W = 720, H = height, L = 46, R = 12, T = 12, B = 24;
  const svg = document.createElementNS(ns, 'svg'); svg.setAttribute('viewBox', `0 0 ${W} ${H}`); svg.setAttribute('class', 'rs-chart'); svg.setAttribute('role', 'img');
  const all = series.flatMap(s => s.points), dates = [...new Set(all.map(p => p.date))].sort();
  if (!dates.length) return svg;
  const vals = all.map(p => p.value), lo = Math.min(...vals), hi = Math.max(...vals), span = hi - lo || 1;
  const x = d => L + (W - L - R) * (dates.length === 1 ? 0.5 : dates.indexOf(d) / (dates.length - 1)), y = v => T + (H - T - B) * (1 - (v - lo) / span);
  const add = (name, attrs, text) => { const e = document.createElementNS(ns, name); for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v); if (text !== undefined) e.textContent = text; svg.append(e); return e; };
  for (let i = 0; i <= 4; i++) {
    const v = lo + span * i / 4, yy = y(v);
    add('line', {x1: L, x2: W - R, y1: yy, y2: yy, stroke: tok('--chart-grid') || '#ddd', 'stroke-width': 1});
    add('text', {x: L - 6, y: yy + 4, 'text-anchor': 'end', 'font-size': 11, fill: tok('--chart-axis') || '#888'}, pct(v - 1, 0));
  }
  const base = y(1); if (base >= T && base <= H - B) add('line', {x1: L, x2: W - R, y1: base, y2: base, stroke: tok('--outline-strong') || '#aaa', 'stroke-width': 1});
  add('text', {x: L, y: H - 6, 'font-size': 11, fill: tok('--chart-axis') || '#888'}, md(dates[0]));
  add('text', {x: W - R, y: H - 6, 'text-anchor': 'end', 'font-size': 11, fill: tok('--chart-axis') || '#888'}, md(dates.at(-1)));
  for (const s of series) {
    if (!s.points.length) continue;
    add('path', {d: s.points.map((p, i) => `${i ? 'L' : 'M'}${x(p.date).toFixed(1)},${y(p.value).toFixed(1)}`).join(''), fill: 'none', stroke: s.color, 'stroke-width': s.width || 2, 'stroke-dasharray': s.dash || '', 'stroke-linejoin': 'round'});
  }
  svg.setAttribute('aria-label', series.map(s => `${s.name} ${pct((s.points.at(-1)?.value ?? 1) - 1)}`).join(', '));
  return svg;
}
const legend = series => { const box = el('div', 'rs-legend'); for (const s of series) { const span = el('span'); const i = el('i'); i.style.background = s.color; span.append(i, document.createTextNode(`${s.name} ${pct((s.points.at(-1)?.value ?? 1) - 1)}`)); box.append(span); } return box; };

// ---------- 리서치 포트폴리오 ----------
async function loadPortfolio(id = '') {
  $('rsPortStatus').textContent = '가격을 불러오는 중';
  try {
    const r = await fetch('/api/research/portfolio' + (id ? `?id=${encodeURIComponent(id)}` : ''), {cache: 'no-store'}), d = await r.json();
    if (!r.ok) throw new Error(d.error || '불러오지 못했습니다.');
    renderPortfolio(d);
  } catch (err) { $('rsPortStatus').textContent = err.message; }
}
function renderPortfolio(d) {
  const p = d.perf, box = $('rsPort');
  $('rsPortTitle').textContent = `리서치 포트폴리오: ${d.title}`;
  box.replaceChildren();
  if (d.portfolios.length > 1) {
    const sel = el('select'); sel.setAttribute('aria-label', '리포트 고르기');
    for (const x of d.portfolios) { const o = el('option', '', `${x.title} (${x.date})`); o.value = x.id; o.selected = x.id === d.id; sel.append(o); }
    sel.onchange = () => loadPortfolio(sel.value); box.append(sel);
  }
  if (!p) { $('rsPortStatus').textContent = '기준일 이후 가격이 아직 없습니다.'; return; }
  $('rsPortStatus').textContent = `${md(p.base)} 종가에 샀다고 보고 ${md(p.end)} 종가까지 (리밸런싱 없이 보유)${d.mock ? ' · 모의 데이터' : ''}`;
  box.append(kpis([['포트폴리오', pct(p.ret, 2), tone(p.ret)], ['코스피', pct(p.kospi, 2), tone(p.kospi)], ['차이', `${p.excess >= 0 ? '+' : '−'}${Math.abs(p.excess * 100).toFixed(2)}%p`, tone(p.excess)]]));
  const series = [{name: '포트폴리오', points: p.curve, color: tok('--primary') || '#1a73e8'}, {name: '코스피', points: p.bench, color: tok('--on-surface-subtle') || '#888', dash: '5 4'}];
  box.append(legend(series), lineChart(series));
  box.append(el('p', 'rs-sub', '업종 비중과 기준일 이후 수익률'));
  const bars = el('div', 'rs-bars');
  for (const s of p.sectors) { const b = el('div', 'bar'), i = el('i'); i.style.width = `${s.weight / Math.max(...p.sectors.map(z => z.weight)) * 100}%`; b.append(i); bars.append(el('span', '', s.name), b, el('span', '', share(s.weight, 0))); }
  box.append(bars);
  box.append(table(['업종', '비중', '업종 수익률', '포트폴리오 기여'], p.sectors.map(s => [s.name, share(s.weight, 0), {text: pct(s.ret), cls: tone(s.ret)}, {text: pct(s.contribution, 2), cls: tone(s.contribution)}])));
  box.append(el('p', 'rs-sub', '구성 종목'));
  box.append(table(['업종', '종목', '비중', '업종 안 비중', `기준가(${md(p.base)})`, '최근 종가', '수익률', '기여'], p.rows.map(r => [r.sector, `${r.name}${r.market === 'KOSDAQ' ? ' (코스닥)' : ''}`, share(r.weight), share(r.inSector, 1), r.base ? r.base.toLocaleString('ko-KR') : '가격 없음', r.last ? `${r.last.toLocaleString('ko-KR')} (${md(r.lastDate).slice(5)})` : '–', {text: pct(r.ret), cls: tone(r.ret)}, {text: pct(r.contribution, 2), cls: tone(r.contribution)}]), {numericFrom: 2}));
  if (p.missingAtBase.length || d.failed.length) box.append(el('p', 'rs-warn', `기준일 가격이 없어 빠진 종목: ${[...new Set([...p.missingAtBase, ...d.failed])].join(', ')} (비중은 남은 종목에 나눔)`));
  $('rsPortSource').textContent = `출처: ${d.source.broker} 「${d.source.report}」(${d.source.date}) ${d.source.pages}. 업종 비중과 구성 종목은 리포트에서 가져왔고, ${d.note} 가격: 종목은 ${d.priceSources.join(', ') || '–'}, 코스피는 ${d.kospiSource}. 리포트의 그림과 문장은 옮기지 않았습니다.`;
}

// ---------- 수출 모멘텀 ----------
let pollTimer = null;
async function loadExport(fresh = false) {
  clearTimeout(pollTimer);
  try {
    const r = await fetch('/api/research/export-momentum' + (fresh ? '?fresh=1' : ''), {cache: 'no-store'}), d = await r.json();
    if (!r.ok) throw new Error(d.error || '불러오지 못했습니다.');
    if (d.status === 'running') {
      const pr = d.progress || {};
      $('rsExportStatus').textContent = `가격을 모으는 중 ${pr.done || 0}/${pr.total || '?'} (처음에는 몇 분 걸릴 수 있습니다)`;
      $('rsExportBar').hidden = false; $('rsExportBar').firstElementChild.style.width = `${pr.total ? pr.done / pr.total * 100 : 3}%`;
      pollTimer = setTimeout(() => loadExport(), 1500); return;
    }
    $('rsExportBar').hidden = true;
    if (d.status === 'error') throw new Error(d.error);
    renderExport(d.result);
  } catch (err) { $('rsExportStatus').textContent = err.message; }
}
function renderExport(x) {
  const box = $('rsExport'); box.replaceChildren();
  if (x.error) { $('rsExportStatus').textContent = x.error; return; }
  const g = x.metrics.gross, n = x.metrics.net, b = x.metrics.bench, ex = x.data.exports;
  $('rsExportStatus').textContent = `${md(g.from)} ~ ${md(g.to)} 백테스트 · 비교: ${x.data.benchmark}${x.mock ? ' · 모의 데이터' : ''}`;
  // 규칙
  const rules = el('ul', 'mk-src'); rules.style.cssText = 'line-height:1.7;padding-left:18px;margin:4px 0';
  for (const t of [
    '매달 16일(휴장이면 다음 거래일) 종가에 편성합니다. 신호는 그 전달까지의 수출 통계로만 만듭니다.',
    '품목군 35개마다 최근 3개월 수출 합계를 1년 전 같은 3개월과 비교합니다(조선·방산은 24개월). 종목 신호는 연결된 품목군 신호의 평균입니다.',
    '코스피 종목 중 신호 상위 35%만 삽니다(공매도 없음). 경계에 같은 신호가 여럿이면 모두 넣습니다.',
    '비중은 시가총액 비례, 편성일에 한 종목 20%를 넘지 않게 자릅니다. 한 번 편성하면 3개월 보유하고, 겹친 세 묶음을 1/3씩 들고 갑니다(보유 중 비중 변화는 그대로).',
    `거래비용: 리포트는 빼지 않았습니다. 여기서는 빼지 않은 값과 편도 ${(x.rules.oneWayCost * 100).toFixed(1)}%를 매매 금액에 뺀 값을 함께 보여 줍니다. 배당은 넣지 않았습니다.`,
  ]) rules.append(el('li', '', t));
  box.append(el('p', 'rs-sub', '규칙(리포트 43쪽)'), rules);
  // 데이터 상태
  const st = [];
  st.push(`수출 통계: ${ymLabel(ex.from)} ~ ${ymLabel(ex.to)} (${ex.sources.comtrade?.from ? `UN Comtrade ${ymLabel(ex.sources.comtrade.from)}~${ymLabel(ex.sources.comtrade.to)}` : ''}${ex.sources.customs?.from ? `, 관세청 ${ymLabel(ex.sources.customs.from)}~${ymLabel(ex.sources.customs.to)}` : ''}).`);
  st.push(`가장 최근 편성: ${ymLabel(x.lastFormation.month)} (${md(x.lastFormation.date)}). 다음 편성에는 ${ymLabel(ex.nextFormationNeeds)} 수출 통계가 필요합니다.`);
  st.push(`종목 연결: 후보 ${x.data.mapping.candidates ?? '–'}개 중 코스피 ${x.data.mapping.mapped}개 기업(리포트는 116개), 가격이 있는 기업 ${x.data.prices.stocks}개.`);
  box.append(el('p', 'rs-sub', '데이터'));
  for (const t of st) box.append(el('p', 'rs-note', t));
  if (!ex.sources.customs?.from) box.append(el('p', 'rs-warn', `관세청 월별 품목 통계(공공데이터포털) 키가 없어 UN Comtrade만 썼습니다. Comtrade의 한국 월별 자료는 관세청보다 몇 달 늦게 올라와, 지금 보유 종목은 ${ymLabel(x.lastFormation.month)} 편성 기준입니다. 키를 넣으면 지난달까지 채워집니다.`));
  if (x.data.benchmarkNote) box.append(el('p', 'rs-warn', x.data.benchmarkNote));
  // 성과
  box.append(el('p', 'rs-sub', '성과'));
  box.append(kpis([['연복리(비용 전)', pct(g.cagr), tone(g.cagr)], [`연복리(비용 ${(x.rules.oneWayCost * 100).toFixed(1)}% 뒤)`, pct(n.cagr), tone(n.cagr)], [x.data.benchmark.replace(/ 가격$/, ''), pct(b.cagr), tone(b.cagr)], ['샤프(전략 / 비교)', `${num(g.sharpe)} / ${num(b.sharpe)}`], ['시장보다 나은 달', share(g.hit, 0)]]));
  const series = [{name: '전략(비용 전)', points: x.curve, color: tok('--primary') || '#1a73e8'}, {name: '전략(비용 뒤)', points: x.curveNet, color: tok('--rise') || '#d33', dash: '2 3', width: 1.5}, {name: x.data.benchmark, points: x.bench, color: tok('--on-surface-subtle') || '#888', dash: '5 4'}];
  box.append(legend(series), lineChart(series, {height: 240}));
  const R = x.reportNumbers;
  box.append(table(['지표', '전략(비용 전)', '전략(비용 뒤)', '비교 지수', `리포트 전략 / 시장 (${R.period})`], [
    ['기간 누적', pct(g.total), pct(n.total), pct(b.total), '–'],
    ['연복리', pct(g.cagr), pct(n.cagr), pct(b.cagr), `${pct(R.cagr)} / ${pct(R.marketCagr)}`],
    ['변동성(연)', share(g.vol), share(n.vol), share(b.vol), '–'],
    ['샤프(연 평균 ÷ 변동성)', num(g.sharpe), num(n.sharpe), num(b.sharpe), `${R.sharpe} / ${R.marketSharpe}`],
    ['최대 낙폭', pct(g.mdd), pct(n.mdd), pct(b.mdd), '–'],
    ['시장보다 나은 달', share(g.hit, 0), share(n.hit, 0), '–', share(R.hit, 1)],
    ['상승한 달 참여(배)', num(g.upCapture), num(n.upCapture), '–', '1.22'],
    ['하락한 달 참여(배)', num(g.downCapture), num(n.downCapture), '–', '0.96'],
  ]));
  box.append(el('p', 'rs-note', `연 회전율 약 ${share(x.metrics.turnoverPerYear, 0)}(매수+매도), 편도 ${(x.rules.oneWayCost * 100).toFixed(1)}% 가정 시 연 약 ${(x.metrics.costPerYear * 100).toFixed(2)}%p 비용. 리포트와 기간·종목 수·가격 자료가 달라 숫자를 바로 비교할 수 없습니다(아래 「리포트와 다른 점」).`));
  // 과적합 검사
  box.append(el('p', 'rs-sub', '견고성 검사'));
  box.append(el('p', 'rs-note', '규칙에 맞춘 값이 없으므로(학습 단계 없음) 기간을 앞 2/3과 뒤 1/3로 나눠 따로 재고, 리포트 기본값 주변으로 규칙을 바꿔도 비슷한지 봅니다.'));
  const c = x.checks;
  box.append(table(['구간', '기간', '전략 누적', '비교 누적', '전략 샤프', '시장보다 나은 달'], [['앞 2/3', c.inSample.strategy, c.inSample.bench], ['뒤 1/3', c.outOfSample.strategy, c.outOfSample.bench]].map(([l, s, bb]) => [l, `${md(s.from)}~${md(s.to)}`, {text: pct(s.total), cls: tone(s.total)}, {text: pct(bb.total), cls: tone(bb.total)}, num(s.sharpe), share(s.hit, 0)]), {numericFrom: 2}));
  box.append(table(['규칙 바꾸기(비용 전)', '연복리', '누적', '샤프', '시장보다 나은 달', '비교 지수보다'], c.variants.map(v => v.error ? [v.label, v.error, '', '', '', ''] : [v.label, pct(v.cagr), pct(v.total), num(v.sharpe), share(v.hit, 0), {text: v.beat ? '높음' : '낮음', cls: v.beat ? 'up' : 'down'}])));
  box.append(table(['연도', '전략(비용 전)', '비교 지수', '차이'], x.yearly.map((y, i, all) => [`${y.year}${i === 0 ? ` (${+y.from.slice(4, 6)}월부터)` : ""}${i === all.length - 1 && y.to.slice(4, 6) !== "12" ? ` (${+y.to.slice(4, 6)}월까지)` : ""}`, {text: pct(y.r), cls: tone(y.r)}, {text: pct(y.bench), cls: tone(y.bench)}, {text: y.bench === null ? '–' : `${(y.r - y.bench) >= 0 ? '+' : '−'}${Math.abs((y.r - y.bench) * 100).toFixed(1)}%p`, cls: tone(y.r - y.bench)}])));
  // 현재 보유
  box.append(el('p', 'rs-sub', `지금 들고 있는 종목 (${md(x.holdingsDate)} 종가 기준, 겹친 묶음 ${x.activeTranches}개 평균)`));
  box.append(table(['종목', '품목군', '최근 편성 신호', '비중'], x.holdings.slice(0, 30).map(h => [h.name, h.groups.join(', '), {text: h.signal === null ? '–' : pct(h.signal), cls: tone(h.signal)}, share(h.weight)])));
  if (x.holdings.length > 30) box.append(el('p', 'rs-note', `외 ${x.holdings.length - 30}종목(합계 ${share(x.holdings.slice(30).reduce((s, h) => s + h.weight, 0))})`));
  // 품목군 신호
  const det = el('details'); det.append(el('summary', '', `품목군 35개 신호 (${ymLabel(x.lastFormation.month)} 편성, "–"는 자료 없음이며 0%와 다름)`));
  det.append(table(['품목군', '업종', 'HS 코드 수', '신호', '연결 종목 수'], x.groups.map(gr => [gr.name + (gr.window !== 3 ? ` (${gr.window}개월)` : ''), gr.sector, gr.hs ? String(gr.hs) : {text: '0', title: gr.heldBack || ''}, gr.heldBack ? {text: '– (보류)', title: gr.heldBack} : gr.hsRevision ? {text: '– (HS 개정 구간)', title: 'HS 코드 개정 전후를 비교하게 되어 신호를 만들지 않음'} : {text: gr.signal === null ? '–' : pct(gr.signal), cls: tone(gr.signal)}, String(gr.stocks)])));
  box.append(det);
  const mapDet = el('details'); mapDet.append(el('summary', '', '종목 연결 근거 보기(사업보고서 문구)'));
  mapDet.ontoggle = () => { if (mapDet.open && !mapDet.dataset.loaded) { mapDet.dataset.loaded = '1'; loadMapping(mapDet); } };
  box.append(mapDet);
  // 리포트와 다른 점
  const diff = el('ul', 'mk-src'); diff.style.cssText = 'line-height:1.7;padding-left:18px';
  for (const t of [
    `기간: 리포트는 ${R.period}, 여기는 가격·수출 자료가 있는 ${md(g.from)}~${md(g.to)}입니다.${g.months < 60 ? " 짧은 기간은 한두 해의 장세(반도체 급등 등)에 크게 흔들립니다." : ""}`,
    `종목: 리포트는 사업보고서 매핑으로 코스피 116개를 썼고, 여기는 공개 사업보고서 품목 표에서 그대로 찾은 ${x.data.mapping.mapped}개입니다. 지금 상장된 기업을 최근 사업보고서로 연결해 과거 전체에 썼으므로, 그 사이 상장폐지된 기업이 빠지고(생존 편향) 과거에 없던 제품 연결이 들어갈 수 있습니다.`,
    '품목군: 리포트의 HS 코드 245개 목록이 공개되지 않아, 품목군 이름에 맞춰 HS 코드를 직접 골랐습니다. 세 품목군은 비워 뒀습니다.',
    `수출 통계: 리포트는 관세청 자료(TRASS)를 썼고, 여기는 ${ex.sources.customs?.from ? '관세청 자료와 ' : ''}UN Comtrade를 썼습니다. 신호는 통계가 제때 나왔다고 보고 만들었습니다(실제 Comtrade는 늦음).`,
    `가격: ${(x.priceSources || []).join(', ') || '–'}. 시가총액은 종목마스터의 최근 시가총액을 가격 변화로 되돌려 추정했습니다(그 사이 주식 수 변화는 반영 못 함).`,
  ]) diff.append(el('li', '', t));
  box.append(el('p', 'rs-sub', '리포트와 다른 점'), diff);
  const again = el('button', 'small-btn', '다시 계산'); again.onclick = () => loadExport(true); box.append(again);
  $('rsExportSource').textContent = `출처: ${x.source.broker} 「${x.source.report}」(${x.source.date}) ${x.source.pages}. 규칙만 가져왔고 숫자는 이 화면이 직접 계산했습니다. 리포트의 그림과 문장은 옮기지 않았습니다. 과거 시뮬레이션이며 미래 수익을 보장하지 않습니다.`;
}
async function loadMapping(holder) {
  try {
    const d = await (await fetch('/api/research/export-mapping', {cache: 'no-store'})).json();
    const names = Object.fromEntries(d.groups.groups.map(g => [g.id, g.name]));
    const rows = [];
    for (const c of d.mapping.companies) {
      for (const l of c.links) rows.push([c.name, names[l.group], {text: l.quote, cls: 'rs-quote'}, l.revenueShare === null ? '–' : share(l.revenueShare, 0), c.exportKrw === null ? '–(미기재)' : share(c.exportShare, 0), l.source]);
      for (const h of c.heldBack) rows.push([c.name, `보류: ${(h.groups || [h.group]).map(g => names[g]).join(', ')}`, {text: `${h.quote} — ${h.reason}`, cls: 'rs-quote'}, '', '', '보류']);
    }
    holder.append(el('p', 'rs-note', `${d.mapping.about} 기업 ${d.mapping.candidates}개를 살펴 ${d.mapping.mapped}개를 연결했습니다(${md((d.mapping.generatedAt || '').slice(0, 10).replaceAll('-', ''))}).`), table(['기업', '품목군', '근거(사업보고서 품목 표의 행)', '매출 비중', '수출 비중', '출처'], rows, {numericFrom: 3}));
  } catch { holder.append(el('p', 'rs-note', '매핑 파일을 불러오지 못했습니다.')); }
}

// Load when the 전략 연구소 tab is first shown.
let started = false;
function start() { if (started || location.hash.slice(1).split('/')[0] !== 'lab') return; started = true; loadPortfolio(); loadExport(); }
document.querySelectorAll('[data-rs-jump]').forEach(a => a.addEventListener('click', e => { e.preventDefault(); $(a.dataset.rsJump)?.scrollIntoView({behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth', block: 'start'}); }));
addEventListener('hashchange', start); start();
