// 연습·기록 tab: chart replay (practice only, never an order) and the personal trading journal.
import { cutAtBreak, sma, randomStart, createReplay, visible, done, step, result } from './replay.mjs';
import { TAGS } from './journal.mjs';
import { shortKRW } from './format.mjs';

const $ = id => document.getElementById(id);
const pctText = n => `${n > 0 ? '+' : n < 0 ? '−' : ''}${Math.abs(n).toFixed(2)}%`;
const tone = n => n > 0 ? 'up' : n < 0 ? 'down' : '';
const ymd = s => String(s || '').replaceAll('-', '');
const md = d => `${d.slice(0, 4)}.${+d.slice(4, 6)}.${+d.slice(6)}`;
let master = [];

// ---------- 차트 복기 ----------
let rp = null; // {code, name, bars, st, hidden, source, cut}
const ACTION = {buy: '매수', sell: '매도', hold: '관망'};

// Candles + MA5/MA20 of the visible bars only (the last 80 shown).
function chart(bars) {
  const ns = 'http://www.w3.org/2000/svg', w = 760, h = 300, pad = 6, shown = bars.slice(-80);
  const ma5 = sma(bars, 5).slice(-shown.length), ma20 = sma(bars, 20).slice(-shown.length);
  const lo = Math.min(...shown.map(b => b.low)), hi = Math.max(...shown.map(b => b.high)), span = hi - lo || 1;
  const y = v => pad + (hi - v) / span * (h - pad * 2), cw = w / shown.length, x = i => i * cw + cw / 2;
  const svg = document.createElementNS(ns, 'svg');
  svg.setAttribute('viewBox', `0 0 ${w} ${h}`); svg.setAttribute('class', 'rp-chart'); svg.setAttribute('role', 'img');
  svg.setAttribute('aria-label', `공개된 일봉 ${bars.length}개 중 최근 ${shown.length}개`);
  const el = (tag, attrs) => { const e = document.createElementNS(ns, tag); for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v); svg.append(e); return e; };
  shown.forEach((b, i) => {
    const c = b.close >= b.open ? '#d84d50' : '#3e6ec8';
    el('line', {x1: x(i), x2: x(i), y1: y(b.high), y2: y(b.low), stroke: c});
    el('rect', {x: x(i) - cw * 0.3, width: Math.max(1, cw * 0.6), y: Math.min(y(b.open), y(b.close)), height: Math.max(1, Math.abs(y(b.open) - y(b.close))), fill: c});
  });
  for (const [line, color] of [[ma5, '#e6aa48'], [ma20, '#967ccd']]) {
    const d = line.map((v, i) => v === null ? '' : `${line.slice(0, i).some(p => p !== null) ? 'L' : 'M'}${x(i).toFixed(1)},${y(v).toFixed(1)}`).join('');
    if (d) el('path', {d, fill: 'none', stroke: color, 'stroke-width': 1.5});
  }
  return svg;
}

function renderReplay() {
  if (!rp) return;
  const {st} = rp, bars = visible(st), last = bars.at(-1), left = st.end - st.cursor, finished = done(st);
  $('rpTitle').textContent = rp.hidden && !finished ? '무작위 종목 (끝나면 공개)' : `${rp.name} (${rp.code})`;
  $('rpChart').replaceChildren(chart(bars));
  $('rpInfo').textContent = `${rp.hidden && !finished ? `${st.cursor - st.start}번째 봉` : md(last.date)} · 종가 ${last.close.toLocaleString('ko-KR')}원 · ${st.holding ? `보유 중(매수가 ${st.entry.toLocaleString('ko-KR')}원)` : '현금'} · 가상 수익률 ${pctText((st.equity - 1) * 100)} · 남은 봉 ${left}개`;
  $('rpInfo').className = 'basis-line';
  for (const b of $('rpActions').querySelectorAll('button')) b.disabled = finished;
  $('rpActions').querySelector('[data-a=buy]').disabled = finished || st.holding;
  $('rpActions').querySelector('[data-a=sell]').disabled = finished || !st.holding;
  $('rpResult').hidden = !finished;
  if (finished) {
    const r = result(st);
    rp.result = r;
    $('rpSummary').replaceChildren(...[['가상 수익률', pctText(r.virtual), tone(r.virtual)], ['같은 기간 보유', pctText(r.hold), tone(r.hold)], ['차이', pctText(r.virtual - r.hold), tone(r.virtual - r.hold)], ['매매', `${r.trades}번`, '']].map(([k, v, c]) => { const d = document.createElement('div'), b = document.createElement('b'); d.textContent = k; b.textContent = v; b.className = c; d.append(b); return d; }));
    $('rpPeriod').textContent = `${rp.name} (${rp.code}) ${md(r.from)} 종가에서 시작해 ${md(r.to)}까지 ${r.steps}봉. 보유 수익률은 첫 다음 봉 시가에 사서 마지막 종가까지 들고 있었을 때입니다. 아래 표는 매수·매도와 마지막 봉만 보여 줍니다.`;
    const rows = st.log.filter((l, i) => l.did !== 'hold' || i === st.log.length - 1).map(l => { const tr = document.createElement('tr'); for (const v of [md(l.date), ACTION[l.action] + (l.did !== l.action ? ' (관망 처리)' : ''), l.price ? l.price.toLocaleString('ko-KR') : '', pctText((l.equity - 1) * 100)]) tr.insertCell().textContent = v; return tr; });
    $('rpLog').replaceChildren(...rows);
  }
}
async function startReplay({code, date, random}) {
  $('rpStatus').textContent = '일봉을 불러오는 중…';
  try {
    const res = await fetch('/api/replay-bars?code=' + encodeURIComponent(code), {cache: 'no-store'}), d = await res.json();
    if (!res.ok) throw new Error(d.error || '불러오지 못했습니다');
    const steps = Number($('rpSteps').value), bars = cutAtBreak(d.bars).bars;
    let start;
    if (random) start = randomStart(bars.length, Math.random, {history: 60, steps});
    else { start = bars.findLastIndex(b => b.date <= date); if (start < 59) start = null; else if (start + 1 >= bars.length) start = null; }
    if (start === null || start < 0) throw new Error(random ? '이 종목은 연습할 만큼 일봉이 많지 않습니다.' : '그 날짜로는 시작할 수 없습니다. 앞에 60봉, 뒤에 1봉 이상이 필요합니다.');
    const item = master.find(m => m.code === code);
    rp = {code, name: item?.name || code, st: createReplay(bars, start, steps), hidden: random && $('rpHide').checked, saved: false};
    $('rpStatus').textContent = `${d.mock ? '[모의] ' : ''}${d.source}, ${md(bars[0].date)}~${md(bars.at(-1).date)} ${bars.length}봉${d.cut ? `(액면분할 등으로 ${md(d.cut.date)} 이전은 뺌)` : ''}. 하루 한 번 받아 이 PC에 저장합니다.`;
    $('rpBox').hidden = false; $('rpSaveNote').textContent = '';
    renderReplay();
  } catch (error) { $('rpStatus').textContent = error.message; }
}
function setupReplay() {
  $('rpActions').onclick = e => { const a = e.target.closest('button')?.dataset.a; if (!a || !rp) return; rp.st = step(rp.st, a); renderReplay(); };
  $('rpStart').onclick = () => {
    const q = $('rpStock').value.trim(), item = master.find(m => m.code === q || m.name === q || `${m.name} (${m.code})` === q);
    if (!item) { $('rpStatus').textContent = '종목마스터에 있는 종목 이름이나 6자리 코드를 넣어 주세요.'; return; }
    if (!$('rpDate').value) { $('rpStatus').textContent = '시작 날짜를 골라 주세요.'; return; }
    startReplay({code: item.code, date: ymd($('rpDate').value)});
  };
  $('rpRandom').onclick = () => {
    const pool = master.filter(m => m.kind === 'STOCK' && m.cap >= 5000);
    startReplay({code: pool[Math.floor(Math.random() * pool.length)].code, random: true});
  };
  $('rpSave').onclick = async () => {
    if (!rp?.result || rp.saved) return;
    const r = rp.result, log = rp.st.log.filter(l => l.did !== 'hold').map(l => `${md(l.date)} ${ACTION[l.did]} ${l.price.toLocaleString('ko-KR')}`).join(', ');
    const ok = await saveEntry({date: r.to, code: rp.code, name: rp.name, side: 'replay', price: Math.round(r.virtual * 100) / 100, qty: Math.round(r.hold * 100) / 100,
      reason: `차트 복기 ${md(r.from)}~${md(r.to)} ${r.steps}봉. ${log || '매매 없음'}`, tags: [...document.querySelectorAll('#rpTags input:checked')].map(i => i.value), memo: $('rpMemo').value}, $('rpSaveNote'));
    if (ok) { rp.saved = true; $('rpSave').disabled = true; }
  };
}

// ---------- 매매일지 ----------
let jr = null;
async function saveEntry(entry, noteEl) {
  try {
    const res = await fetch('/api/journal', {method: 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify(entry)}), d = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(d.error || `저장 실패 (HTTP ${res.status})`);
    noteEl.textContent = `저장했습니다(${d.where === 'store' ? '기록 저장소' : '이 PC의 서버 파일'}).`;
    loadJournal();
    return true;
  } catch (error) { noteEl.textContent = error.message; return false; }
}
function tagBoxes(box) {
  box.replaceChildren(...TAGS.map(t => { const l = document.createElement('label'), i = document.createElement('input'); i.type = 'checkbox'; i.value = t; l.append(i, ' ' + t); return l; }));
}
function fillForm(r) {
  const f = $('jrForm');
  f.dataset.id = r?.id || ''; f.dataset.created = r?.created_at || '';
  $('jrDate').value = r ? `${r.date.slice(0, 4)}-${r.date.slice(4, 6)}-${r.date.slice(6)}` : new Date(Date.now() + 9 * 3600000).toISOString().slice(0, 10);
  $('jrStock').value = r ? (r.name ? `${r.name}${r.code ? ` (${r.code})` : ''}` : r.code || '') : '';
  $('jrSide').value = r?.side === 'sell' ? 'sell' : 'buy';
  $('jrPrice').value = r?.price ?? ''; $('jrQty').value = r?.qty ?? ''; $('jrReason').value = r?.reason ?? ''; $('jrMemo').value = r?.memo ?? '';
  const tags = String(r?.tags || '').split(',');
  for (const i of $('jrTags').querySelectorAll('input')) i.checked = tags.includes(i.value);
  $('jrSubmit').textContent = r ? '고쳐서 저장' : '저장';
}
function stockOf(text) {
  const t = text.trim(), m = t.match(/^(.*)\(([0-9A-Za-z.\-\/]{1,20})\)$/);
  if (m) return {name: m[1].trim(), code: m[2]};
  const item = master.find(x => x.code === t || x.name === t);
  return item ? {name: item.name, code: item.code} : {name: t, code: null};
}
function renderJournal() {
  if (!jr) return;
  const {rows, summary, where, note, total, mock} = jr, s = summary.total;
  $('jrWhere').textContent = `${mock ? '[모의] ' : ''}저장 위치: ${where === 'store' ? '기록 저장소(Cloudflare D1, 휴대폰·PC 공통)' : '이 PC의 서버 파일'}. ${note || ''} 전체 ${total}건 중 ${rows.length}건 표시.`;
  $('jrStats').replaceChildren(...[['실제 매매', `${s.trades}건`], ['승률', s.winRate === null ? '청산 없음' : `${s.winRate.toFixed(0)}% (${s.wins}승 ${s.losses}패)`], ['실현 손익', shortKRW(s.realized, true)],
    ['복기 연습', summary.replay.count ? `${summary.replay.count}회, 보유보다 나음 ${summary.replay.beatHold}회` : '없음']].map(([k, v]) => { const d = document.createElement('div'), b = document.createElement('b'); d.textContent = k; b.textContent = v; d.append(b); return d; }));
  const byCode = document.createElement('table'); byCode.className = 'data-table';
  byCode.innerHTML = '<thead><tr><th>종목</th><th>매수/매도</th><th>승률</th><th>실현 손익</th></tr></thead>';
  const tb = byCode.createTBody();
  for (const x of summary.stocks) { const tr = tb.insertRow(); for (const [v, c] of [[`${x.name || ''} ${x.code ? `(${x.code})` : ''}`.trim(), ''], [`${x.buys}/${x.sells}${x.unmatched ? ` (짝 없는 매도 ${x.unmatched})` : ''}`, ''], [x.winRate === null ? '-' : `${x.winRate.toFixed(0)}%`, ''], [shortKRW(x.realized, true), tone(x.realized)]]) { const td = tr.insertCell(); td.textContent = v; td.className = c; } }
  if (!summary.stocks.length) tb.insertRow().insertCell().textContent = '기간 안의 실제 매매가 없습니다.';
  $('jrByCode').replaceChildren(byCode);
  const list = document.createElement('table'); list.className = 'data-table jr-list';
  list.innerHTML = '<thead><tr><th>날짜·종목</th><th>내용</th><th></th></tr></thead>';
  const body = list.createTBody();
  for (const r of rows) {
    const tr = body.insertRow(), a = tr.insertCell(), b = tr.insertCell(), c = tr.insertCell();
    a.textContent = `${md(r.date)} ${r.name || r.code || ''}`;
    const head = document.createElement('b');
    head.textContent = r.side === 'replay' ? `연습: 가상 ${pctText(r.price)} / 보유 ${pctText(r.qty)}` : `${r.side === 'buy' ? '매수' : '매도'} ${Number(r.price).toLocaleString('ko-KR')}원 × ${Number(r.qty).toLocaleString('ko-KR')}`;
    head.className = r.side === 'buy' ? 'up' : r.side === 'sell' ? 'down' : '';
    const small = document.createElement('small'); small.textContent = [r.reason, r.tags && `#${r.tags.split(',').join(' #')}`, r.memo && `결과: ${r.memo}`].filter(Boolean).join(' · ');
    b.append(head, small);
    const edit = document.createElement('button'), del = document.createElement('button');
    edit.className = del.className = 'small-btn'; edit.type = del.type = 'button'; edit.textContent = '고치기'; del.textContent = '지우기';
    edit.disabled = r.side === 'replay';
    edit.onclick = () => { fillForm(r); $('jrForm').scrollIntoView({behavior: 'smooth', block: 'center'}); };
    del.onclick = async () => {
      if (!confirm(`${md(r.date)} ${r.name || ''} 기록을 지울까요?`)) return;
      const res = await fetch('/api/journal?id=' + encodeURIComponent(r.id), {method: 'DELETE'});
      $('jrNote').textContent = res.ok ? '지웠습니다.' : '지우지 못했습니다.'; loadJournal();
    };
    c.append(edit, ' ', del);
  }
  if (!rows.length) body.insertRow().insertCell().textContent = '기록이 없습니다.';
  $('jrList').replaceChildren(list);
}
async function loadJournal() {
  const p = new URLSearchParams({q: $('jrQ').value, from: ymd($('jrFrom').value), to: ymd($('jrTo').value), side: $('jrFilterSide').value});
  try { const res = await fetch('/api/journal?' + p, {cache: 'no-store'}), d = await res.json(); if (!res.ok) throw new Error(d.error); jr = d; renderJournal(); }
  catch (error) { $('jrWhere').textContent = error.message || '일지를 불러오지 못했습니다.'; }
}
function setupJournal() {
  tagBoxes($('jrTags')); tagBoxes($('rpTags')); fillForm(null);
  $('jrForm').onsubmit = async e => {
    e.preventDefault();
    const f = $('jrForm'), {name, code} = stockOf($('jrStock').value);
    const ok = await saveEntry({id: f.dataset.id || undefined, created_at: f.dataset.created || undefined, date: $('jrDate').value, name, code, side: $('jrSide').value, price: $('jrPrice').value, qty: $('jrQty').value,
      reason: $('jrReason').value, tags: [...$('jrTags').querySelectorAll('input:checked')].map(i => i.value), memo: $('jrMemo').value}, $('jrNote'));
    if (ok) fillForm(null);
  };
  $('jrReset').onclick = () => fillForm(null);
  let timer;
  for (const id of ['jrQ', 'jrFrom', 'jrTo', 'jrFilterSide']) $(id).addEventListener('input', () => { clearTimeout(timer); timer = setTimeout(loadJournal, 300); });
}

let started = false;
async function onTab() {
  if (started || location.hash.slice(1).split('/')[0] !== 'practice') return;
  started = true;
  try { master = await (await fetch('/master.json', {cache: 'no-store'})).json(); } catch { master = []; }
  $('rpStocks').replaceChildren(...master.map(m => { const o = document.createElement('option'); o.value = `${m.name} (${m.code})`; return o; }));
  $('jrStocks').replaceChildren(...$('rpStocks').cloneNode(true).children);
  setupReplay(); setupJournal(); loadJournal();
}
addEventListener('hashchange', onTab);
onTab();
