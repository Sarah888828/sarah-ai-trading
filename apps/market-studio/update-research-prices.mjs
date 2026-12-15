// Fills data/research/bars/<code>.json (and KOSPI.json) from a running Market Studio's read-only endpoints, so a
// Market Studio without keys (or a test copy) can show the research views with real prices. No key is read here.
//   node update-research-prices.mjs [--from=http://127.0.0.1:8766] [--codes=005930,000660]
// Per stock it asks /api/research/bars (키움 수정주가 일봉, long history; added with this feature) and falls back to
// /api/replay-bars (나무 기간별 시세, about 4 years, not adjusted). KOSPI: /api/research/kospi, else /api/index (30 days).
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { researchCodes, indexLevel, closedBars } from './research-data.mjs';

const root = dirname(fileURLToPath(import.meta.url));
const arg = (k, d) => { const a = process.argv.find(x => x.startsWith(`--${k}=`)); return a ? a.slice(k.length + 3) : d; };
const from = arg('from', 'http://127.0.0.1:8766').replace(/\/$/, '');
const dir = join(root, 'data', 'research', 'bars');
await mkdir(dir, {recursive: true});
const get = async path => { const r = await fetch(from + path, {headers: {'x-market-studio': '1'}, signal: AbortSignal.timeout(180000)}); const d = await r.json().catch(() => ({})); return {ok: r.ok, status: r.status, d}; };
const save = (name, data) => writeFile(join(dir, `${name}.json`), JSON.stringify(data), 'utf8');
// today's bar before the close is an intraday value, not a close
const kst = new Intl.DateTimeFormat('en-CA', {timeZone: 'Asia/Seoul', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false}).formatToParts(new Date());
const part = t => kst.find(p => p.type === t).value, today = part('year') + part('month') + part('day'), hhmm = part('hour') + part('minute');
const slim = bars => closedBars(bars, today, hhmm).map(b => ({date: b.date, close: b.close}));
const pause = () => new Promise(r => setTimeout(r, 400)); // gentle on the source server's 키움 limit

const codes = arg('codes', '') ? arg('codes').split(',') : await researchCodes(root);
let ok = 0, failed = [];
for (const code of codes) {
  await pause();
  let r = await get(`/api/research/bars?code=${code}`);
  if (!r.ok) r = await get(`/api/replay-bars?code=${code}`);
  if (!r.ok || !Array.isArray(r.d.bars)) { failed.push(code); continue; }
  await save(code, {code, bars: slim(r.d.bars), source: r.d.source || '', adjusted: Boolean(r.d.adjusted), cut: r.d.cut || null, savedDate: r.d.savedDate || null, copiedFrom: from, copiedAt: new Date().toISOString()});
  ok++;
  if (ok % 10 === 0) console.log(`${ok}/${codes.length}`);
}
let k = await get('/api/research/kospi');
if (k.ok && Array.isArray(k.d.bars)) await save('KOSPI', {code: 'KOSPI', bars: slim(indexLevel(k.d.bars)), source: k.d.source, copiedFrom: from, copiedAt: new Date().toISOString()});
else {
  k = await get('/api/index?symbol=KOSPI');
  if (k.ok && Array.isArray(k.d.bars)) {
    // keep the days already saved and add the new ones (the endpoint only returns the last 30 days)
    let old = []; try { old = JSON.parse(await readFile(join(dir, 'KOSPI.json'), 'utf8')).bars; } catch {}
    const merged = [...new Map([...old, ...slim(k.d.bars)].map(b => [b.date, b])).values()].sort((a, b) => a.date.localeCompare(b.date));
    await save('KOSPI', {code: 'KOSPI', bars: merged, source: '나무 지수 기간별 시세(코스피, 최근 30거래일씩 누적)', copiedFrom: from, copiedAt: new Date().toISOString()});
  } else failed.push('KOSPI');
}
console.log(`저장 ${ok}/${codes.length}${failed.length ? `, 실패: ${failed.join(',')}` : ''}`);
