import { test } from 'node:test';
import assert from 'node:assert/strict';
import { deflateRawSync } from 'node:zlib';
import { readFile } from 'node:fs/promises';
import { dartCompanyClient, parseCorpCodes, readCapped, LIST_CAP } from './dart-company.mjs';

// a one-file zip like OpenDART's corpCode.xml
function zipOf(text) {
  const name = Buffer.from('CORPCODE.xml'), data = deflateRawSync(Buffer.from(text));
  const local = Buffer.alloc(30); local.writeUInt32LE(0x04034b50, 0); local.writeUInt16LE(8, 8); local.writeUInt32LE(data.length, 18); local.writeUInt16LE(name.length, 26);
  const central = Buffer.alloc(46); central.writeUInt32LE(0x02014b50, 0); central.writeUInt16LE(8, 10); central.writeUInt32LE(data.length, 20); central.writeUInt16LE(name.length, 28); central.writeUInt32LE(0, 42);
  const cdStart = local.length + name.length + data.length, end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt32LE(central.length + name.length, 12); end.writeUInt32LE(cdStart, 16);
  return Buffer.concat([local, name, data, central, name, end]);
}
const XML = '<result><list><corp_code>00126380</corp_code><stock_code>005930</stock_code></list><list><corp_code>00000001</corp_code><stock_code> </stock_code></list></result>';

test('parseCorpCodes keeps listed companies only', () => {
  assert.deepEqual([...parseCorpCodes(XML)], [['005930', '00126380']]);
});

test('company filings go to opendart.fss.or.kr only, once a day for the code table', async () => {
  const urls = [];
  const fetchImpl = async url => {
    urls.push(new URL(url));
    if (String(url).includes('corpCode.xml')) return new Response(zipOf(XML));
    return Response.json({status: '000', list: [{rcept_dt: '20261201', corp_name: '삼성전자', stock_code: '005930', corp_cls: 'Y', report_nm: '분기보고서', rcept_no: '20261201000001'}]});
  };
  const filings = dartCompanyClient({fetchImpl, now: () => new Date('2026-12-16T00:00:00Z')});
  const a = await filings('005930', 'k');
  await filings('005930', 'k');
  assert.ok(urls.every(u => u.hostname === 'opendart.fss.or.kr'));
  assert.equal(urls.filter(u => u.pathname.endsWith('corpCode.xml')).length, 1);
  const list = urls.find(u => u.pathname.endsWith('list.json'));
  assert.equal(list.searchParams.get('corp_code'), '00126380');
  assert.equal(list.searchParams.get('bgn_de'), '20251216');
  assert.match(a.text, /2026-12-01 {2}분기보고서/);
  assert.equal(a.source, 'OpenDART 공시검색');
  const etf = await filings('069500', 'k');
  assert.match(etf.text, /상장회사가 아닙니다/);
  await assert.rejects(filings('bad', 'k'), /INVALID_CODE/);
  await assert.rejects(filings('005930', ''), /NOT_CONFIGURED/);
});

test('an oversized reply is refused', async () => {
  await assert.rejects(readCapped(new Response(Buffer.alloc(LIST_CAP + 1)), LIST_CAP), /RESPONSE_TOO_LARGE/);
  await assert.rejects(readCapped(new Response('x', {headers: {'content-length': String(LIST_CAP + 1)}}), LIST_CAP), /RESPONSE_TOO_LARGE/);
  assert.equal((await readCapped(new Response('ok'), 10)).toString(), 'ok');
});

test('no Market Studio file sends anything to the OpenProxy fly.dev server', async () => {
  for (const f of ['server.mjs', 'dart-company.mjs', 'app.js']) assert.doesNotMatch(await readFile(new URL(f, import.meta.url), 'utf8'), /fly\.dev|openproxy\.mjs/i, f);
});
