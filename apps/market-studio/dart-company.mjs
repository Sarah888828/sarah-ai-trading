// Per-company disclosures for the dashboard's "기업 공시" button, straight from OpenDART (opendart.fss.or.kr).
// The OpenDART key goes to OpenDART only, never to a third-party server. Every reply is read with a byte cap.
import { inflateRawSync } from 'node:zlib';
import { unzipSingle } from './screener.mjs';
import { dartRows } from './news.mjs';

const DART = 'https://opendart.fss.or.kr/api/';
export const LIST_CAP = 1 << 20;        // list.json: 100 rows are ~30 KB
export const CORP_ZIP_CAP = 32 << 20;   // corpCode.xml zip: a few MB
export const CORP_XML_CAP = 128 << 20;  // its unzipped XML: ~30 MB

// Reads a fetch Response body, and stops with an error once it passes `max` bytes.
export async function readCapped(response, max) {
  const declared = Number(response.headers?.get?.('content-length'));
  if (declared > max) throw new Error('RESPONSE_TOO_LARGE');
  if (!response.body?.getReader) {
    const buf = Buffer.from(await response.arrayBuffer());
    if (buf.length > max) throw new Error('RESPONSE_TOO_LARGE');
    return buf;
  }
  const reader = response.body.getReader(), parts = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > max) { await reader.cancel().catch(() => {}); throw new Error('RESPONSE_TOO_LARGE'); }
    parts.push(Buffer.from(value));
  }
  return Buffer.concat(parts);
}

// corpCode.xml → Map(stock_code → corp_code), listed companies only.
export function parseCorpCodes(xml) {
  const map = new Map();
  for (const [, block] of String(xml).matchAll(/<list>([\s\S]*?)<\/list>/g)) {
    const stock = block.match(/<stock_code>\s*([0-9A-Z]{6})\s*<\/stock_code>/)?.[1], corp = block.match(/<corp_code>\s*(\d{8})\s*<\/corp_code>/)?.[1];
    if (stock && corp) map.set(stock, corp);
  }
  return map;
}

const ymd = d => d.toISOString().slice(0, 10).replaceAll('-', '');
const dash = s => `${s.slice(0, 4)}-${s.slice(4, 6)}-${s.slice(6, 8)}`;

export function filingsText(rows) {
  if (!rows.length) return '최근 1년 공시가 없습니다.';
  return rows.map(r => `${dash(r.date)}  ${r.title}\n            ${r.link}`).join('\n');
}

// One client per server: the corp-code table is downloaded once a day and kept in memory.
export function dartCompanyClient({ fetchImpl = fetch, now = () => new Date(), ttl = 24 * 3600000 } = {}) {
  let corp = null, corpAt = 0;
  async function corpCodes(key) {
    if (corp && now() - corpAt < ttl) return corp;
    const pending = (async () => {
      const u = new URL('corpCode.xml', DART); u.search = new URLSearchParams({ crtfc_key: key });
      const r = await fetchImpl(u, { redirect: 'error', signal: AbortSignal.timeout(60000) });
      const zip = await readCapped(r, CORP_ZIP_CAP);
      if (!r.ok || zip.length < 4 || zip.readUInt32LE(0) !== 0x04034b50) throw new Error('OpenDART 고유번호 파일을 받지 못했습니다.');
      return parseCorpCodes(unzipSingle(zip, b => inflateRawSync(b, { maxOutputLength: CORP_XML_CAP })).toString('utf8'));
    })();
    corp = pending; corpAt = now();
    try { return await pending; } catch (err) { corp = null; throw err; }
  }
  return async function companyFilings(code, key) {
    if (!/^[0-9A-Z]{6}$/.test(code)) throw new Error('INVALID_CODE');
    if (!key) throw new Error('NOT_CONFIGURED');
    const corpCode = (await corpCodes(key)).get(code);
    if (!corpCode) return { source: 'OpenDART 공시검색', code, text: 'OpenDART에 등록된 상장회사가 아닙니다(ETF·ETN 등).', receivedAt: now().toISOString() };
    const end = now(), begin = new Date(end.getTime() - 365 * 86400000);
    const u = new URL('list.json', DART);
    u.search = new URLSearchParams({ crtfc_key: key, corp_code: corpCode, bgn_de: ymd(begin), end_de: ymd(end), page_count: '100', page_no: '1' });
    const r = await fetchImpl(u, { redirect: 'error', signal: AbortSignal.timeout(15000) });
    let d;
    try { d = JSON.parse((await readCapped(r, LIST_CAP)).toString('utf8')); } catch (err) { throw new Error(err.message === 'RESPONSE_TOO_LARGE' ? err.message : 'OpenDART 응답을 읽지 못했습니다.'); }
    if (d.status !== '000' && d.status !== '013') throw new Error(`OpenDART 응답 코드 ${String(d.status || r.status).replace(/[^0-9A-Za-z]/g, '').slice(0, 6)}`);
    const rows = dartRows(d.list).sort((a, b) => b.date.localeCompare(a.date)).slice(0, 50);
    return { source: 'OpenDART 공시검색', code, text: filingsText(rows), rows, receivedAt: now().toISOString() };
  };
}
