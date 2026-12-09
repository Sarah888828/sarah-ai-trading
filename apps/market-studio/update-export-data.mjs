// Builds research/exports-monthly.json: Korea's monthly exports (USD) for every HS 6-digit code in
// research/export-groups.json. Read-only public statistics; no broker API.
//   node update-export-data.mjs            UN Comtrade public preview (no key). Covers 2014-01 up to the latest month
//                                          Comtrade has for Korea, which lags customs by several months.
//   with DATA_GO_KR_SERVICE_KEY set        also 관세청 품목별 수출입실적 (data.go.kr, apis.data.go.kr/1220000/Itemtrade),
//                                          which reaches last month; its months replace Comtrade's.
// The key is read from the environment only and never printed or written (the user starts this with their own env).
// Incremental: months already in the file are kept; the last 3 months of each source are fetched again (revisions).
import { readFile, writeFile, rename } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { addMonths } from './export-alpha.mjs';

const root = dirname(fileURLToPath(import.meta.url));
const out = join(root, 'research', 'exports-monthly.json');
const groups = JSON.parse(await readFile(join(root, 'research', 'export-groups.json'), 'utf8')).groups;
const codes = [...new Set(groups.flatMap(g => Object.keys(g.hs || {})))].sort();
const sleep = ms => new Promise(r => setTimeout(r, ms));
const kst = new Intl.DateTimeFormat('en-CA', {timeZone: 'Asia/Seoul', year: 'numeric', month: '2-digit'}).format(new Date()).replace('-', '');
const lastClosed = addMonths(kst, -1);
const FIRST = '201401';

let data = {months: [], monthSource: {}, hs: {}};
try { data = JSON.parse(await readFile(out, 'utf8')); } catch {}
const set = (code, month, value) => { (data.hs[code] ||= {})[month] = value; };
const clearMonth = month => { for (const c of Object.keys(data.hs)) delete data.hs[c][month]; };

async function getJson(url, tries = 6) {
  for (let i = 0; i < tries; i++) {
    const r = await fetch(url, {headers: {'user-agent': 'MarketStudio/1.0 (personal dashboard)'}, signal: AbortSignal.timeout(60000)}).catch(e => ({ok: false, status: 0, e}));
    if (r.status === 429 || r.status >= 500 || r.status === 0) { await sleep(4000 * (i + 1)); continue; }
    const body = await r.json().catch(() => null);
    if (!r.ok || !body) throw new Error(`HTTP ${r.status}`);
    if (body.statusCode === 429) { await sleep(4000 * (i + 1)); continue; }
    return body;
  }
  throw new Error('재시도 한도 초과');
}

// ---- UN Comtrade public preview: one month per request, all codes at once (World, exports, all customs/transport).
async function comtradeMonth(month) {
  const u = new URL('https://comtradeapi.un.org/public/v1/preview/C/M/HS');
  u.search = new URLSearchParams({reporterCode: '410', period: month, partnerCode: '0', partner2Code: '0', customsCode: 'C00', motCode: '0', flowCode: 'X', cmdCode: codes.join(',')});
  const body = await getJson(u);
  if (body.error) throw new Error(String(body.error).slice(0, 80));
  return (body.data || []).filter(x => x.flowCode === 'X' && Number(x.partnerCode) === 0).map(x => ({code: String(x.cmdCode), value: Number(x.primaryValue) || 0}));
}
async function runComtrade() {
  // a code added to export-groups.json since the last run: every month is asked again
  const added = codes.filter(c => !(data.codes || []).includes(c));
  if (added.length) console.log(`새 코드 ${added.join(',')}: 전 기간 다시 받음`);
  const have = new Set(added.length ? [] : data.months.filter(m => data.monthSource[m] === 'comtrade'));
  const lastHave = [...have].sort().at(-1);
  let empty = 0, fetched = 0;
  for (let m = FIRST; m <= lastClosed; m = addMonths(m, 1)) {
    if (data.monthSource[m] === 'customs') continue; // customs data wins
    const refresh = lastHave && m > addMonths(lastHave, -3);
    if (have.has(m) && !refresh) continue;
    const rows = await comtradeMonth(m); fetched++;
    await sleep(2500);
    if (!rows.length) { empty++; if (m > (lastHave || FIRST)) { if (empty >= 3) break; continue; } continue; }
    empty = 0;
    clearMonth(m);
    for (const r of rows) set(r.code, m, r.value);
    data.monthSource[m] = 'comtrade';
    process.stdout.write(`Comtrade ${m}: ${rows.length}개 코드\n`);
  }
  return fetched;
}

// ---- 관세청 품목별 수출입실적 (data.go.kr). One request per HS code per year (the API takes at most a year).
const customsKey = process.env.DATA_GO_KR_SERVICE_KEY;
const tag = (xml, name) => [...xml.matchAll(new RegExp(`<${name}>([^<]*)</${name}>`, 'g'))].map(m => m[1]);
async function customsCode(code, from, to) {
  const u = new URL('https://apis.data.go.kr/1220000/Itemtrade/getItemtradeList');
  u.search = new URLSearchParams({serviceKey: customsKey, strtYymm: from, endYymm: to, hsSgn: code});
  const r = await fetch(u, {signal: AbortSignal.timeout(30000)});
  const xml = await r.text();
  const result = tag(xml, 'resultCode')[0];
  if (!r.ok || (result && result !== '00')) throw new Error(`관세청 API 응답 ${String(result || r.status).replace(/[^0-9A-Za-z]/g, '').slice(0, 6)}`);
  const sums = {};
  for (const item of xml.split('<item>').slice(1)) {
    const year = (tag(item, 'year')[0] || '').replace(/[^0-9]/g, ''), hs = (tag(item, 'hsCode')[0] || '').replace(/[^0-9]/g, '');
    if (year.length !== 6 || !hs.startsWith(code)) continue; // 총계 rows have no month
    sums[year] = (sums[year] || 0) + (Number(tag(item, 'expDlr')[0]) || 0);
  }
  return sums;
}
async function runCustoms() {
  if (!customsKey) return 0;
  const start = data.months.filter(m => data.monthSource[m] === 'customs').sort().at(-1);
  const from = start ? addMonths(start, -2) : FIRST;
  const got = {};
  for (let y = Number(from.slice(0, 4)); y <= Number(lastClosed.slice(0, 4)); y++) {
    const a = y === Number(from.slice(0, 4)) ? from : `${y}01`, b = y === Number(lastClosed.slice(0, 4)) ? lastClosed : `${y}12`;
    for (const code of codes) { Object.assign(got[code] ||= {}, await customsCode(code, a, b)); await sleep(120); }
    process.stdout.write(`관세청 ${y}년 ${codes.length}개 코드\n`);
  }
  const months = new Set(Object.values(got).flatMap(x => Object.keys(x)));
  for (const m of months) { clearMonth(m); for (const code of codes) set(code, m, got[code]?.[m] || 0); data.monthSource[m] = 'customs'; }
  return months.size;
}

const customsMonths = await runCustoms().catch(err => { console.error(`관세청 API 건너뜀: ${err.message}`); return 0; });
await runComtrade();
data.months = Object.keys(data.monthSource).sort();
const span = src => { const ms = data.months.filter(m => data.monthSource[m] === src); return ms.length ? {from: ms[0], to: ms.at(-1), months: ms.length} : null; };
const file = {
  about: '한국의 월별 HS 6단위 수출액(미국 달러, 본선인도가격). months는 출처가 다룬 달이며, 다룬 달에 값이 없는 코드는 그달 수출이 없던 것(0)입니다. 다루지 않은 달은 신호를 만들지 않습니다(\"-\").',
  generatedAt: new Date().toISOString(),
  sources: {
    comtrade: {name: 'UN Comtrade (공개 미리보기 API, 키 없음, 한국 보고분)', url: 'https://comtradeplus.un.org/', ...span('comtrade')},
    customs: {name: '관세청 품목별 수출입실적 (공공데이터포털)', url: 'https://www.data.go.kr/data/15101609/openapi.do', ...(span('customs') || {missing: customsMonths === 0 && !customsKey ? 'DATA_GO_KR_SERVICE_KEY 없음' : undefined})},
  },
  codes, months: data.months, monthSource: data.monthSource, hs: data.hs,
};
await writeFile(out + '.tmp', JSON.stringify(file), 'utf8');
await rename(out + '.tmp', out);
console.log(`저장: ${data.months.length}개월 (${data.months[0]}~${data.months.at(-1)}), 코드 ${codes.length}개`);
