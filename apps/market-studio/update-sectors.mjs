// Builds sectors.json (stock code → 업종명) from the 업종명 field (bstp_kor_isnm) of the 나무 현재가 API.
// The public master file only has 업종 codes without names, so one read-only quote per stock is needed.
// Run by the user with their own key: node --env-file=../../.env update-sectors.mjs   (about 16 minutes)
import { readFile, writeFile, rename, unlink } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { retryRateLimited } from './ratelimit.mjs';
import { sendFromScript } from './store.mjs';

const key = process.env.NHPLUG_APP_KEY, secret = process.env.NHPLUG_APP_SECRET;
if (!key || !secret) {
  console.error('NHPLUG_APP_KEY와 NHPLUG_APP_SECRET이 필요합니다. 예: node --env-file=../../.env update-sectors.mjs');
  process.exit(1);
}
const root = dirname(fileURLToPath(import.meta.url)), base = 'https://api.nhplug.com:8443';
const tokenUrl = new URL('/oauth2/token', base);
tokenUrl.search = new URLSearchParams({appkey: key, appsecretkey: secret, grant_type: 'client_credentials', scope: 'oob'});
const tokenResponse = await fetch(tokenUrl, {method: 'POST', headers: {'content-type': 'application/x-www-form-urlencoded'}, signal: AbortSignal.timeout(15000)});
const token = tokenResponse.ok ? (await tokenResponse.json()).access_token : null;
if (!token) { console.error(`나무 인증 실패 (HTTP ${tokenResponse.status}). 키를 확인하세요.`); process.exit(1); }

const stocks = JSON.parse(await readFile(join(root, 'master.json'), 'utf8')).filter(s => s.kind === 'STOCK');
const sectors = {};
let failed = 0;
for (const [i, stock] of stocks.entries()) {
  await new Promise(resolve => setTimeout(resolve, 350)); // official limit is 5 requests/second
  try {
    const res = await retryRateLimited(() => fetch(base + '/krstock/quote/v1/currentPrice', {method: 'POST', headers: {'content-type': 'application/json', authorization: `Bearer ${token}`}, body: JSON.stringify({Input_0: {market_cd: 'KRX', iem_cd: stock.code}}), signal: AbortSignal.timeout(15000)}));
    const name = res.ok ? String((await res.json()).Output_0?.bstp_kor_isnm || '').trim() : '';
    if (name) sectors[stock.code] = name; else failed++;
  } catch { failed++; }
  if ((i + 1) % 200 === 0) console.log(`${i + 1}/${stocks.length} · 실패 ${failed}`);
}
// Keep the previous file when most lookups failed (network or key problem), instead of writing a mostly empty map.
if (Object.keys(sectors).length < stocks.length * 0.8) { console.error(`업종명을 받은 종목이 너무 적습니다 (${Object.keys(sectors).length}/${stocks.length}). 기존 sectors.json을 유지합니다.`); process.exit(1); }
const target = join(root, 'sectors.json'), temp = `${target}.${process.pid}.tmp`;
try {
  await writeFile(temp, JSON.stringify({generatedAt: new Date().toISOString(), source: '나무 PLUG /krstock/quote/v1/currentPrice bstp_kor_isnm', sectors}), 'utf8');
  await rename(temp, target);
} catch (error) { await unlink(temp).catch(() => {}); throw error; }
console.log(JSON.stringify({stocks: stocks.length, withSector: Object.keys(sectors).length, failed}));
// Also into the history store when STORE_URL and STORE_TOKEN are set (codes and sector names only).
await sendFromScript('/v1/sectors', Object.entries(sectors).map(([code, sector]) => ({code, sector})));
