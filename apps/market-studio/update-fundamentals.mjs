// Builds fundamentals.json from OpenDART 다중회사 주요계정 (사업보고서) for the stocks in master.json.
// Run by the user with their own key: node --env-file=../../.env update-fundamentals.mjs [--year=2025]
// The key goes only to opendart.fss.or.kr (not through OpenProxy) and is never printed.
import { readFile, writeFile, rename, unlink } from 'node:fs/promises';
import { inflateRawSync } from 'node:zlib';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { pickAccounts, unzipSingle } from './screener.mjs';
import { sendFromScript } from './store.mjs';

const key = process.env.OPENDART_API_KEY;
if (!key) {
  console.error('OPENDART_API_KEY가 필요합니다. 예: node --env-file=../../.env update-fundamentals.mjs');
  process.exit(1);
}
const root = dirname(fileURLToPath(import.meta.url));
const year = process.argv.find(a => a.startsWith('--year='))?.slice(7) || String(new Date().getFullYear() - 1);
if (!/^20\d\d$/.test(year)) { console.error('--year는 2015 이후 네 자리 연도입니다.'); process.exit(1); }
const fail = message => { console.error(message); process.exit(1); };
const hideKey = text => String(text).split(key).join('[key]');

const corpResponse = await fetch(`https://opendart.fss.or.kr/api/corpCode.xml?crtfc_key=${encodeURIComponent(key)}`, {signal: AbortSignal.timeout(60000)});
const corpBytes = Buffer.from(await corpResponse.arrayBuffer());
if (!corpResponse.ok || corpBytes.readUInt32LE(0) !== 0x04034b50) fail(`고유번호 파일을 받지 못했습니다 (HTTP ${corpResponse.status}): ${hideKey(corpBytes.toString('utf8', 0, 300)).replace(/\s+/g, ' ')}`);
const xml = unzipSingle(corpBytes, inflateRawSync).toString('utf8');
const corpOf = new Map();
for (const [, block] of xml.matchAll(/<list>([\s\S]*?)<\/list>/g)) {
  const stock = block.match(/<stock_code>\s*([0-9A-Z]{6})\s*<\/stock_code>/)?.[1], corp = block.match(/<corp_code>\s*(\d{8})\s*<\/corp_code>/)?.[1];
  if (stock && corp) corpOf.set(stock, corp);
}
const stocks = JSON.parse(await readFile(join(root, 'master.json'), 'utf8')).filter(s => s.kind === 'STOCK' && corpOf.has(s.code));
if (stocks.length < 1000) fail(`고유번호와 연결된 종목이 너무 적습니다 (${stocks.length}).`);

const rowsByCode = new Map(); // the documented response rows carry stock_code (not corp_code)
for (let i = 0; i < stocks.length; i += 100) {
  await new Promise(resolve => setTimeout(resolve, 300));
  const corps = stocks.slice(i, i + 100).map(s => corpOf.get(s.code)).join(',');
  const url = `https://opendart.fss.or.kr/api/fnlttMultiAcnt.json?crtfc_key=${encodeURIComponent(key)}&corp_code=${corps}&bsns_year=${year}&reprt_code=11011`;
  const body = await (await fetch(url, {signal: AbortSignal.timeout(30000)})).json();
  if (body.status === '013') continue; // no annual report data for this batch
  if (body.status !== '000') fail(`OpenDART 오류 ${body.status}: ${hideKey(body.message || '')}`);
  for (const row of body.list || []) {
    const code = String(row.stock_code || '').trim();
    if (!rowsByCode.has(code)) rowsByCode.set(code, []);
    rowsByCode.get(code).push(row);
  }
  console.log(`${Math.min(i + 100, stocks.length)}/${stocks.length}`);
}
const fundamentals = {};
for (const stock of stocks) {
  const picked = pickAccounts(rowsByCode.get(stock.code) || []);
  if (picked) fundamentals[stock.code] = picked;
}
const target = join(root, 'fundamentals.json'), temp = `${target}.${process.pid}.tmp`;
try {
  await writeFile(temp, JSON.stringify({year, reportCode: '11011', generatedAt: new Date().toISOString(), source: 'OpenDART fnlttMultiAcnt (사업보고서, 연결 우선·없으면 별도)', fundamentals}), 'utf8');
  await rename(temp, target);
} catch (error) { await unlink(temp).catch(() => {}); throw error; }
console.log(JSON.stringify({year, stocks: stocks.length, withData: Object.keys(fundamentals).length}));
// Also into the history store when STORE_URL and STORE_TOKEN are set (only the numbers, never the key).
await sendFromScript('/v1/fundamentals', Object.entries(fundamentals).map(([code, f]) => ({year, code, revenue: f.revenue, revenue_prev: f.revenuePrev, operating_income: f.operatingIncome, net_income: f.netIncome, equity: f.equity, fs: f.fs})));
