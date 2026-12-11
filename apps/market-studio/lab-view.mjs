// 전략 연구소 tab: settings → POST /api/lab/run, progress from /api/lab/job, then the funnel and the surviving
// strategies (rule sentences, equity curve, metrics per segment, robustness numbers). Simulation only.
const $ = id => document.getElementById(id);
const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text !== undefined) e.textContent = text; return e; };
const pct = (v, d = 1) => v === null || v === undefined ? '–' : `${v > 0 ? '+' : v < 0 ? '−' : ''}${Math.abs(v * 100).toFixed(d)}%`;
const won = v => `${v < 0 ? '−' : ''}${Math.round(Math.abs(v)).toLocaleString('ko-KR')}원`;
const md = d => `${d.slice(0, 4)}.${+d.slice(4, 6)}.${+d.slice(6)}`;
const STAGES = ['일봉 불러오는 중', '생성', '기본 기준', '단순 보유 비교', '몬테카를로 부트스트랩', '몬테카를로 파라미터·비용', '워크포워드', '다른 종목', '아웃오브샘플'];
const SEG = {train: ['학습', '#e8eefc'], val: ['검증', '#fdf3dc'], oos: ['아웃오브샘플', '#e3f4e8']};
let master = [], picked = [], peers = [], polling = null;

// ---------- 종목 고르기 ----------
// 실행 종목: 묶음이면 3개, 종목마다 따로면 10개까지. 다른 종목(검증용)은 합쳐서 10개를 넘지 않게.
const maxPicked = () => $('labEach').checked ? 10 : 3;
function renderChips() {
  const chips = (list, box, drop) => $(box).replaceChildren(...list.map(m => { const b = el('button', '', `${m.name} (${m.code}) ✕`); b.type = 'button'; b.title = '빼기'; b.onclick = () => { drop(m); renderChips(); }; return b; }));
  chips(picked, 'labChips', m => { picked = picked.filter(x => x !== m); });
  chips(peers, 'labPeerChips', m => { peers = peers.filter(x => x !== m); });
}
function addStock(input = 'labStock') {
  const q = $(input).value.trim(); if (!q) return;
  const m = master.find(x => x.code === q || x.name === q || `${x.name} (${x.code})` === q);
  if (!m) { $('labStatus').textContent = '종목마스터에서 찾지 못했습니다. 목록에서 고르세요.'; return; }
  const list = input === 'labPeer' ? peers : picked, max = input === 'labPeer' ? 10 - picked.length : maxPicked();
  if (!picked.includes(m) && !peers.includes(m)) {
    if (list.length >= max || picked.length + peers.length >= 10) { $('labStatus').textContent = input === 'labPeer' ? '실행 종목과 다른 종목을 합쳐 10개까지 고를 수 있습니다.' : `종목은 ${max}개까지 고를 수 있습니다.`; return; }
    list.push(m);
  }
  $(input).value = ''; $('labStatus').textContent = ''; renderChips();
}

// ---------- 실행 ----------
const v = id => $(id).value.trim();
const frac = id => Number(v(id)) / 100;
async function run(e) {
  e.preventDefault();
  addStock(); addStock('labPeer');
  if (!picked.length) { $('labStatus').textContent = '종목을 하나 이상 고르세요.'; return; }
  if (picked.length > maxPicked()) { $('labStatus').textContent = '묶음 실행은 3개까지입니다. "종목마다 따로 실행"을 켜거나 종목을 빼세요.'; return; }
  const body = {
    codes: picked.map(m => m.code), peers: peers.map(m => m.code), each: $('labEach').checked, period: v('labPeriod'),
    settings: {template: v('labTemplate'), fitness: v('labFitness'), population: +v('labPop'), generations: +v('labGen'), seed: +v('labSeed'), split: {train: frac('labTrain'), val: frac('labVal')},
      minTrades: +v('labMinTrades'), tradesPerYear: +v('labPerYear'), maxDD: frac('labMaxDD'), candidates: +v('labCand'),
      bhMetric: v('labBhMetric'), bhMargin: +v('labBhMargin'), bhScope: v('labBhScope'),
      mcRuns: +v('labMc'), mcJitter: frac('labJitter'), mcCost: frac('labMcCost'),
      perturbRuns: +v('labPert'), perturbPass: frac('labPertPass'), wfRuns: +v('labWf'), wfOos: frac('labWfOos'), wfPass: frac('labWfPass'),
      peerPass: frac('labPeerPass'), peerRule: v('labPeerRule')},
    costs: {fee: frac('labFee'), slip: frac('labSlip'), tax: v('labTax') === '' ? '' : frac('labTax')},
  };
  $('labRun').disabled = true;
  try {
    const res = await fetch('/api/lab/run', {method: 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify(body)}), d = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(d.error || `실행하지 못했습니다 (HTTP ${res.status}).`);
    poll();
  } catch (err) { $('labStatus').textContent = err.message; $('labRun').disabled = false; }
}
function progressText(p) {
  if (!p) return '';
  if (p.batch) return `[${p.batch}/${p.of} ${p.code}] ${progressText({...p, batch: 0})}`;
  if (p.stage === '일봉 불러오는 중') return `일봉 불러오는 중${p.code ? ` (${p.code})` : ''}`;
  if (p.stage === '생성') return `전략 생성: ${p.generation}/${p.generations}세대 · 지금까지 ${p.evaluated}개 평가`;
  if (p.total !== undefined) return `${p.stage} 검사: ${p.done + 1}/${p.total}`;
  return p.stage;
}
function progressPct(p) {
  const i = Math.max(0, STAGES.indexOf(p?.stage)), within = p?.stage === '생성' ? p.generation / p.generations : p?.total ? (p.done + 1) / p.total : 0;
  return p?.stage === '완료' ? 100 : (i + within) / STAGES.length * 100;
}
async function poll() {
  clearTimeout(polling);
  try {
    const d = await (await fetch('/api/lab/job', {cache: 'no-store'})).json();
    if (d.status === 'running') {
      $('labStatus').textContent = progressText(d.progress); $('labBar').hidden = false; $('labBar').firstChild.style.width = `${progressPct(d.progress)}%`;
      $('labRun').disabled = true; polling = setTimeout(poll, 600); return;
    }
    $('labRun').disabled = false; $('labBar').hidden = true;
    if (d.status === 'error') $('labStatus').textContent = `실패: ${d.error}`;
    if (d.status === 'done' && d.result.batch) { $('labStatus').textContent = `완료 · ${d.result.rows.length}종목 · 통과 ${d.result.rows.reduce((a, x) => a + x.passed, 0)}개`; showBatch(d.result); loadHistory(); }
    else if (d.status === 'done') { $('labStatus').textContent = `완료 · 통과 ${d.result.passed.length}개`; show(d.result); loadHistory(); }
    return d;
  } catch { $('labStatus').textContent = '서버에 연결하지 못했습니다.'; $('labRun').disabled = false; }
}

// ---------- 결과 ----------
function funnel(r) {
  const top = r.funnel[0].count || 1;
  $('labFunnel').replaceChildren(...r.funnel.map(f => {
    const li = el('li'), bar = el('span', 'fb'), fill = el('i');
    fill.style.width = `${Math.max(f.count ? 2 : 0, f.count / top * 100)}%`; bar.append(fill);
    li.append(el('span', '', f.stage), bar, el('b', '', `${f.count.toLocaleString('ko-KR')}개`));
    const why = f.reasons && Object.entries(f.reasons).sort((a, b) => b[1] - a[1]).map(([k, n]) => `${k} ${n}`).join(' · ');
    if (f.note || why) li.append(el('small', '', why ? `탈락: ${why}` : f.note));
    return li;
  }));
  const g = r.ranges, need = r.need ? ` · 최소 거래 학습 ${r.need.train}·검증 ${r.need.val}·OOS ${r.need.oos}회` : '';
  const peerText = r.peers?.length ? ` · 다른 종목 ${r.peers.map(p => p.name).join(', ')}` : '';
  const kind = {bbSqueeze: '볼린저 스퀴즈 돌파', bbTrend: '볼린저 추세 추종', bbW: '볼린저 W 바닥'}[r.settings.template];
  $('labRange').textContent = `${kind ? `[${kind}] ` : ''}${r.names.map((n, i) => `${n}(${r.codes[i]})`).join(', ')}${need}${peerText} · 학습 ${md(g.train.from)}~${md(g.train.to)}(${g.train.days}일) · 검증 ${md(g.val.from)}~${md(g.val.to)}(${g.val.days}일) · 아웃오브샘플 ${md(g.oos.from)}~${md(g.oos.to)}(${g.oos.days}일) · 시드 ${r.settings.seed}${r.mock ? ' · MOCK 가짜 데이터' : ''}`;
}
function equityChart(card, r) {
  const ns = 'http://www.w3.org/2000/svg', w = 760, h = 230, pad = 8, eq = card.equity, cap = r.settings.capital;
  const vals = eq.map(e => e.value), lo = Math.min(cap, ...vals), hi = Math.max(cap, ...vals), span = hi - lo || 1;
  const first = eq[0].date, last = eq.at(-1).date, days = d => (Date.UTC(+d.slice(0, 4), +d.slice(4, 6) - 1, +d.slice(6)));
  const x = d => pad + (days(d) - days(first)) / ((days(last) - days(first)) || 1) * (w - pad * 2), y = val => pad + (hi - val) / span * (h - pad * 2);
  const svg = document.createElementNS(ns, 'svg'), add = (tag, attrs) => { const e = document.createElementNS(ns, tag); for (const [k, a] of Object.entries(attrs)) e.setAttribute(k, a); svg.append(e); return e; };
  svg.setAttribute('viewBox', `0 0 ${w} ${h}`); svg.setAttribute('class', 'lab-eq'); svg.setAttribute('role', 'img');
  svg.setAttribute('aria-label', `잔액 곡선: ${won(cap)}에서 ${won(vals.at(-1))}`);
  for (const [k, [, color]] of Object.entries(SEG)) { const g = r.ranges[k]; add('rect', {x: x(g.from), y: 0, width: Math.max(1, x(g.to) - x(g.from)), height: h, fill: color}); }
  add('line', {x1: pad, x2: w - pad, y1: y(cap), y2: y(cap), stroke: '#9aa3b2', 'stroke-dasharray': '4 4'});
  add('path', {d: eq.map((e, i) => `${i ? 'L' : 'M'}${x(e.date).toFixed(1)},${y(e.value).toFixed(1)}`).join(''), fill: 'none', stroke: '#1d4ed8', 'stroke-width': 1.8});
  return svg;
}
// Strategy and 단순 보유 side by side: the four comparable rows get a "└ 단순 보유" row right under them.
// Results saved before 2단계 kept only the buy-and-hold return as a number.
const bhOf = b => b === null || b === undefined ? null : typeof b === 'number' ? {netPct: b} : b;
function metricsTable(card, r) {
  const cols = [['학습', card.train, bhOf(r.buyHold.train)], ['검증', card.val, bhOf(r.buyHold.val)], ['아웃오브샘플', card.oos, bhOf(r.buyHold.oos)], ['전체', card.all, null]];
  const rows = [['순이익', m => `${pct(m.netPct)}`, 'netPct'], ['최대 낙폭', m => pct(-m.ddPct), 'ddPct'], ['낙폭 대비 수익', m => m.retDD.toFixed(2), 'retDD'], ['샤프', m => m.sharpe.toFixed(2), 'sharpe'], ['수익팩터', m => m.pf >= 99 ? '손실 없음' : m.pf.toFixed(2)], ['승률', m => `${Math.round(m.winRate * 100)}%`], ['거래 수', m => `${m.trades}회`], ['정체 기간', m => `${m.stagnation}일`]];
  const t = el('table', 'data-table lab-metrics'), head = t.createTHead().insertRow(), body = t.createTBody();
  const cls = n => n === '아웃오브샘플' ? 'oos' : n === '전체' ? 'all' : '';
  const key = r.settings.bhMetric && r.settings.bhMetric !== 'off' ? r.settings.bhMetric : null;
  head.append(el('th', '', '지표'), ...cols.map(([n]) => el('th', cls(n), n === '아웃오브샘플' ? 'OOS' : n)));
  for (const [name, f, k] of rows) {
    const tr = body.insertRow(); tr.insertCell().textContent = name;
    for (const [n, m] of cols) { const c = tr.insertCell(); c.textContent = m ? f(m) : '–'; c.className = cls(n); }
    if (!k || !cols.some(([, , b]) => b && b[k] !== undefined)) continue;
    const bh = body.insertRow(); bh.className = `lab-bh${k === key ? ' lab-key' : ''}`; bh.insertCell().textContent = '└ 단순 보유';
    for (const [n, m, b] of cols) {
      const c = bh.insertCell(); c.className = cls(n);
      c.textContent = b && b[k] !== undefined ? f(b) : '–';
      // The compared metric: mark which side is better.
      if (k === key && m && b) { const win = m[k] >= b[k]; tr.cells[c.cellIndex].classList.add(win ? 'lab-win' : 'lab-lose'); }
    }
  }
  const wrap = el('div', 'table-wrap'); wrap.append(t); return wrap;
}
function peerTable(card) {
  const t = el('table', 'data-table lab-peers'), head = t.createTHead().insertRow(), body = t.createTBody();
  head.append(...['다른 종목', '전략 수익·샤프', '단순 보유', '판정'].map(n => el('th', '', n)));
  for (const p of card.peers) {
    const tr = body.insertRow();
    for (const val of [p.name, `${pct(p.netPct, 0)} · ${p.sharpe.toFixed(2)} (${p.trades}회)`, `${pct(p.bh.netPct, 0)} · ${p.bh.sharpe.toFixed(2)}`, p.ok ? '통과' : '탈락']) tr.insertCell().textContent = val;
    tr.cells[3].className = p.ok ? 'lab-win' : 'lab-lose';
  }
  const wrap = el('div', 'table-wrap'); wrap.append(t); return wrap;
}
function strategyCard(card, r, i) {
  const box = el('article', `lab-card${card.droppedAt ? ' lab-dropped' : ''}`);
  box.append(el('h3', '', card.droppedAt ? `가장 멀리 간 전략 (탈락: ${card.droppedAt} — ${card.droppedWhy})` : `전략 ${i + 1}`));
  const rule = (k, text) => { const p = el('p', 'lab-rule'); p.append(el('b', '', k), document.createTextNode(` ${text}`)); return p; };
  box.append(rule('진입', card.rule.entry), rule('청산', card.rule.exit));
  const legend = el('div', 'lab-legend');
  for (const [, [name, color]] of Object.entries(SEG)) { const s = el('span'), sw = el('i'); sw.style.background = color; s.append(sw, document.createTextNode(name)); legend.append(s); }
  legend.append(el('span', '', `점선 = 시작 자금 ${won(r.settings.capital)}`));
  box.append(legend, equityChart(card, r), metricsTable(card, r));
  const rb = [];
  if (card.mc?.ret5 !== undefined) rb.push(`몬테카를로 부트스트랩 ${card.mc.runs}회(거래 복원추출, 가격 ±${(r.settings.mcJitter * 100).toFixed(1)}%, 추가 비용 0~${(r.settings.mcCost * 100).toFixed(1)}%): 95% 하한 수익 ${pct(card.mc.ret5)}, 가운데 ${pct(card.mc.retMedian)}, 95% 상한 낙폭 ${pct(-card.mc.dd95)}`);
  else if (card.mc) rb.push(`몬테카를로 ${card.mc.runs}회(순서 섞기·${Math.round(r.settings.mcSkip * 100)}% 빼기): 95% 하단 수익 ${won(card.mc.net5)}, 95% 상단 낙폭 ${pct(-card.mc.dd95)}`);
  if (card.perturb) rb.push(`파라미터·비용 흔들기 ${card.perturb.runs}회 중 수익 ${Math.round(card.perturb.share * 100)}%`);
  if (card.wf?.windows?.length) rb.push(`워크포워드 ${card.wf.windows.length}구간 중 수익 ${card.wf.good}구간, OOS 합계 ${won(card.wf.total)}${card.wf.wfe === null ? '' : `, 효율(WFE) ${card.wf.wfe}`}`);
  for (const [tag, x] of Object.entries(card.tags || {})) rb.push(`${tag} 진입 ${x.trades}회(전체 기간, 그중 수익 ${x.wins}회)`);
  if (rb.length) { const ul = el('ul', 'mk-src'); ul.append(...rb.map(t => el('li', '', t))); box.append(ul); }
  if (card.peers?.length) box.append(el('p', 'lab-sub', `다른 종목 검증(학습+검증 기간, 같은 규칙·같은 숫자): 통과 기준 ${r.settings.peerRule === 'beatBh' ? '수익이 나고 단순 보유보다 나음' : '수익'}, ${Math.round(r.settings.peerPass * 100)}% 이상`), peerTable(card));
  return box;
}
// 종목마다 따로 실행: one row per code with its stage counts; 보기 opens the full result.
function showBatch(b) {
  $('labFunnelBox').hidden = true; $('labResultBox').hidden = false;
  $('labResultTitle').textContent = `종목마다 따로 실행 ${b.rows.length}종목 · 통과 ${b.rows.reduce((a, x) => a + x.passed, 0)}개`;
  const t = el('table', 'data-table lab-batch'), head = t.createTHead().insertRow(), body = t.createTBody();
  head.append(...['종목', '단계별 생존', '통과', 'OOS 보유', ''].map(n => el('th', '', n)));
  for (const row of b.rows) {
    const tr = body.insertRow(), stop = [...row.funnel].reverse().find(f => f.reasons && Object.keys(f.reasons).length);
    tr.insertCell().textContent = row.names.join(', ');
    const counts = tr.insertCell(); counts.append(el('span', 'lab-counts', row.funnel.map(f => f.count).join(' → ')));
    if (!row.passed && stop) counts.append(el('small', '', `${stop.stage}: ${Object.entries(stop.reasons).sort((x, y) => y[1] - x[1])[0].join(' ')}개`));
    tr.insertCell().textContent = `${row.passed}개`;
    tr.insertCell().textContent = row.buyHold?.oos ? pct(row.buyHold.oos.netPct) : '–';
    const btn = el('button', 'small-btn', '보기'); btn.type = 'button';
    btn.onclick = async () => { const res = await fetch('/api/lab/result?id=' + encodeURIComponent(row.id)); if (res.ok) { show(await res.json()); $('labFunnelBox').scrollIntoView({behavior: 'smooth'}); } };
    tr.insertCell().append(btn);
  }
  const wrap = el('div', 'table-wrap'); wrap.append(t);
  $('labResults').replaceChildren(el('p', 'lab-sub', `단계: ${['생성', '후보', ...STAGES.slice(2)].join(' → ')}. 각 종목의 다른 종목 검증에는 묶음의 나머지 종목을 썼습니다.`), wrap);
  $('labSource').textContent = '';
}
function show(r) {
  $('labFunnelBox').hidden = false; $('labResultBox').hidden = false;
  funnel(r);
  const out = [];
  if (r.passed.length) { $('labResultTitle').textContent = `통과한 전략 ${r.passed.length}개`; out.push(...r.passed.map((c, i) => strategyCard(c, r, i))); }
  else {
    $('labResultTitle').textContent = '통과한 전략 0개';
    out.push(el('p', 'lab-why', `${r.why.summary} 통과 0개도 정상 결과입니다. 이 기간·종목에서는 검사를 견딘 규칙을 찾지 못했다는 뜻입니다.`));
    if (r.why.nearest) out.push(strategyCard(r.why.nearest, r, 0));
  }
  $('labResults').replaceChildren(...out);
  $('labSource').textContent = `${r.source}. 비용: ${r.costs.map(c => `${c.code} 수수료 ${(c.fee * 100).toFixed(3)}%·거래세 ${(c.tax * 100).toFixed(2)}%·슬리피지 ${(c.slip * 100).toFixed(2)}%`).join(' / ')}. 실행 ${new Date(r.createdAt).toLocaleString('ko-KR')}.`;
}
async function loadHistory(openLatest = false) {
  try {
    const d = await (await fetch('/api/lab/results', {cache: 'no-store'})).json();
    if (!d.rows.length) { $('labHistory').replaceChildren(el('p', 'mk-src', '아직 실행 기록이 없습니다.')); return; }
    const t = el('table', 'data-table'), head = t.createTHead().insertRow(), body = t.createTBody();
    head.append(...['실행 시각', '종목', '시드', '통과', ''].map(n => el('th', '', n)));
    for (const row of d.rows) {
      const tr = body.insertRow();
      for (const val of [new Date(row.createdAt).toLocaleString('ko-KR'), row.names.join(', '), row.seed, `${row.passed}개`]) tr.insertCell().textContent = val;
      const b = el('button', 'small-btn', '보기'); b.type = 'button';
      b.onclick = async () => { const res = await fetch('/api/lab/result?id=' + encodeURIComponent(row.id)); if (res.ok) { show(await res.json()); $('labFunnelBox').scrollIntoView({behavior: 'smooth'}); } };
      tr.insertCell().append(b);
    }
    $('labHistory').replaceChildren(t);
    if (openLatest) { const res = await fetch('/api/lab/result?id=' + encodeURIComponent(d.rows[0].id)); if (res.ok) show(await res.json()); }
  } catch { $('labHistory').replaceChildren(el('p', 'mk-src', '기록을 불러오지 못했습니다.')); }
}

let started = false;
async function onTab() {
  if (location.hash.slice(1).split('/')[0] !== 'lab' || started) return;
  started = true;
  try { master = await (await fetch('/master.json', {cache: 'no-store'})).json(); } catch { master = []; }
  $('labStocks').replaceChildren(...master.map(m => { const o = document.createElement('option'); o.value = `${m.name} (${m.code})`; return o; }));
  $('labStock').addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); addStock(); } });
  $('labStock').addEventListener('change', () => addStock());
  $('labPeer').addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); addStock('labPeer'); } });
  $('labPeer').addEventListener('change', () => addStock('labPeer'));
  $('labForm').addEventListener('submit', run);
  const d = await poll();
  loadHistory(!d || d.status === 'idle');
}
addEventListener('hashchange', onTab);
onTab();
