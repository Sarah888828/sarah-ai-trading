// "스크리너" tab: sector overview → one sector's candidates (#screener/<sector>) → manual filters over today's snapshot
// + OpenDART fundamentals. Reads only; no API calls of its own.
import { COLUMNS, PRESETS, SECTOR_SORTS, buildRows, addValuationScores, applyFilters, quoteExcluded, naReason, cellText, toCsv,
  sectorOverview, sortSectors, sectorCandidates, candidateReason, oneOffWarning, parseRoute, sectorHash } from './screener.mjs';
import { pct } from './treemap.mjs';
import { capLabel, tradeBasis, splitSector } from './format.mjs';
import { tradeDates } from './market-stats.mjs';

const $ = id => document.getElementById(id);
const SHOWN = 300;
let rows = [], result = [], sort = {key: 'cap', dir: -1}, allColumns = false, collected = 0, quoteBasis = '';
let overview = [], sectorSort = 'change', shownSector, overviewY = 0;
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
    quoteBasis = main ? tradeBasis(main, new Date().toISOString()) + ' 기준' : '기준일 미기록';
    overview = sectorOverview(rows);
    $('scStatus').textContent = `주식 ${rows.length.toLocaleString('ko-KR')}개를 조회만 합니다.`;
    const basis = [
      ['시세', `${quoteBasis}, ${collected.toLocaleString('ko-KR')}/${rows.length.toLocaleString('ko-KR')}개 수집(시장 탭)`],
      ['재무', withFs ? fundamentals.year === 'MOCK' ? `모의 재무(MOCK) ${withFs.toLocaleString('ko-KR')}개` : `${fundamentals.year}년 사업보고서 ${withFs.toLocaleString('ko-KR')}개(OpenDART${fundamentals.generatedAt ? `, ${fundamentals.generatedAt.slice(0, 10)} 생성` : ''})` : '없음(README의 update-fundamentals.mjs)'],
      ['시가총액', `종목마스터 전일 값(${meta.generatedAt || '생성일 미기록'} 생성)`],
      ['업종', Object.keys(sectors.sectors || {}).length ? '나무 현재가 응답의 업종명' : '없음'],
    ];
    $('scCapDate').textContent = meta.generatedAt || '생성일 미기록';
    $('scBasis').replaceChildren(...basis.map(([k, v]) => { const dt = document.createElement('dt'), dd = document.createElement('dd'); dt.textContent = k; dd.textContent = v; return [dt, dd]; }).flat());
    const sector = $('scSector'), current = sector.value;
    sector.replaceChildren(new Option('전체 업종', ''), ...[...new Set(rows.map(r => r.sector))].sort().map(s => new Option(s, s)));
    sector.value = current;
    shownSector = undefined;
    showRoute();
  } catch { $('scStatus').textContent = '데이터를 읽지 못했습니다. 로컬 서버를 확인하세요.'; }
}

const num = (v, digits, unit = '') => v === null || v === undefined ? 'N/A' : v.toLocaleString('ko-KR', {minimumFractionDigits: digits, maximumFractionDigits: digits}) + unit;
const span = (text, className = '') => { const el = document.createElement('span'); el.textContent = text; el.className = className; return el; };
const small = text => Object.assign(document.createElement('small'), {textContent: text});
// A signed % in the rise/fall color; N/A explains itself in the title. lab is the label shown only at phone width.
function signed(v, label, title) {
  const el = span('', v === null ? 'na' : tone(v));
  el.append(span(label, 'lab'), v === null ? 'N/A' : pct(v));
  if (v === null) el.title = title;
  return el;
}
function sectorBadge(name) {
  const {market, industry} = splitSector(name), el = span('');
  if (market) el.append(span(market, 'mk-badge'));
  el.append(industry);
  return el;
}
const valuation = (r, n) => `PER ${num(r.per, 1)}, PBR ${num(r.pbr, 2)}, ROE ${num(r.roe, 1, '%')}${n === undefined ? '' : ` (n=${n})`}`;
const header = (className, labels) => {
  const el = document.createElement('div');
  el.className = 'sc-row sc-cols ' + className; el.setAttribute('aria-hidden', 'true'); el.append(...labels.map(l => span(l)));
  return el;
};

function renderSectors() {
  $('scSort').replaceChildren(...Object.entries(SECTOR_SORTS).map(([key, label]) => {
    const b = document.createElement('button');
    b.type = 'button'; b.textContent = {change: '당일', return20: '1개월', value: '저평가'}[key]; b.title = `${label}으로 정렬`;
    b.setAttribute('aria-pressed', String(key === sectorSort));
    b.onclick = () => { sectorSort = key; renderSectors(); };
    return b;
  }));
  const count = `${overview.length}개 업종, ${SECTOR_SORTS[sectorSort]}`;
  $('scSectorBasis').textContent = collected ? `${quoteBasis}, 시세 ${collected.toLocaleString('ko-KR')}/${rows.length.toLocaleString('ko-KR')}개 수집. ${count}`
    : `시세 미수집: 시장 탭에서 수집하면 등락률이 채워집니다. ${count}`;
  const list = sortSectors(overview, sectorSort).map(s => {
    const b = document.createElement('button'), name = sectorBadge(s.sector), flat = s.collected - s.up - s.down;
    b.type = 'button'; b.className = 'sc-row'; b.setAttribute('role', 'listitem');
    name.append(small(`${s.total.toLocaleString('ko-KR')}개 종목, 시세 ${s.collected}/${s.total} 수집`));
    const day = signed(s.change, '당일', '이 업종은 시세를 수집한 종목이 없습니다');
    day.classList.add('lead');
    const bar = span('', 'sc-breadth'), breadth = span('', 'bre');
    for (const [n, c] of [[s.up, 'u'], [flat, 'f'], [s.down, 'd']]) if (n) { const i = document.createElement('i'); i.className = c; i.style.flex = String(n); bar.appendChild(i); }
    breadth.append(bar, small(`상승 ${s.up} 하락 ${s.down}`));
    b.append(name, day, signed(s.return5, '1주', '1주 등락률을 낼 수 있는 종목이 없습니다'), signed(s.return20, '1개월', '1개월 등락률을 낼 수 있는 종목이 없습니다'),
      breadth, span(s.valued ? valuation(s, s.valued) : '재무 표본 없음', 'val'));
    b.title = `${s.sector}: 상승 ${s.up}, 보합 ${flat}, 하락 ${s.down}, 미수집 ${s.total - s.collected}. 후보 보기`;
    b.onclick = () => { overviewY = scrollY; location.hash = sectorHash(s.sector); };
    return b;
  });
  $('scSectors').replaceChildren(header('', ['업종', '당일', '1주', '1개월', '상승·하락 종목', '중앙값 PER, PBR, ROE (표본 n)']), ...list);
}

function renderPicks(sector) {
  const known = overview.find(s => s.sector === sector);
  if (!known) {
    $('scPickTitle').textContent = `"${sector}" 업종을 찾지 못했습니다`;
    $('scPickSummary').textContent = '업종 이름이 바뀌었을 수 있습니다. 섹터 현황에서 다시 고르세요.';
    $('scPickList').replaceChildren(); $('scExcluded').textContent = '';
    return;
  }
  $('scPickTitle').replaceChildren(sectorBadge(sector), ' 후보');
  $('scPickSummary').textContent = `${quoteBasis}, 업종 당일 ${known.change === null ? 'N/A' : pct(known.change)}, 1개월 ${known.return20 === null ? 'N/A' : pct(known.return20)}. 업종 중앙값 ${valuation(known, known.valued)}`;
  const c = sectorCandidates(rows, sector);
  const picks = c.top.map((r, i) => {
    const b = document.createElement('button'), name = span(''), score = span(num(r.score, 0), 'lead');
    b.type = 'button'; b.className = 'sc-row sc-pick'; b.setAttribute('role', 'listitem');
    name.append(Object.assign(document.createElement('b'), {textContent: r.name}), small(`${r.code} ${r.market}, 시총 ${capLabel(r.cap)}`));
    score.prepend(span('점수', 'lab'));
    const why = span(candidateReason(r), 'why');
    if (oneOffWarning(r)) {
      const warn = span('일회성 이익 가능, 공시 확인', 'sc-warn');
      warn.title = `PER ${num(r.per, 1)}, ROE ${num(r.roe, 1, '%')}: PER 3 미만이나 ROE 30% 초과는 일회성 이익이나 비지배지분을 포함한 연결 순이익 때문일 수 있습니다. 순위는 그대로 두었으니 사업보고서를 확인하세요.`;
      why.append(warn);
    }
    b.append(span(String(i + 1), 'rank'), name, why, score, span(valuation(r), 'met val'), signed(r.return20, '1개월', naReason(r, 'return20')));
    b.title = `${r.name} 차트 보기`;
    b.onclick = () => { window.select?.({name: r.name, code: r.code, short: r.name.slice(0, 2)}); location.hash = 'chart'; };
    return b;
  });
  $('scPickList').replaceChildren(header('sc-pick', ['', '종목', '올라온 이유', '점수', 'PER, PBR, ROE', '1개월']), ...picks);
  if (!picks.length) $('scPickList').append(span('점수를 낼 수 있는 종목이 3개 미만이라 후보가 없습니다. 아래 조건 직접 설정에서 이 업종 전체를 볼 수 있습니다.', 'sc-note'));
  const {noFs, loss, other} = c.excluded, out = noFs + loss + other;
  $('scExcluded').textContent = `${c.total}개 종목 중 ${c.ranked}개 순위${c.top.length < c.ranked ? `, 상위 ${c.top.length}개 표시` : ''}. `
    + (out ? `제외 ${out}개(${[noFs && `재무 없음 ${noFs}`, loss && `적자·자본잠식 ${loss}`, other && `비교 값 부족 ${other}`].filter(Boolean).join(', ')})` : '제외 없음');
}

// The route decides the view; the manual sector filter follows the chosen sector.
function showRoute() {
  const {sector} = parseRoute(location.hash);
  $('scOverview').hidden = Boolean(sector); $('scPicks').hidden = !sector;
  if (sector) renderPicks(sector); else renderSectors();
  if (sector === shownSector) return;
  const entering = sector && !shownSector;
  shownSector = sector;
  if ([...$('scSector').options].some(o => o.value === (sector || ''))) $('scSector').value = sector || '';
  run();
  if (entering) scrollTo(0, 0); else if (!sector) scrollTo(0, overviewY);
}
// Back goes through history when we came from the overview, so the browser back button and this one agree.
let fromOverview = false;
addEventListener('hashchange', e => { const old = parseRoute(new URL(e.oldURL).hash); fromOverview = old.tab === 'screener' && !old.sector; });
$('scBack').onclick = () => { if (fromOverview) history.back(); else location.hash = 'screener'; };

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
const onTab = () => {
  if (parseRoute(location.hash).tab !== 'screener') return;
  if (!loaded) { loaded = true; load(); } else if (rows.length) showRoute();
};
addEventListener('hashchange', onTab);
onTab();
