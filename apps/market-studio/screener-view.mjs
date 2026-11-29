// "스크리너" tab: filters over today's snapshot + OpenDART fundamentals. Reads only; no API calls of its own.
import { COLUMNS, PRESETS, buildRows, addValuationScores, applyFilters, toCsv } from './screener.mjs';

const $ = id => document.getElementById(id);
const SHOWN = 300;
let rows = [], result = [], sort = {key: 'cap', dir: -1};
const fmt = (row, col) => {
  const v = row[col.key];
  if (v === null || v === undefined) return 'N/A';
  return typeof v === 'number' ? v.toLocaleString('ko-KR', {minimumFractionDigits: col.digits, maximumFractionDigits: col.digits}) : `${v}${col.key === 'name' ? ` (${row.code})` : ''}`;
};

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
  result = applyFilters(rows, filters());
  const {key, dir} = sort;
  result.sort((a, b) => a[key] === null ? 1 : b[key] === null ? -1 : (a[key] > b[key] ? 1 : a[key] < b[key] ? -1 : 0) * dir);
  $('scCount').textContent = `${result.length.toLocaleString('ko-KR')}개 종목${result.length > SHOWN ? ` · 화면에는 위 ${SHOWN}개만, CSV에는 전체` : ''}`;
  const table = document.createElement('table');
  table.className = 'data-table';
  const head = table.createTHead().insertRow();
  for (const col of COLUMNS) {
    const th = document.createElement('th'), b = document.createElement('button');
    b.className = 'sort'; b.textContent = col.label + (sort.key === col.key ? (sort.dir > 0 ? ' ▲' : ' ▼') : '');
    b.onclick = () => { sort = {key: col.key, dir: sort.key === col.key ? -sort.dir : -1}; run(); };
    th.setAttribute('aria-sort', sort.key === col.key ? (sort.dir > 0 ? 'ascending' : 'descending') : 'none');
    th.appendChild(b); head.appendChild(th);
  }
  const body = table.createTBody();
  for (const row of result.slice(0, SHOWN)) {
    const tr = body.insertRow();
    for (const col of COLUMNS) tr.insertCell().textContent = fmt(row, col);
  }
  $('scTable').replaceChildren(table);
}

async function load() {
  $('scStatus').textContent = '스냅샷과 재무 파일을 읽는 중…';
  try {
    const [list, snapshot, sectors, fundamentals] = await Promise.all(['/master.json', '/api/snapshot', '/api/sectors', '/api/fundamentals'].map(u => fetch(u, {cache: 'no-store'}).then(r => { if (!r.ok) throw new Error(); return r.json(); })));
    rows = addValuationScores(buildRows(list, snapshot.entries, sectors.sectors || {}, fundamentals.fundamentals || {}));
    const collected = rows.filter(r => r.change !== null).length, withFs = Object.keys(fundamentals.fundamentals || {}).length;
    $('scStatus').textContent = `주식 ${rows.length.toLocaleString('ko-KR')}개 · 시세 지표 ${snapshot.date} 스냅샷 ${collected.toLocaleString('ko-KR')}개(시장 탭에서 수집) · 재무 ${withFs ? fundamentals.year === 'MOCK' ? `모의 재무(MOCK) ${withFs.toLocaleString('ko-KR')}개` : `${fundamentals.year}년 사업보고서 ${withFs.toLocaleString('ko-KR')}개(OpenDART${fundamentals.generatedAt ? `, ${fundamentals.generatedAt.slice(0, 10)} 생성` : ''})` : '없음: README의 update-fundamentals.mjs 안내를 보세요'} · 업종 ${Object.keys(sectors.sectors || {}).length ? '있음' : '없음'}`;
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
