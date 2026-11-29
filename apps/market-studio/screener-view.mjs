// "스크리너" tab: filters over today's snapshot + OpenDART fundamentals. Reads only; no API calls of its own.
import { COLUMNS, PRESETS, buildRows, addValuationScores, applyFilters, quoteExcluded, naReason, cellText, toCsv } from './screener.mjs';
import { pct } from './treemap.mjs';
import { capLabel, tradeBasis } from './format.mjs';
import { tradeDates } from './market-stats.mjs';

const $ = id => document.getElementById(id);
const SHOWN = 300;
let rows = [], result = [], sort = {key: 'cap', dir: -1}, allColumns = false, collected = 0;
const tone = n => n > 0 ? 'up' : n < 0 ? 'down' : '';
// One cell; sorting stays on the raw row values, only the text is formatted.
function fillCell(td, row, col) {
  const v = row[col.key];
  td.className = (col.core ? '' : 'extra ') + (col.mobile ? '' : 'wide ') + (col.signed ? tone(v) : '');
  if (col.key === 'name') {
    const b = document.createElement('b'), small = document.createElement('small');
    b.textContent = row.name; small.textContent = `${row.code} ${row.market}${row.preferred ? ' 우선주' : ''}`;
    td.append(b, small); td.className += ' name';
    return;
  }
  if (v === null || v === undefined) { td.textContent = 'N/A'; td.title = naReason(row, col.key); td.classList.add('na'); return; }
  if (col.key === 'cap') { td.textContent = capLabel(v); td.title = `${v.toLocaleString('ko-KR')}억원(종목마스터 전일 값)`; return; }
  td.textContent = cellText(row, col, pct);
}

function buildForm() {
  const presets = $('scPresets');
  for (const name of Object.keys(PRESETS)) {
    const b = document.createElement('button');
    b.type = 'button'; b.className = 'small-btn'; b.textContent = name;
    b.onclick = () => { reset(); const p = PRESETS[name]; $('scHigh').checked = !!p.newHigh100; for (const [k, r] of Object.entries(p.ranges || {})) { if (r.min !== undefined) $('min-' + k).value = r.min; if (r.max !== undefined) $('max-' + k).value = r.max; } run(); };
    presets.appendChild(b);
  }
  const grid = $('scRanges');
  for (const col of COLUMNS.filter(c => c.filter)) {
    const box = document.createElement('div');
    box.className = 'range';
    box.innerHTML = `<span></span><input type="number" step="any" id="min-${col.key}" placeholder="최소"><input type="number" step="any" id="max-${col.key}" placeholder="최대">`;
    box.querySelector('span').textContent = col.label;
    box.querySelectorAll('input').forEach(i => i.setAttribute('aria-label', `${col.label} ${i.placeholder}`));
    grid.appendChild(box);
  }
}
function reset() { $('scForm').reset(); }
function filters() {
  const num = id => { const v = $(id).value; return v === '' ? undefined : Number(v); };
  return {market: $('scMarket').value, sector: $('scSector').value, newHigh100: $('scHigh').checked, ranges: Object.fromEntries(COLUMNS.filter(c => c.filter).map(c => [c.key, {min: num('min-' + c.key), max: num('max-' + c.key)}]))};
}

function run() {
  const f = filters();
  result = applyFilters(rows, f);
  const {key, dir} = sort;
  result.sort((a, b) => a[key] === null ? 1 : b[key] === null ? -1 : (a[key] > b[key] ? 1 : a[key] < b[key] ? -1 : 0) * dir);
  $('scCount').textContent = `${result.length.toLocaleString('ko-KR')}개 종목${result.length > SHOWN ? `, 화면에는 위 ${SHOWN}개만(CSV는 전체)` : ''}`;
  const dropped = quoteExcluded(rows, f), missing = rows.length - collected;
  $('scNote').textContent = dropped ? `시세 조건이 있어 시세 미수집 ${dropped.toLocaleString('ko-KR')}개 종목은 결과에서 빠졌습니다. 시장 탭에서 수집하면 포함됩니다.`
    : missing ? `시세 미수집 ${missing.toLocaleString('ko-KR')}개 종목은 시세 열이 N/A입니다. 시세 조건을 걸면 결과에서 빠집니다.` : '';
  $('scNote').classList.toggle('warn', dropped > 0);
  const table = document.createElement('table');
  table.className = 'data-table screener' + (allColumns ? ' all' : '');
  const head = table.createTHead().insertRow();
  for (const col of COLUMNS) {
    const th = document.createElement('th'), b = document.createElement('button');
    th.className = (col.core ? '' : 'extra ') + (col.mobile ? '' : 'wide');
    b.className = 'sort'; b.textContent = col.label + (sort.key === col.key ? (sort.dir > 0 ? ' ▲' : ' ▼') : '');
    if (col.unit) b.title = `단위 ${col.unit}, 정렬은 원래 값`;
    b.onclick = () => { sort = {key: col.key, dir: sort.key === col.key ? -sort.dir : -1}; run(); };
    th.setAttribute('aria-sort', sort.key === col.key ? (sort.dir > 0 ? 'ascending' : 'descending') : 'none');
    th.appendChild(b); head.appendChild(th);
  }
  const body = table.createTBody();
  for (const row of result.slice(0, SHOWN)) {
    const tr = body.insertRow();
    for (const col of COLUMNS) fillCell(tr.insertCell(), row, col);
  }
  $('scTable').replaceChildren(table);
}
$('scColumns').onclick = () => {
  allColumns = !allColumns;
  $('scColumns').textContent = allColumns ? '기본 열만 보기' : `열 더 보기(${COLUMNS.filter(c => !c.core).length}개)`;
  $('scColumns').setAttribute('aria-pressed', String(allColumns));
  $('scTable').querySelector('table')?.classList.toggle('all', allColumns);
};

async function load() {
  $('scStatus').textContent = '스냅샷과 재무 파일을 읽는 중…';
  try {
    const [list, snapshot, sectors, fundamentals, meta] = await Promise.all(['/master.json', '/api/snapshot', '/api/sectors', '/api/fundamentals', '/master-meta.json'].map(u => fetch(u, {cache: 'no-store'}).then(r => { if (!r.ok) throw new Error(); return r.json(); })));
    rows = addValuationScores(buildRows(list, snapshot.entries, sectors.sectors || {}, fundamentals.fundamentals || {}));
    collected = rows.filter(r => r.change !== null).length;
    const withFs = Object.keys(fundamentals.fundamentals || {}).length, {main} = tradeDates(snapshot.entries);
    $('scStatus').textContent = `주식 ${rows.length.toLocaleString('ko-KR')}개를 조회만 합니다.`;
    const basis = [
      ['시세', `${main ? tradeBasis(main, new Date().toISOString()) + ' 기준' : '기준일 미기록'}, ${collected.toLocaleString('ko-KR')}/${rows.length.toLocaleString('ko-KR')}개 수집(시장 탭)`],
      ['재무', withFs ? fundamentals.year === 'MOCK' ? `모의 재무(MOCK) ${withFs.toLocaleString('ko-KR')}개` : `${fundamentals.year}년 사업보고서 ${withFs.toLocaleString('ko-KR')}개(OpenDART${fundamentals.generatedAt ? `, ${fundamentals.generatedAt.slice(0, 10)} 생성` : ''})` : '없음(README의 update-fundamentals.mjs)'],
      ['시가총액', `종목마스터 전일 값(${meta.generatedAt || '생성일 미기록'} 생성)`],
      ['업종', Object.keys(sectors.sectors || {}).length ? '나무 현재가 응답의 업종명' : '없음'],
    ];
    $('scBasis').replaceChildren(...basis.map(([k, v]) => { const dt = document.createElement('dt'), dd = document.createElement('dd'); dt.textContent = k; dd.textContent = v; return [dt, dd]; }).flat());
    const sector = $('scSector'), current = sector.value;
    sector.replaceChildren(new Option('전체 업종', ''), ...[...new Set(rows.map(r => r.sector))].sort().map(s => new Option(s, s)));
    sector.value = current;
    run();
  } catch { $('scStatus').textContent = '데이터를 읽지 못했습니다. 로컬 서버를 확인하세요.'; }
}

function download() {
  const url = URL.createObjectURL(new Blob([toCsv(result)], {type: 'text/csv;charset=utf-8'})), a = document.createElement('a');
  a.href = url; a.download = `screener-${new Date().toISOString().slice(0, 10)}.csv`; a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

buildForm();
$('scForm').onsubmit = e => { e.preventDefault(); run(); };
$('scReset').onclick = () => { reset(); run(); };
$('scReload').onclick = load;
$('scCsv').onclick = download;
let loaded = false;
const onTab = () => { if (location.hash === '#screener' && !loaded) { loaded = true; load(); } };
addEventListener('hashchange', onTab);
onTab();
