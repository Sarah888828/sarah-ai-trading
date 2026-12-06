// 뉴스·일정·공시·브리핑: parsers on trimmed copies of the real feeds/pages (2026-12-06), calendar windows in KST,
// and the rule-based briefing using only the numbers it is given.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseRss, mergeNews, newsFor, parseFomc, fomcEvents, beaEvents, parseBokMeetings, bokEvents, upcoming, dartRows, listedOnly, irNotices } from './news.mjs';
import { buildBriefing } from './briefing.mjs';

const rss = `<rss><channel><title>x</title>
<item><title><![CDATA[삼성전자, 주가 상승]]></title><link><![CDATA[https://www.mk.co.kr/news/stock/1]]></link><pubDate>Sun, 06 Dec 2026 16:58:00 +09:00</pubDate><description><![CDATA[본문은 쓰지 않음]]></description></item>
<item><title>Jensen Huang&#x2019;s week &amp; more</title><link>https://www.cnbc.com/a.html</link><pubDate>Sat, 05 Dec 2026 12:00:01 GMT</pubDate></item>
<item><title>no link</title><link>javascript:alert(1)</link><pubDate>Sat, 05 Dec 2026 12:00:01 GMT</pubDate></item>
</channel></rss>`;

test('RSS keeps title, link, source and time only; odd offsets and entities are read; non-https links are dropped', () => {
  const items = parseRss(rss, '매일경제');
  assert.equal(items.length, 2);
  assert.deepEqual(Object.keys(items[0]).sort(), ['link', 'publishedAt', 'source', 'title']);
  assert.equal(items[0].publishedAt, '2026-12-06T07:58:00.000Z');
  assert.equal(items[1].title, 'Jensen Huang’s week & more');
  const merged = mergeNews([items, [{...items[0], source: '중복'}]]);
  assert.equal(merged.length, 2); // same link once
  assert.equal(merged[0].source, '매일경제'); // newest first
  assert.deepEqual(newsFor(merged, '삼성전자').map(x => x.link), ['https://www.mk.co.kr/news/stock/1']);
  assert.deepEqual(newsFor(merged, '삼'), []); // too short a name matches too much
});

const fomcHtml = `<h4>2026 FOMC Meetings</h4>
<div class="fomc-meeting--shaded row fomc-meeting"><div class="fomc-meeting__month col-xs-5"><strong>December</strong></div><div class="fomc-meeting__date col-xs-4">8-9*</div></div>
<h4>2027 FOMC Meetings</h4>
<div class="row fomc-meeting"><div class="fomc-meeting__month col-xs-5"><strong>January</strong></div><div class="fomc-meeting__date col-xs-4">26-27</div></div>`;

test('FOMC meetings come from the Fed page; the decision lands on the next day in Korea', () => {
  const meetings = parseFomc(fomcHtml);
  assert.deepEqual(meetings, [{year: 2026, month: 12, days: [8, 9], sep: true}, {year: 2027, month: 1, days: [26, 27], sep: false}]);
  const [dec, jan] = fomcEvents(meetings);
  assert.equal(dec.date, '20261210');
  assert.match(dec.title, /경제전망/);
  assert.equal(jan.date, '20270128');
});

test('BEA release times convert from UTC to KST, and only the followed releases are kept', () => {
  const events = beaEvents({'Gross Domestic Product': {release_dates: ['2026-12-23T13:30:00+00:00', '2026-12-23T13:30:00+00:00']}, 'Marine Economy Satellite Account': {release_dates: ['2026-12-10T13:30:00+00:00']}, Broken: {}});
  assert.deepEqual(events.map(e => [e.date, e.time, e.title]), [['20261223', '22:30', 'GDP 발표']]);
});

test('BOK meeting dates are read from the page text, and the window is from today through 60 days', () => {
  const html = '<td>01월 15일(목)</td><td>02월 26일(목)</td><td>02월 26일(목)</td><td>12월 25일 휴일</td>';
  const dates = parseBokMeetings(html, 2027);
  assert.deepEqual(dates, ['20270115', '20270226']);
  const events = [...bokEvents(dates), {date: '20261205', country: 'US', title: 'past'}, {date: '20261210', time: '04:00', country: 'US', title: 'b'}, {date: '20261210', time: '03:00', country: 'US', title: 'a'}];
  assert.deepEqual(upcoming(events, '20261206', 60).map(e => e.title), ['a', 'b', '한국은행 기준금리 결정']); // 2/26 is past 60 days
});

test('DART rows link to the filing, keep listed companies only, and IR notices skip results', () => {
  const rows = dartRows([
    {corp_name: 'A', stock_code: '005930', corp_cls: 'Y', report_nm: '기업설명회(IR)개최(안내공시)  ', rcept_no: '20261204000001', rcept_dt: '20261204'},
    {corp_name: 'B', stock_code: '000660', corp_cls: 'K', report_nm: '기업설명회(IR)개최결과', rcept_no: '20261205000002', rcept_dt: '20261205'},
    {corp_name: 'C', stock_code: '', corp_cls: 'E', report_nm: '기업설명회(IR)개최', rcept_no: '3', rcept_dt: '20261205'},
  ]);
  assert.equal(rows[0].link, 'https://dart.fss.or.kr/dsaf001/main.do?rcpNo=20261204000001');
  assert.equal(rows[0].title, '기업설명회(IR)개최(안내공시)');
  assert.deepEqual(listedOnly(rows).map(r => r.corp), ['B', 'A']);
  assert.deepEqual(irNotices(rows).map(r => r.corp), ['A']);
});

const quote = (price, change, tradeDate = '20261204') => ({price, change, tradeDate});
test('the briefing uses only given numbers, drops missing parts, and never gives advice', () => {
  const lines = buildBriefing({
    kospi: quote(5241.55, -5.01), spx: quote(7297.07, -1.47), comp: quote(24186.78, -2.37), dji: null,
    fx: {rate: 1318.2}, rates: {latest: {y10: 5.08}, previous: {y10: 5.07}}, wti: {price: 83.07, change: -1.53}, gold: null,
    sectors: [{sector: '반도체', change: 1.2, collected: 10}, {sector: '은행', change: -2.5, collected: 5}, {sector: '소수', change: 9, collected: 1}],
    weekend: {KR: true, US: true},
  });
  assert.match(lines[0], /주말/);
  assert.equal(lines[1], '코스피(12/4, 5,241.55)는 전일보다 5.01% 내렸습니다.');
  assert.equal(lines[2], '미국은 12/4 S&P 500 −1.47%, 나스닥 종합 −2.37%입니다.');
  assert.match(lines[3], /반도체\(\+1\.20%\).*은행\(−2\.50%\)/); // a 1-stock sector is not picked
  assert.equal(lines[4], '원/달러 1,318.2원, 미 국채 10년 5.08%(+1bp), WTI $83.07(−1.53%)입니다.');
  assert.ok(!lines.some(l => /사세요|파세요|매수|매도|추천|전망/.test(l)));
  assert.deepEqual(buildBriefing({}), []);
  assert.equal(buildBriefing({kospi: quote(100, 0)})[0], '코스피(12/4, 100)는 전일보다 변동이 없었습니다.');
});
