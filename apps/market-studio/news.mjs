// 뉴스·브리핑·캘린더·공시 parsers. Pure; shared by server.mjs and the tests.
// News keeps only title, source, time and link (no article text). Calendar items come only from official pages/files.

const decode = s => String(s ?? '').replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
  .replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16))).replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(Number(d)))
  .replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&').replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim();
const tag = (item, name) => { const m = item.match(new RegExp(`<${name}(?:\\s[^>]*)?>([\\s\\S]*?)</${name}>`)); return m ? decode(m[1]) : ''; };

// RSS 2.0 → [{title, link, source, publishedAt}]. "+09:00" offsets are normalised so Date.parse reads them.
export function parseRss(xml, source) {
  return [...String(xml).matchAll(/<item[\s>][\s\S]*?<\/item>/g)].map(([item]) => {
    const title = tag(item, 'title'), link = tag(item, 'link'), raw = tag(item, 'pubDate').replace(/([+-]\d{2}):(\d{2})$/, '$1$2');
    const time = Date.parse(raw);
    return {title, link, source, publishedAt: Number.isFinite(time) ? new Date(time).toISOString() : null};
  }).filter(n => n.title && /^https:\/\//.test(n.link));
}
// Newest first, one entry per link and per identical title, up to n.
export function mergeNews(lists, n = 30) {
  const seen = new Set();
  return lists.flat().filter(x => x.publishedAt).sort((a, b) => b.publishedAt.localeCompare(a.publishedAt))
    .filter(x => { if (seen.has(x.link) || seen.has(x.title)) return false; seen.add(x.link); seen.add(x.title); return true; }).slice(0, n);
}
// Headlines that mention the stock name (RSS only, so a small company may have none).
export const newsFor = (items, name) => name && name.length >= 2 ? items.filter(x => x.title.includes(name)) : [];

// --- 경제 캘린더 ---
const MONTHS = ['january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october', 'november', 'december'];
const kstDay = ms => new Intl.DateTimeFormat('en-CA', {timeZone: 'Asia/Seoul', year: 'numeric', month: '2-digit', day: '2-digit'}).format(new Date(ms)).replaceAll('-', '');
const kstTime = ms => new Intl.DateTimeFormat('en-GB', {timeZone: 'Asia/Seoul', hour: '2-digit', minute: '2-digit', hourCycle: 'h23'}).format(new Date(ms));

// federalreserve.gov FOMC calendar page → meetings [{year, month, days:[first,last], sep}] (sep: '*' = projections).
export function parseFomc(html) {
  const out = [];
  const s = String(html);
  for (const m of s.matchAll(/(\d{4}) FOMC Meetings/g)) {
    const year = Number(m[1]), start = m.index, next = s.indexOf('FOMC Meetings', start + 20);
    const seg = s.slice(start, next > 0 ? next : start + 40000);
    for (const [, month, date] of seg.matchAll(/fomc-meeting__month[^>]*>\s*<strong>([^<]+)<\/strong>[\s\S]*?fomc-meeting__date[^>]*>([^<]+)</g)) {
      const mi = MONTHS.indexOf(month.trim().toLowerCase().split('/')[0]);
      const d = date.trim().match(/^(\d{1,2})(?:-(\d{1,2}))?(\*)?/);
      if (mi < 0 || !d || /notation|unscheduled/i.test(date)) continue;
      out.push({year, month: mi + 1, days: [Number(d[1]), Number(d[2] || d[1])], sep: Boolean(d[3])});
    }
  }
  return out;
}
// The decision comes on the meeting's last day in Washington, which is already the next morning in Korea.
export function fomcEvents(meetings) {
  return meetings.filter(m => m.days[1] >= m.days[0]).map(m => {
    const usDate = `${m.year}${String(m.month).padStart(2, '0')}${String(m.days[1]).padStart(2, '0')}`;
    const next = new Date(Date.UTC(m.year, m.month - 1, m.days[1] + 1));
    return {date: next.toISOString().slice(0, 10).replaceAll('-', ''), time: null, country: 'US', title: `FOMC 금리 결정${m.sep ? '(경제전망 포함)' : ''}`,
      note: `미국 ${m.month}/${m.days[0]}~${m.days[1]} 회의, 결정은 미국 ${m.month}/${m.days[1]} 오후(한국 다음 날 새벽)`, usDate, source: '미 연준 FOMC 일정'};
  });
}
// apps.bea.gov release_dates.json (UTC times) → events in KST for the releases people follow.
const BEA = {'Gross Domestic Product': 'GDP', 'Personal Income and Outlays': '개인소득·지출(PCE 물가)', 'U.S. International Trade in Goods and Services': '무역수지'};
export function beaEvents(json) {
  const out = [];
  for (const [name, label] of Object.entries(BEA)) {
    for (const iso of new Set(json?.[name]?.release_dates || [])) {
      const ms = Date.parse(iso);
      if (Number.isFinite(ms)) out.push({date: kstDay(ms), time: kstTime(ms), country: 'US', title: `${label} 발표`, note: null, source: '미 경제분석국(BEA) 발표 일정'});
    }
  }
  return out;
}
// bok.or.kr 통화정책방향 결정회의 page of one year → meeting dates ("01월 15일(목)") as YYYYMMDD.
export function parseBokMeetings(html, year) {
  const text = String(html).replace(/<[^>]+>/g, ' ');
  return [...new Set([...text.matchAll(/(\d{2})월 (\d{2})일\([월화수목금토일]\)/g)].map(m => `${year}${m[1]}${m[2]}`))].sort();
}
export const bokEvents = dates => dates.map(date => ({date, time: null, country: 'KR', title: '한국은행 기준금리 결정', note: '금융통화위원회 통화정책방향 회의', source: '한국은행 통화정책방향 결정회의'}));
// Events from today (KST) through `days` days, by date then time.
export function upcoming(events, today, days = 60) {
  const end = new Date(Date.UTC(+today.slice(0, 4), +today.slice(4, 6) - 1, +today.slice(6) + days)).toISOString().slice(0, 10).replaceAll('-', '');
  return events.filter(e => e.date >= today && e.date <= end).sort((a, b) => a.date.localeCompare(b.date) || String(a.time || '').localeCompare(String(b.time || '')));
}

// --- OpenDART 공시 ---
const dartLink = no => `https://dart.fss.or.kr/dsaf001/main.do?rcpNo=${encodeURIComponent(no)}`;
export function dartRows(list) {
  return (Array.isArray(list) ? list : []).map(x => ({date: String(x.rcept_dt || ''), corp: String(x.corp_name || '').trim(), code: String(x.stock_code || '').trim(), market: {Y: '코스피', K: '코스닥', N: '코넥스'}[x.corp_cls] || '기타',
    title: String(x.report_nm || '').replace(/\s+/g, ' ').trim(), link: dartLink(x.rcept_no)})).filter(x => x.title && x.date);
}
// Listed companies only (stock_code), newest first.
export const listedOnly = rows => rows.filter(r => /^[0-9A-Z]{6}$/.test(r.code)).sort((a, b) => b.date.localeCompare(a.date));
// IR meeting notices ("기업설명회(IR)개최", "…(안내공시)"); results and corrections of results are left out.
export const irNotices = rows => listedOnly(rows).filter(r => /기업설명회\(IR\)개최/.test(r.title) && !/결과/.test(r.title));
