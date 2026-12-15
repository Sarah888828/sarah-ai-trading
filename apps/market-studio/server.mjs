import http from 'node:http';
import { readFile } from 'node:fs/promises';
import { writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { dartCompanyClient } from './dart-company.mjs';
import { createKiwoomClient } from './kiwoom.mjs';
import { loadPortfolio, cacheFor } from './portfolio.mjs';
import { retryRateLimited, createPacer } from './ratelimit.mjs';
import { AsyncLocalStorage } from 'node:async_hooks';
import { mockCall, mockSectors, mockFundamentals, mockTreasuryCsv, mockKiwoom } from './mock.mjs';
import { futureCandidates, parseFuture, pickFront, parseGold, parseTreasuryCsv, investorTotals, netBuyTop, usTradeValueTop } from './macro.mjs';
import { stockMetrics } from './metrics.mjs';
import { createSnapshotStore, kstDate } from './snapshot.mjs';
import { accessAllowed, ownOrigin, SIDE_EFFECT_GETS, sideEffectGetAllowed } from './access.mjs';
import { parseRss, mergeNews, newsFor, parseFomc, fomcEvents, beaEvents, parseBokMeetings, bokEvents, upcoming, dartRows, listedOnly, irNotices } from './news.mjs';
import { buildBriefing } from './briefing.mjs';
import { cutAtBreak } from './replay.mjs';
import { runLab, cleanSettings } from './strategy-lab.mjs';
import { alignSeries, taxFor, DEFAULT_COSTS } from './backtest.mjs';
import { normalizeEntry, filterEntries, summarize } from './journal.mjs';
import { createJournalStore } from './journal-store.mjs';
import { mkdir, writeFile as writeFileAsync, readdir, unlink } from 'node:fs/promises';
import { sectorRanking } from './market-stats.mjs';
import { createStoreClient, createBatcher, quoteRow, portfolioPayload } from './store.mjs';
import { createDailyRecorder } from './daily-record.mjs';
import { checkPortfolio, stockWeights, performance } from './research-portfolio.mjs';
import { loadPortfolios, loadGroups, loadExports, loadMapping, linksOf, closeMap, capOn, masterCloseDate, exportMomentumView, closedBars, indexLevel, savedIsFresh } from './research-data.mjs';
const kstTime=()=>new Intl.DateTimeFormat('en-GB',{timeZone:'Asia/Seoul',hour:'2-digit',minute:'2-digit',hour12:false}).format(new Date()).replace(':','');
import { mockResearchBars } from './mock.mjs';
// MOCK=1 answers every 나무 request with fake data from mock.mjs (no key, no network); PORT lets a test server avoid 8766.
// MOCK_DELAY_MS delays each fake 나무 request, like the real network (a /api/snap makes two requests).
const mock=process.env.MOCK==='1', mockDelay=Number(process.env.MOCK_DELAY_MS)||0, port=Number(process.env.PORT||8766);
// Tailscale: TS_HOSTNAME is this PC's ts.net name, TS_ALLOWED_LOGIN the one Tailscale login let in through it (access.mjs).
const access={port,tsHost:process.env.TS_HOSTNAME||'',allowedLogin:process.env.TS_ALLOWED_LOGIN||''};
// History store (apps/store): off unless STORE_URL and STORE_TOKEN are set.
const store=createStoreClient({url:process.env.STORE_URL,token:process.env.STORE_TOKEN,mock});
const quoteBatch=store&&createBatcher(rows=>store.rows('/v1/quotes',rows));
// MOCK_KIWOOM=1 (with MOCK=1) answers Kiwoom TRs with fake data, to check the screens without a Kiwoom key.
const mockKiwoomOn=mock&&process.env.MOCK_KIWOOM==='1';
const kiwoomReady=mockKiwoomOn||Boolean(process.env.KIWOOM_APP_KEY&&process.env.KIWOOM_APP_SECRET);
const kiwoomQuote=createKiwoomClient({key:process.env.KIWOOM_APP_KEY,secret:process.env.KIWOOM_APP_SECRET});
const kiwoomTr=mockKiwoomOn?async apiId=>mockKiwoom(apiId):kiwoomQuote.tr;

const root = dirname(fileURLToPath(import.meta.url));
// MOCK keeps its fake snapshot apart so a real server never shows it.
const snapshots = createSnapshotStore(join(root, mock ? 'data/mock' : 'data'));
const instruments = readFile(join(root,'master.json'),'utf8').then(text=>new Map(JSON.parse(text).map(item=>[item.code,item.kind])));
let appKey = process.env.NHPLUG_APP_KEY;
let appSecret = process.env.NHPLUG_APP_SECRET;
const base = 'https://api.nhplug.com:8443';
let token, expiresAt = 0, pending;
const pacedRequest=createPacer();
// true inside a /api/snap (all-stock collection) request, so its 나무 calls wait behind the ones a person made.
const collecting=new AsyncLocalStorage();
// Requests the browser marks x-ms-auto: 1 (auto-refresh) run as 'auto': after a person's requests, before the collection.
const queueLevel=()=>{const v=collecting.getStore();return v===true?2:v==='auto'?1:0;};

async function getToken() {
  if (token && Date.now() < expiresAt - 60000) return token;
  if (!appKey || !appSecret) throw new Error('API 키가 설정되지 않았습니다. start.mjs를 실행하세요.');
  if (pending) return pending;
  pending = (async () => {
    const url = new URL('/oauth2/token', base);
    url.search = new URLSearchParams({appkey: appKey, appsecretkey: appSecret, grant_type: 'client_credentials', scope: 'oob'});
    const res = await fetch(url, {method:'POST', headers:{'content-type':'application/x-www-form-urlencoded'}, signal:AbortSignal.timeout(15000)});
    if (!res.ok) { const data=await res.json().catch(()=>({})); const code=String(data.error_code || data.rsp_cd || data.error || '').replace(/[^A-Za-z0-9_.-]/g,'').slice(0,40); throw new Error(`나무 인증에 실패했습니다 (HTTP ${res.status}${code ? `, ${code}` : ''}).`); }
    const body = await res.json();
    if (!body.access_token || !Number.isFinite(Number(body.expires_in))) throw new Error('인증 응답을 확인할 수 없습니다.');
    token = body.access_token; expiresAt = Date.now() + Number(body.expires_in) * 1000;
    return token;
  })();
  try { return await pending; } finally { pending = null; }
}

async function call(path, input, headers = {}, retry = true) {
  if (mock) { if (mockDelay) await new Promise(resolve=>setTimeout(resolve,mockDelay)); return mockCall(path, input, headers); }
  const accessToken = await getToken();
  const res = await retryRateLimited(()=>pacedRequest(()=>fetch(base + path, {method:'POST', headers:{'content-type':'application/json', authorization:`Bearer ${accessToken}`, ...headers}, body:JSON.stringify({Input_0:input}), signal:AbortSignal.timeout(15000)}), queueLevel()));
  if (res.status === 401 && retry) { token = null; return call(path, input, headers, false); }
  const body = await res.json().catch(()=>({}));
  return {ok:res.ok, status:res.status, body, headers:{cts:res.headers.get('cts'), cts_flag:res.headers.get('cts_flag')}};
}
async function query(path, input) {
  const {ok, status, body:result} = await call(path, input);
  const code=String(result.rsp_cd||'').replace(/[^A-Za-z0-9_.-]/g,'').slice(0,40);
  if (!ok || !result.Output_0) throw new Error(`나무 시세 조회 실패 (HTTP ${status}${code ? `, 응답코드 ${code}` : ''}).`);
  return result.Output_0;
}
const configured = () => mock || Boolean(appKey && appSecret);
// A fresh balance also updates today's row in the store (not awaited; a failure only changes the status line).
// lastPortfolioWrite lets the daily recorder wait for that write.
let lastPortfolioWrite=Promise.resolve(false);
const portfolio = cacheFor(30000, async () => { const data=await loadPortfolio(call, holdingChange); if(store)lastPortfolioWrite=store.portfolio(portfolioPayload(data, kstDate())); return data; });
// Weekdays after 16:00 KST, one balance lookup a day so 자산 추이 fills in without opening the tab (daily-record.mjs).
// Runs at the auto-refresh queue level. Off with DAILY_RECORD=0, and without a store or 나무 keys.
const dailyRecord=createDailyRecorder({
  ready:()=>Boolean(store)&&configured(),
  record:async()=>{ await collecting.run('auto',()=>portfolio()); return lastPortfolioWrite; },
  log:message=>console.log(`${new Date().toISOString()} ${message}`),
});
async function holdingChange(h) {
  if (h.market === 'KR') return (await instruments).has(h.code) ? (await quoteOnly(h.code)).change : null;
  if (h.market !== 'US') return null; // only US quotes are verified via /gbstock/quote/v1/current; other markets show N/A
  return number((await query('/gbstock/quote/v1/current', {iem_cd:h.code})).pctchng);
}
const number = value => { if (value === null || value === undefined || String(value).trim() === '') return null; const n=Number(String(value).replaceAll(',','')); return Number.isFinite(n) ? n : null; };
const date = value => { const s=String(value||'').trim(); if(/^\d{8}$/.test(s))return s; const m=s.match(/^(\d{2})\/(\d{2})\/(\d{2})$/); if(!m)return ''; const year=Number(m[1]); return `${year<=69?'20':'19'}${m[1]}${m[2]}${m[3]}`; };
async function quoteOnly(code) {
  const kind=(await instruments).get(code);
  if(!kind)throw new Error('종목마스터에 없는 코드입니다.');
  const isFund=kind==='ETF'||kind==='ETN';
  const quote=isFund ? await query('/krstock/quote/v1/etfCurrent',{iem_cd:code}) : await query('/krstock/quote/v1/currentPrice',{market_cd:'KRX',iem_cd:code});
  const price=number(quote.stck_prpr), previous=number(isFund?quote.prdy_clpr:quote.stck_prdy_clpr);
  if(price===null||price<=0||previous===null||previous<=0)throw new Error('유효한 현재가가 없습니다.');
  return {code,price,change:(price-previous)/previous*100,receivedAt:new Date().toISOString()};
}
async function dollarRate() {
  const q=await query('/gbstock/quote/v1/current',{iem_cd:'AAPL'});
  const rate=number(q.currency_prc);
  if(String(q.currency_unit||'').trim()!=='USD'||rate===null||rate<=0) throw new Error('유효한 환율이 없습니다.');
  return {currency:'USD',rate,receivedAt:new Date().toISOString(),source:'해외주식 AAPL 시세의 환율 필드'};
}
async function marketIndex(symbol) {
  const today=new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Seoul',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date()).replaceAll('-','');
  const r=await call('/gbstock/quote/v1/symbolIndexFxPeriod',{iem_cd:symbol,end_dt:today,array_cnt:'30',maxavg:'',gubun:'1',xtick:'001',today_cls:'0',scale_change:''});
  if(!r.ok||!r.body.Output_0)throw new Error(`나무 시세 조회 실패 (HTTP ${r.status}).`);
  const q=r.body.Output_0;
  const bars=(Array.isArray(r.body.Output_1)?r.body.Output_1:[]).map(b=>({date:date(b.bsop_date),close:number(b.ovrs_prpr)})).filter(b=>b.date&&b.close>0).sort((a,b)=>a.date.localeCompare(b.date));
  const price=number(q.ovrs_prpr),previous=number(q.prdy_clpr);
  const names={'.DJI':'다우존스 산업지수',SPX:'S&P500',KOSPI:'한국코스피지수',COMP:'나스닥 종합'};
  if(String(q.iem_cd||'').trim()!==symbol||String(q.iem_nm||'').trim()!==names[symbol]||price===null||price<=0||previous===null||previous<=0)throw new Error('유효한 지수 데이터가 없습니다.');
  // tradeDate: the last period bar's date (the day the price belongs to); qry_date only when bars are missing.
  return {symbol,name:String(q.iem_nm),price,change:(price-previous)/previous*100,tradeDate:bars.at(-1)?.date||date(q.qry_date)||null,queryDate:String(q.qry_date||''),queryTime:String(q.qry_time||''),bars,receivedAt:new Date().toISOString()};
}
// 원자재·금리 cards. WTI and gold go through the 나무 queue as a person's request (two or one calls, cached a minute).
async function wti() {
  const quotes=[];
  for(const code of futureCandidates('CL',kstDate())){ const r=await call('/gbfuture/quote/v1/current',{iem_cd:code,exnm:'FCME'}); if(r.ok&&r.body.Output_0)quotes.push(parseFuture(r.body.Output_0)); }
  const q=pickFront(quotes);
  if(!q)throw new Error('유효한 WTI 선물 시세가 없습니다.');
  return {...q,receivedAt:new Date().toISOString(),source:'나무 해외선물 시세(NYMEX WTI 원유 선물, 거래량 많은 월물)'};
}
async function gold() {
  const q=parseGold(await query('/krgold/quote/v1/goldCurrent',{iem_cd:'M04020000'}));
  if(!q)throw new Error('유효한 금 시세가 없습니다.');
  return {...q,receivedAt:new Date().toISOString(),source:'나무 KRX 금현물 시세(금 99.99_1kg, 원/g)'};
}
// U.S. Treasury Daily Par Yield Curve (공식, 키 없음, 일별). Early January may need last year's file for the previous day.
async function treasuryText(year) {
  if(mock)return mockTreasuryCsv(year);
  const url=`https://home.treasury.gov/resource-center/data-chart-center/interest-rates/daily-treasury-rates.csv/${year}/all?type=daily_treasury_yield_curve&field_tdr_date_value=${year}&page&_format=csv`;
  const res=await fetch(url,{signal:AbortSignal.timeout(15000)});
  if(!res.ok)throw new Error(`미 재무부 금리 파일을 받지 못했습니다 (HTTP ${res.status}).`);
  return res.text();
}
async function rates() {
  const year=Number(kstDate().slice(0,4));
  let r=parseTreasuryCsv(await treasuryText(year));
  if(!r?.previous){ const last=parseTreasuryCsv(await treasuryText(year-1)); r=r?{latest:r.latest,previous:last?.latest||null}:last; }
  if(!r)throw new Error('미 재무부 금리 파일을 읽지 못했습니다.');
  return {...r,receivedAt:new Date().toISOString(),source:'미 재무부 Daily Treasury Par Yield Curve Rates'};
}
// Short caches so a phone and a PC refreshing together share one upstream call.
const indexCache=Object.fromEntries(['.DJI','SPX','KOSPI','COMP'].map(sym=>[sym,cacheFor(30000,()=>marketIndex(sym))]));
const fxCache=cacheFor(30000,dollarRate), kosdaqCache=cacheFor(30000,()=>kiwoomQuote());
// --- 뉴스·일정·공시·브리핑 (3번). Not 나무 calls: plain fetches to official feeds/pages, each cached. MOCK never goes out.
const UA={'user-agent':'MarketStudio/1.0 (personal dashboard)'};
async function getText(url){const r=await fetch(url,{headers:UA,signal:AbortSignal.timeout(15000)});if(!r.ok)throw new Error(`HTTP ${r.status}`);return r.text();}
const FEEDS=[['KR','연합뉴스','https://www.yna.co.kr/rss/market.xml'],['KR','한국경제','https://www.hankyung.com/feed/finance'],['KR','매일경제','https://www.mk.co.kr/rss/50200011/'],['US','CNBC','https://www.cnbc.com/id/100003114/device/rss/rss.html'],['US','MarketWatch','https://feeds.content.dowjones.io/public/rss/mw_topstories']];
const news=cacheFor(5*60000,async()=>{
  if(mock){const now=Date.now();const item=(i,src)=>({title:`[모의] ${src} 헤드라인 ${i+1} 삼성전자`,link:`https://example.com/mock/${src}/${i}`,source:src,publishedAt:new Date(now-i*600000).toISOString()});return {KR:[0,1,2].map(i=>item(i,'모의 국내')),US:[0,1].map(i=>item(i,'모의 미국')),sources:FEEDS.map(([m,name])=>({market:m,name,ok:true})),receivedAt:new Date().toISOString(),mock:true};}
  const got=await Promise.all(FEEDS.map(async([market,name,url])=>{try{return {market,name,ok:true,items:parseRss(await getText(url),name)};}catch(err){return {market,name,ok:false,error:err.message==='The operation was aborted due to timeout'?'응답 없음':err.message,items:[]};}}));
  return {KR:mergeNews(got.filter(g=>g.market==='KR').map(g=>g.items)),US:mergeNews(got.filter(g=>g.market==='US').map(g=>g.items)),all:mergeNews(got.map(g=>g.items),400),sources:got.map(({items,...g})=>g),receivedAt:new Date().toISOString()};
});
const calendar=cacheFor(6*3600000,async()=>{
  const today=kstDate(), year=Number(today.slice(0,4)), events=[], sources=[];
  const step=async(name,fn)=>{try{const list=await fn();events.push(...list);sources.push({name,ok:true,count:list.length});}catch(err){sources.push({name,ok:false,error:err.message});}};
  if(mock){events.push({date:today,time:'22:30',country:'US',title:'[모의] 미국 지표 발표',note:null,source:'모의'});sources.push({name:'모의',ok:true,count:1});}
  else{
    await step('미 연준 FOMC 일정',async()=>fomcEvents(parseFomc(await getText('https://www.federalreserve.gov/monetarypolicy/fomccalendars.htm'))));
    await step('미 경제분석국(BEA) 발표 일정',async()=>beaEvents(JSON.parse(await getText('https://apps.bea.gov/API/signup/release_dates.json'))));
    await step('한국은행 통화정책방향 결정회의',async()=>{const out=[];for(const y of [year,year+1])out.push(...bokEvents(parseBokMeetings(await getText(`https://www.bok.or.kr/portal/singl/crncyPolicyDrcMtg/listYear.do?mtgSe=A&menuNo=200755&pYear=${y}`),y)));return out;});
  }
  const list=upcoming(events,today,60);
  const notes=['미국 CPI·고용: 미 노동통계국(BLS) 일정 파일이 자동 요청을 막아 넣지 못했습니다.','한국 경상수지·소비자물가: 공식 발표 일정을 키 없이 받을 곳을 아직 찾지 못했습니다.'];
  if(!mock&&!list.some(e=>e.country==='KR'))notes.unshift('한국은행 기준금리 결정: 앞으로 60일 안의 회의 날짜가 한국은행 페이지에 아직 없습니다(새해 일정 미게시).');
  return {today,events:list,sources,notes,receivedAt:new Date().toISOString(),mock};
});
const companyFilings=dartCompanyClient();
async function dartList(params,maxPages=1){
  const key=process.env.OPENDART_API_KEY;
  if(!key)throw new Error('OpenDART 키가 없습니다.');
  const rows=[];
  for(let page=1;page<=maxPages;page++){
    const u=new URL('https://opendart.fss.or.kr/api/list.json');u.search=new URLSearchParams({crtfc_key:key,page_count:'100',page_no:String(page),...params});
    const r=await fetch(u,{signal:AbortSignal.timeout(15000)});const d=await r.json().catch(()=>({}));
    if(d.status==='013')break; // 조회된 데이터 없음
    if(d.status!=='000')throw new Error(`OpenDART 응답 코드 ${String(d.status||r.status).replace(/[^0-9A-Za-z]/g,'').slice(0,6)}`);
    rows.push(...dartRows(d.list));
    if(page>=Number(d.total_page||1))break;
  }
  return rows;
}
const ymd=d=>d.toISOString().slice(0,10).replaceAll('-','');
const kstShift=days=>{const t=kstDate();return ymd(new Date(Date.UTC(+t.slice(0,4),+t.slice(4,6)-1,+t.slice(6)+days)));};
const majorDisclosures=cacheFor(10*60000,async()=>{
  if(mock)return {today:kstDate(),rows:[{date:kstDate(),corp:'[모의] 회사',code:'005930',market:'코스피',title:'[모의] 주요사항보고서',link:'https://example.com/mock/dart'}],receivedAt:new Date().toISOString(),mock:true};
  const rows=listedOnly(await dartList({pblntf_ty:'B',bgn_de:kstShift(-6),end_de:kstDate()},3));
  return {today:kstDate(),rows:rows.slice(0,40),receivedAt:new Date().toISOString(),source:'OpenDART 공시검색(주요사항보고)'};
});
const irThisMonth=cacheFor(6*3600000,async()=>{
  if(mock)return {month:kstDate().slice(0,6),rows:[],receivedAt:new Date().toISOString(),mock:true};
  const first=kstDate().slice(0,6)+'01', rows=[];
  for(const t of ['I003','I001'])rows.push(...await dartList({pblntf_detail_ty:t,bgn_de:first,end_de:kstDate()},40));
  return {month:first.slice(0,6),rows:irNotices(rows),receivedAt:new Date().toISOString(),source:'OpenDART 공시검색(거래소공시 IR 개최 공시)'};
});
const weekday=tz=>new Intl.DateTimeFormat('en-US',{timeZone:tz,weekday:'short'}).format(new Date());
const briefing=cacheFor(60000,async()=>{
  const safe=p=>p.then(v=>v,()=>null);
  const [kospi,spx,comp,dji,fx,rates,wtiQ,goldQ]=await Promise.all([indexCache.KOSPI(),indexCache.SPX(),indexCache.COMP(),indexCache['.DJI'](),fxCache(),macro.rates(),macro.wti(),macro.gold()].map(safe));
  const flowsData=kiwoomReady?await safe(flows()):null;
  let sectors=[];
  try{const list=JSON.parse(await readFile(join(root,'master.json'),'utf8'));const names=mock?mockSectors(list.map(x=>x.code)).sectors:JSON.parse(await readFile(join(root,'sectors.json'),'utf8')).sectors||{};sectors=sectorRanking(list,(await snapshots.get()).entries,names);}catch{}
  const weekend={KR:/Sat|Sun/.test(weekday('Asia/Seoul')),US:/Sat|Sun/.test(weekday('America/New_York'))};
  return {lines:buildBriefing({kospi,spx,comp,dji,fx,rates,wti:wtiQ,gold:goldQ,flows:flowsData,sectors,weekend}),receivedAt:new Date().toISOString(),mock,
    used:{지수:Boolean(kospi||spx),환율:Boolean(fx),금리:Boolean(rates),원자재:Boolean(wtiQ||goldQ),수급:Boolean(flowsData),업종:sectors.length>0}};
});
// --- 차트 복기용 긴 일봉 (4번): 나무 기간별 시세 2쪽(최대 1,000봉 ≈ 4년), 종목당 하루 한 번만 받아 data/history에 저장.
const historyDir=join(root,mock?'data/mock/history':'data/history');
async function longBars(code){
  const kind=(await instruments).get(code);
  if(!kind)throw new Error('종목마스터에 없는 코드입니다.');
  const file=join(historyDir,`${code}.json`), today=kstDate();
  try{const saved=JSON.parse(await readFile(file,'utf8'));if(saved.savedDate===today)return saved;}catch{}
  const rows=[];let cts='';
  for(let page=0;page<2;page++){
    const r=await call('/krstock/quote/v1/period',{market_cd:'KRX',iem_cd:code,gubun:'1',array_cnt:'500',view_main_yn:'Y'},cts?{cts,cts_flag:'Y'}:{});
    if(!r.ok||!Array.isArray(r.body.Output_1))throw new Error(`나무 기간별 시세 조회 실패 (HTTP ${r.status}).`);
    rows.push(...r.body.Output_1);
    if(r.headers.cts_flag!=='Y'||!r.headers.cts)break;
    cts=r.headers.cts;
  }
  const all=[...new Map(rows.map(x=>[date(x.bsop_date),{date:date(x.bsop_date),open:number(x.stck_oprc),high:number(x.stck_hgpr),low:number(x.stck_lwpr),close:number(x.stck_prpr),volume:number(x.vol)}])).values()]
    .filter(b=>/^\d{8}$/.test(b.date)&&[b.open,b.high,b.low,b.close].every(n=>n>0)).sort((a,b)=>a.date.localeCompare(b.date));
  const {bars,cut}=cutAtBreak(all);
  const data={code,savedDate:today,bars,cut,source:'나무 기간별 시세(일봉, 정규장, 수정주가 아님)',receivedAt:new Date().toISOString()};
  await mkdir(historyDir,{recursive:true});await writeFileAsync(file,JSON.stringify(data),'utf8');
  return data;
}
// --- 전략 연구소: one run at a time on this PC. Bars come from longBars (data/history cache first, same 나무 queue),
// results go to data/lab/<id>.json (latest 20 kept). Simulation only; nothing here can place an order.
const labDir=join(root,mock?'data/mock/lab':'data/lab');
let labJob=null;
const labPeriods={all:Infinity,'3y':756,'2y':504};
// each: run every code on its own (up to 10), the other codes of the batch serving as 다른 종목. Otherwise 1~3 codes are
// one basket. peers: extra 다른 종목 codes. At most 10 distinct codes in all, so one run asks 나무 for at most 10 series.
const codeList=v=>[...new Set((Array.isArray(v)?v:[]).map(String))];
async function startLab(input){
  const each=input.each===true, codes=codeList(input.codes), peerCodes=codeList(input.peers).filter(c=>!codes.includes(c));
  if(!codes.length||codes.length>(each?10:3)||![...codes,...peerCodes].every(c=>/^[0-9A-Z]{6}$/.test(c)))throw new Error(each?'종목마다 따로 실행은 종목 코드를 1~10개 고르세요.':'종목 코드를 1~3개 고르세요.');
  if(codes.length+peerCodes.length>10)throw new Error('실행 종목과 다른 종목을 합쳐 10개까지 고를 수 있습니다.');
  const settings=cleanSettings(input.settings||{}), period=labPeriods[input.period]||Infinity;
  const fee=Number.isFinite(Number(input.costs?.fee))?Math.min(0.01,Math.max(0,Number(input.costs.fee))):DEFAULT_COSTS.fee;
  const slip=Number.isFinite(Number(input.costs?.slip))?Math.min(0.02,Math.max(0,Number(input.costs.slip))):DEFAULT_COSTS.slip;
  const taxIn=input.costs?.tax===''||input.costs?.tax===undefined||input.costs?.tax===null?null:Math.min(0.01,Math.max(0,Number(input.costs.tax)||0));
  const id=`${kstDate()}-${Date.now().toString(36)}`;
  const job={id,status:'running',progress:{stage:'일봉 불러오는 중'},startedAt:new Date().toISOString(),codes,period:input.period||'all'};
  labJob=job;
  (async()=>{
    try{
      const names=new Map(JSON.parse(await readFile(join(root,'master.json'),'utf8')).map(x=>[x.code,x.name]));
      const kinds=await instruments, all=new Map();
      for(const code of [...codes,...peerCodes]){job.progress={stage:'일봉 불러오는 중',code};const d=await longBars(code);all.set(code,{code,name:names.get(code)||code,kind:kinds.get(code),bars:d.bars.slice(-period),cut:d.cut,savedDate:d.savedDate,costs:{fee,slip,tax:taxIn??taxFor(kinds.get(code))}});}
      const groups=each?codes.map(c=>[c]):[codes], rows=[];
      for(const [k,group] of groups.entries()){
        const series=alignSeries(group.map(c=>all.get(c))), peers=[...all.values()].filter(x=>!group.includes(x.code));
        const result=await runLab(series,settings,{peers,tick:()=>new Promise(r=>setImmediate(r)),progress:p=>{job.progress={...p,...(each?{batch:k+1,of:groups.length,code:group[0]}:{})};}});
        const rid=each?`${id}-${String(k+1).padStart(2,'0')}`:id;
        const saved={id:rid,...(each?{batchId:id}:{}),createdAt:new Date().toISOString(),mock,period:job.period,source:'나무 기간별 시세(일봉, 정규장, 수정주가 아님). 하루 ±30%를 넘는 변동 이전은 제외',cuts:series.map(x=>({code:x.code,cut:x.cut,savedDate:x.savedDate,bars:x.bars.length})),...result};
        await mkdir(labDir,{recursive:true});await writeFileAsync(join(labDir,`${rid}.json`),JSON.stringify(saved),'utf8');
        rows.push(saved);
      }
      const files=(await readdir(labDir)).filter(f=>f.endsWith('.json')).sort();
      for(const f of files.slice(0,-30))await unlink(join(labDir,f)).catch(()=>{});
      // A batch answers with a summary per code; each full result is opened from the list.
      const result=each?{batch:true,id,rows:rows.map(x=>({id:x.id,codes:x.codes,names:x.names,funnel:x.funnel.map(f=>({stage:f.stage,count:f.count,reasons:f.reasons})),passed:x.passed.length,buyHold:x.buyHold,best:x.passed[0]?.oos||null}))}:rows[0];
      Object.assign(job,{status:'done',result,progress:{stage:'완료'}});
    }catch(err){Object.assign(job,{status:'error',error:/^(나무|종목마스터|API 키|일봉이 부족)/.test(err.message)?err.message:'실행하지 못했습니다.'});}
  })();
  return job;
}
async function labList(){
  try{const files=(await readdir(labDir)).filter(f=>f.endsWith('.json')).sort().reverse();
    return await Promise.all(files.map(async f=>{const d=JSON.parse(await readFile(join(labDir,f),'utf8'));return {id:d.id,batchId:d.batchId,createdAt:d.createdAt,names:d.names,codes:d.codes,passed:d.passed.length,seed:d.settings.seed};}));}
  catch{return [];}
}
// --- 리서치 (리서치 포트폴리오·수출 모멘텀). Prices: 키움 수정주가 일봉 when a Kiwoom key is set, else 나무 longBars,
// else (no keys) the files update-research-prices.mjs copied into data/research/bars. One file per code, refreshed once
// a day. Simulation and display only; nothing here can place an order.
const researchDir=join(root,mock?'data/mock/research':'data/research');
const researchBarsDir=join(researchDir,'bars');
// A saved file is cleaned every time it is served, not only when fetched: a file written before the close (or by an
// older version) may hold today's not-yet-closed bar, and KOSPI files from 키움 may hold index points × 100.
const cleanResearch=(name,d)=>d&&{...d,bars:(name==='KOSPI'?indexLevel:x=>x)(closedBars(d.bars,kstDate(),kstTime()))};
async function savedResearch(name){try{return cleanResearch(name,JSON.parse(await readFile(join(researchBarsDir,`${name}.json`),'utf8')));}catch{return null;}}
async function keepResearch(name,data){const out={...cleanResearch(name,data),savedTime:kstTime()};await mkdir(researchBarsDir,{recursive:true});await writeFileAsync(join(researchBarsDir,`${name}.json`),JSON.stringify(out),'utf8');return out;}
// The first price source that answers wins; one that fails or returns nothing hands over to the next
// (키움 → 나무 → the saved file). The last error is thrown only when every source failed and nothing is saved.
async function firstSource(steps,saved){
  let last=null;
  for(const step of steps){try{const d=await step();if(d)return d;}catch(err){last=err;}}
  if(saved)return saved;
  throw last||new Error('가격이 없습니다. 키를 설정하거나 update-research-prices.mjs로 가격 파일을 받으세요.');
}
async function researchBars(code){
  if(!/^[0-9A-Z]{6}$/.test(code))throw new Error('종목 코드 형식이 틀렸습니다.');
  const saved=await savedResearch(code), today=kstDate();
  if(savedIsFresh(saved,today,kstTime())||mock&&saved)return saved;
  if(mock)return keepResearch(code,{code,bars:mockResearchBars(code),source:'[모의] 가짜 일봉',adjusted:true,savedDate:today});
  return firstSource([
    async()=>{if(!kiwoomReady)return null;const bars=closedBars(await kiwoomQuote.chart('ka10081',{stk_cd:code,base_dt:today,upd_stkpc_tp:'1'},{since:'20160101',maxPages:10}),today,kstTime());
      return bars.length?keepResearch(code,{code,bars:bars.map(b=>({date:b.date,close:b.close})),source:'키움 ka10081 주식일봉(수정주가)',adjusted:true,savedDate:today}):null;},
    async()=>{if(!configured())return null;const d=await longBars(code);
      return keepResearch(code,{code,bars:closedBars(d.bars,today,kstTime()).map(b=>({date:b.date,close:b.close})),source:d.source,adjusted:false,cut:d.cut,savedDate:today});},
  ],saved);
}
async function researchKospi(){
  const saved=await savedResearch('KOSPI'), today=kstDate();
  if(savedIsFresh(saved,today,kstTime())||mock&&saved)return saved;
  if(mock)return keepResearch('KOSPI',{code:'KOSPI',bars:mockResearchBars('KOSPI'),source:'[모의] 가짜 지수',savedDate:today});
  return firstSource([
    async()=>{if(!kiwoomReady)return null;const bars=indexLevel(closedBars(await kiwoomQuote.chart('ka20006',{inds_cd:'001',base_dt:today},{since:'20160101',maxPages:10}),today,kstTime()));
      return bars.length?keepResearch('KOSPI',{code:'KOSPI',bars:bars.map(b=>({date:b.date,close:b.close})),source:'키움 ka20006 업종일봉(코스피)',savedDate:today}):null;},
    async()=>{if(!configured())return null;const q=await indexCache.KOSPI();const merged=[...new Map([...(saved?.bars||[]),...closedBars(q.bars,today,kstTime())].map(b=>[b.date,{date:b.date,close:b.close}])).values()].sort((a,b)=>a.date.localeCompare(b.date));
      return keepResearch('KOSPI',{code:'KOSPI',bars:merged,source:'나무 지수 기간별 시세(코스피, 최근 30거래일씩 누적)',savedDate:today});},
  ],saved);
}
const researchMaster=()=>readFile(join(root,'master.json'),'utf8').then(JSON.parse);
const researchMeta=()=>readFile(join(root,'master-meta.json'),'utf8').then(JSON.parse).catch(()=>({}));
async function researchPortfolio(id){
  const list=await loadPortfolios(root), cfg=id?list.find(p=>p.id===id):list[0];
  if(!cfg)throw new Error('리서치 포트폴리오를 찾지 못했습니다.');
  const errors=checkPortfolio(cfg);if(errors.length)throw new Error(errors.join(' '));
  const master=await researchMaster(), meta=await researchMeta(), items=new Map(master.map(x=>[x.code,x]));
  const kospi=await researchKospi(), closes={}, failed=[], sources=new Set();
  for(const s of cfg.sectors)for(const st of s.stocks){try{const d=await researchBars(st.code);closes[st.code]=closeMap(d.bars);sources.add(d.source);}catch{failed.push(st.code);}}
  const mDate=masterCloseDate(meta), caps=Object.fromEntries(Object.entries(closes).map(([c,m])=>[c,capOn(items.get(c),m,cfg.baseDate,mDate)]));
  const weights=stockWeights(cfg,caps), perf=performance(cfg,weights,closes,closeMap(kospi.bars));
  return {id:cfg.id,title:cfg.title,source:cfg.source,note:cfg.note,baseDate:cfg.baseDate,portfolios:list.map(p=>({id:p.id,title:p.title,date:p.source?.date})),
    weights:weights.map(w=>({...w,market:items.get(w.code)?.market||null})),perf,failed,priceSources:[...sources],kospiSource:kospi.source,mock,receivedAt:new Date().toISOString()};
}
// 수출 모멘텀: about 120 stocks of daily bars, so it runs as a job (one at a time) and the screen polls.
let exportJob=null;
function exportMomentum(fresh){
  const today=kstDate();
  if(exportJob&&(exportJob.status==='running'||exportJob.day===today&&!fresh&&exportJob.status==='done'))return exportJob;
  const job={status:'running',day:today,progress:{done:0,total:0}};exportJob=job;
  (async()=>{
    try{
      const [groups,exports,mapping,master,meta]=await Promise.all([loadGroups(root),loadExports(root),loadMapping(root),researchMaster(),researchMeta()]);
      if(!exports)throw new Error('수출 통계 파일(research/exports-monthly.json)이 없습니다. update-export-data.mjs를 실행하세요.');
      if(!mapping)throw new Error('종목 매핑 파일(research/export-mapping.json)이 없습니다.');
      const codes=Object.keys(linksOf(mapping,master)), bars={};job.progress.total=codes.length;
      const sources=new Set();
      for(const code of codes){try{const d=await researchBars(code);bars[code]=d.bars;sources.add(d.source);}catch{} job.progress.done++;}
      let benchmark;
      const k=await researchKospi().catch(()=>null);
      const first=Object.values(bars).flatMap(b=>b.slice(0,1).map(x=>x.date)).sort()[0]||'99999999';
      if(k&&k.bars[0]?.date<=first)benchmark={name:'코스피',bars:k.bars,source:k.source};
      else{const proxy=await researchBars('069500');benchmark={name:'코스피 200 ETF(KODEX 200) 가격',bars:proxy.bars,note:'긴 코스피 일봉이 없어 KODEX 200 가격으로 대신했습니다(배당 제외). 키움 키가 있는 서버에서는 코스피 지수 일봉을 씁니다.'};}
      Object.assign(job,{status:'done',result:{...exportMomentumView({groups,exports,mapping,master,meta,bars,benchmark}),priceSources:[...sources],mock,receivedAt:new Date().toISOString()}});
    }catch(err){Object.assign(job,{status:'error',error:/^(수출|종목|가격|코스피|나무|키움|백테스트)/.test(err.message)?err.message:'계산하지 못했습니다.'});}
  })();
  return job;
}
// --- 매매일지 (4번): D1 when the store has the journal table, otherwise data/journal.json on this server.
const journal=createJournalStore({store,file:join(root,mock?'data/mock/journal.json':'data/journal.json')});
const macro={wti:cacheFor(60000,wti),gold:cacheFor(60000,gold),rates:cacheFor(3600000,rates)};
// 수급·순위 (키움): investor totals per market and the foreign/institution net-buy top, US trade-value top. Cached a minute.
const flows=cacheFor(60000,async()=>{
  const kospi=await kiwoomTr('ka10051',{mrkt_tp:'0',amt_qty_tp:'0',stex_tp:'1'});
  const kosdaq=await kiwoomTr('ka10051',{mrkt_tp:'1',amt_qty_tp:'0',stex_tp:'1'});
  const top=await kiwoomTr('ka90009',{mrkt_tp:'000',amt_qty_tp:'1',qry_dt_tp:'0',stex_tp:'1'});
  return {markets:[investorTotals(kospi.inds_netprps,'KOSPI'),investorTotals(kosdaq.inds_netprps,'KOSDAQ')].filter(Boolean),top:netBuyTop(top.frgnr_orgn_trde_upper),receivedAt:new Date().toISOString(),source:'키움 ka10051·ka90009',mock:mockKiwoomOn};
});
const usTop=cacheFor(60000,async()=>{
  const body=stex=>({stex_tp:stex,inds_cd:'000',stk_tp:'1',trde_qty_tp:'0',stk_cnd:'0',pric_cnd:'0',trde_prica_cnd:'0'});
  const nyse=await kiwoomTr('usa20540',body('1')), nasdaq=await kiwoomTr('usa20540',body('2'));
  return {NYSE:usTradeValueTop(nyse.result_list),NASDAQ:usTradeValueTop(nasdaq.result_list),receivedAt:new Date().toISOString(),source:'키움 usa20540',mock:mockKiwoomOn};
});
async function market(code) {
  const kind=(await instruments).get(code),isFund=kind==='ETF'||kind==='ETN';
  const quote = isFund ? await query('/krstock/quote/v1/etfCurrent',{iem_cd:code}) : await query('/krstock/quote/v1/currentPrice', {market_cd:'KRX', iem_cd:code});
  const daily = await query('/krstock/quote/v1/currentDaily', {market_cd:'KRX', iem_cd:code, array_cnt:'100', view_main_yn:'Y'});
  if (!Array.isArray(daily)) throw new Error('일봉 데이터를 확인할 수 없습니다.');
  const bars = daily.map(x => ({date:date(x.bsop_date), open:number(x.stck_oprc), high:number(x.stck_hgpr), low:number(x.stck_lwpr), close:number(x.stck_clpr), volume:number(x.acml_vol)})).filter(x => /^\d{8}$/.test(x.date) && [x.open,x.high,x.low,x.close].every(n => n !== null && n > 0)).sort((a,b)=>a.date.localeCompare(b.date));
  const price = number(quote.stck_prpr), previousClose = number(isFund?quote.prdy_clpr:quote.stck_prdy_clpr);
  const change = price !== null && previousClose !== null && previousClose > 0 ? (price - previousClose) / previousClose * 100 : null;
  if (price === null || price <= 0 || change === null || !bars.length) { const sample=daily.find(x=>x.bsop_date) || {}; const checks=['stck_oprc','stck_hgpr','stck_lwpr','stck_clpr'].map(k=>`${k}:${number(sample[k])!==null && number(sample[k])>0}`); throw new Error(`유효한 현재가 또는 일봉이 없습니다. (현재가:${price !== null && price > 0}, 등락률:${change !== null}, 일봉:${bars.length}/${daily.length}, 날짜형식:${String(sample.bsop_date||'').replace(/[0-9]/g,'9').slice(0,30)}, 수치:${checks.join('|')})`); }
  return {code, name:String(quote.iem_nm || ''), price, change, volume:number(quote.acml_vol), tradeValue:number(quote.acml_tr_pbmn)===null?null:number(quote.acml_tr_pbmn)*1e6, bars, tradeDate:bars.at(-1).date, receivedAt:new Date().toISOString()};
}
// One all-stock collection step: quote + 100 daily bars → metrics, saved to today's snapshot.
async function snap(code) {
  const m=await collecting.run(true,()=>market(code));
  const entry={...stockMetrics(m.bars,m,kstDate()),tradeValue:m.tradeValue,receivedAt:m.receivedAt};
  await snapshots.put(code,entry);
  const row=quoteBatch&&quoteRow(code,entry); if(row)quoteBatch.add(row);
  return entry;
}
const js='text/javascript; charset=utf-8';
const types = {'/':'text/html; charset=utf-8','/app.js':js,'/portfolio-view.mjs':js,'/growup.mjs':js,'/trend.mjs':js,'/format.mjs':js,'/treemap.mjs':js,'/market-view.mjs':js,'/market-stats.mjs':js,'/macro.mjs':js,'/refresh.mjs':js,'/news-view.mjs':js,'/replay.mjs':js,'/journal.mjs':js,'/practice-view.mjs':js,'/lab-view.mjs':js,'/research-view.mjs':js,'/screener.mjs':js,'/screener-view.mjs':js,'/master.json':'application/json; charset=utf-8','/master-meta.json':'application/json; charset=utf-8'};
const server = http.createServer((req,res) => req.headers['x-ms-auto']==='1' ? collecting.run('auto',()=>handle(req,res)) : handle(req,res));
async function handle(req,res) {
  res.setHeader('Cache-Control','no-store'); res.setHeader('X-Content-Type-Options','nosniff');
  const host = req.headers.host || '';
  if (!accessAllowed(req.headers, access) || req.headers['sec-fetch-site'] === 'cross-site') { res.writeHead(403); res.end(); return; }
  const url = new URL(req.url, `http://127.0.0.1:${port}`);
  if (SIDE_EFFECT_GETS.has(url.pathname) && !sideEffectGetAllowed(req.headers, ownOrigin(host, access.tsHost))) { res.writeHead(403); res.end(); return; }
  if (url.pathname === '/api/setup' && req.method === 'POST') {
    if (req.headers.origin !== ownOrigin(host, access.tsHost) || req.headers['content-type'] !== 'application/json') { res.writeHead(403); res.end(); return; }
    let body = ''; for await (const part of req) { body += part; if (body.length > 4096) { res.writeHead(413); res.end(); return; } }
    try {
      const data=JSON.parse(body);
      if (typeof data.key !== 'string' || typeof data.secret !== 'string' || !data.key.trim() || !data.secret.trim()) throw new Error('invalid');
      appKey=data.key.trim(); appSecret=data.secret.trim(); token=null; expiresAt=0; portfolio.clear();
      res.writeHead(204); res.end();
    } catch { res.writeHead(400); res.end(); }
    return;
  }
  if (url.pathname === '/api/lab/run' && req.method === 'POST') {
    const send=(code,body)=>{res.writeHead(code,{'Content-Type':'application/json; charset=utf-8'});res.end(JSON.stringify(body));};
    if (req.headers.origin !== ownOrigin(host, access.tsHost) || req.headers['content-type'] !== 'application/json') { res.writeHead(403); res.end(); return; }
    if (labJob?.status === 'running') { send(409,{error:'이미 실행 중입니다. 끝난 뒤 다시 실행하세요.'}); return; }
    let body=''; for await (const part of req) { body += part; if (body.length > 8192) { res.writeHead(413); res.end(); return; } }
    try { const job=await startLab(JSON.parse(body)); send(202,{id:job.id}); }
    catch (err) { send(400,{error:err instanceof SyntaxError?'잘못된 요청입니다.':err.message}); }
    return;
  }
  if (url.pathname === '/api/journal' && (req.method === 'POST' || req.method === 'DELETE')) {
    const send=(code,body)=>{res.writeHead(code,{'Content-Type':'application/json; charset=utf-8'});res.end(JSON.stringify(body));};
    if (req.headers.origin !== ownOrigin(host, access.tsHost)) { res.writeHead(403); res.end(); return; }
    try {
      if (req.method === 'DELETE') { const id=url.searchParams.get('id')||''; if(!/^[a-z0-9-]{8,40}$/.test(id)){send(400,{error:'잘못된 항목입니다.'});return;} send(200,{where:await journal.remove(id)}); return; }
      if (req.headers['content-type'] !== 'application/json') { res.writeHead(415); res.end(); return; }
      let body=''; for await (const part of req) { body += part; if (body.length > 20000) { res.writeHead(413); res.end(); return; } }
      let row; try { row=normalizeEntry(JSON.parse(body)); } catch (err) { send(400,{error:err instanceof SyntaxError?'잘못된 요청입니다.':err.message}); return; }
      send(200,{row,where:await journal.save(row)});
    } catch { send(502,{error:'일지를 저장하지 못했습니다.'}); }
    return;
  }
  if (req.method !== 'GET') { res.writeHead(405); res.end(); return; }
  if (url.pathname === '/api/status') { res.writeHead(200,{'Content-Type':'application/json'}); res.end(JSON.stringify({configured:configured(), mock, kiwoom:kiwoomReady})); return; }
  if (url.pathname === '/api/portfolio') {
    if(!configured()){res.writeHead(503,{'Content-Type':'application/json; charset=utf-8'});res.end(JSON.stringify({error:'나무 PLUG 키 설정이 필요합니다. 대시보드 탭에서 연결하거나 .env로 서버를 시작하세요.'}));return;}
    try{const data=await portfolio(url.searchParams.has('fresh'));res.writeHead(200,{'Content-Type':'application/json; charset=utf-8'});res.end(JSON.stringify({...data,mock}));}
    catch(err){res.writeHead(502,{'Content-Type':'application/json; charset=utf-8'});res.end(JSON.stringify({error:/조회|계좌|API 키|인증/.test(err.message)?err.message:'잔고를 조회할 수 없습니다.'}));}return;
  }
  if (url.pathname === '/api/disclosures') {
    const code=url.searchParams.get('code')||'';
    if(!/^[0-9A-Z]{6}$/.test(code) || !(await instruments).has(code)){res.writeHead(400,{'Content-Type':'application/json; charset=utf-8'});res.end(JSON.stringify({error:'종목마스터의 유효한 코드를 입력하세요.'}));return;}
    if(!process.env.OPENDART_API_KEY){res.writeHead(503,{'Content-Type':'application/json; charset=utf-8'});res.end(JSON.stringify({error:'OpenDART 키 설정이 필요합니다.'}));return;}
    try{const data=await companyFilings(code,process.env.OPENDART_API_KEY);res.writeHead(200,{'Content-Type':'application/json; charset=utf-8'});res.end(JSON.stringify(data));}
    catch{res.writeHead(502,{'Content-Type':'application/json; charset=utf-8'});res.end(JSON.stringify({error:'OpenDART 공시 조회에 실패했습니다. 키와 OpenDART 상태를 확인하세요.'}));}return;
  }
  if (url.pathname === '/api/kosdaq') {
    if(!kiwoomReady){res.writeHead(503,{'Content-Type':'application/json; charset=utf-8'});res.end(JSON.stringify({error:'키움 API 키 설정이 필요합니다.'}));return;}
    try { const data=mockKiwoomOn?mockKiwoom('ka20001'):await kosdaqCache();res.writeHead(200,{'Content-Type':'application/json; charset=utf-8'});res.end(JSON.stringify(data)); }
    catch(err) {res.writeHead(502,{'Content-Type':'application/json; charset=utf-8'});res.end(JSON.stringify({error:err.message}));}return;
  }
  if (url.pathname === '/api/calls') { res.writeHead(200,{'Content-Type':'application/json'}); res.end(JSON.stringify({nh:pacedRequest.counts(Number(url.searchParams.get('window'))||60000)})); return; }
  if (url.pathname === '/api/macro') {
    const item=url.searchParams.get('item');if(!macro[item]){res.writeHead(400);res.end();return;}
    try { const data=await macro[item]();res.writeHead(200,{'Content-Type':'application/json; charset=utf-8'});res.end(JSON.stringify({...data,mock})); }
    catch (err) {res.writeHead(502,{'Content-Type':'application/json; charset=utf-8'});res.end(JSON.stringify({error:/^(나무|유효한|미 재무부|API 키)/.test(err.message)?err.message:'시세를 조회할 수 없습니다.'}));}return;
  }
  if (url.pathname === '/api/flows' || url.pathname === '/api/us-top') {
    const send=(code,body)=>{res.writeHead(code,{'Content-Type':'application/json; charset=utf-8'});res.end(JSON.stringify(body));};
    if(!kiwoomReady){send(503,{error:'키움 API 키가 없습니다.',needKey:true});return;}
    try{send(200,await (url.pathname==='/api/flows'?flows():usTop()));}
    catch(err){send(502,{error:/^키움/.test(err.message)?err.message:'키움 조회에 실패했습니다.'});}
    return;
  }
  if (['/api/news','/api/calendar','/api/briefing','/api/dart/major','/api/dart/ir'].includes(url.pathname)) {
    const send=(code,body)=>{res.writeHead(code,{'Content-Type':'application/json; charset=utf-8'});res.end(JSON.stringify(body));};
    try{
      if(url.pathname==='/api/news'){const d=await news();const name=(url.searchParams.get('name')||'').slice(0,40);send(200,name?{name,items:newsFor(d.all||[...d.KR,...d.US],name).slice(0,10),receivedAt:d.receivedAt,mock:d.mock}:{KR:d.KR,US:d.US,sources:d.sources,receivedAt:d.receivedAt,mock:d.mock});}
      else if(url.pathname==='/api/calendar')send(200,await calendar());
      else if(url.pathname==='/api/briefing')send(200,await briefing());
      else if(url.pathname==='/api/dart/major')send(200,await majorDisclosures());
      else send(200,await irThisMonth());
    }catch(err){send(502,{error:/^(OpenDART|HTTP)/.test(err.message)?err.message:'불러오지 못했습니다.'});}
    return;
  }
  if (url.pathname === '/api/journal') {
    const send=(code,body)=>{res.writeHead(code,{'Content-Type':'application/json; charset=utf-8'});res.end(JSON.stringify(body));};
    try{const {where,rows,note}=await journal.list();const q=Object.fromEntries(['q','from','to','side'].map(k=>[k,(url.searchParams.get(k)||'').slice(0,100)]));const list=filterEntries(rows,q);send(200,{where,note,rows:list,summary:summarize(list),total:rows.length,mock});}
    catch{send(502,{error:'일지를 불러오지 못했습니다.'});}
    return;
  }
  if (url.pathname === '/api/lab/job' || url.pathname === '/api/lab/results' || url.pathname === '/api/lab/result') {
    const send=(code,body)=>{res.writeHead(code,{'Content-Type':'application/json; charset=utf-8'});res.end(JSON.stringify(body));};
    if (url.pathname === '/api/lab/job') { send(200,labJob?{id:labJob.id,status:labJob.status,progress:labJob.progress,error:labJob.error,codes:labJob.codes,result:labJob.status==='done'?labJob.result:undefined}:{status:'idle'}); return; }
    if (url.pathname === '/api/lab/results') { send(200,{rows:await labList(),mock}); return; }
    const id=url.searchParams.get('id')||'';
    if (!/^\d{8}-[0-9a-z]{4,12}(-\d{2})?$/.test(id)) { send(400,{error:'잘못된 결과 번호입니다.'}); return; }
    try { send(200,JSON.parse(await readFile(join(labDir,`${id}.json`),'utf8'))); } catch { send(404,{error:'결과를 찾지 못했습니다.'}); }
    return;
  }
  if (url.pathname.startsWith('/api/research/')) {
    const send=(code,body)=>{res.writeHead(code,{'Content-Type':'application/json; charset=utf-8'});res.end(JSON.stringify(body));};
    const known=/^(리서치|가격|코스피|종목|나무|키움|업종|baseDate)/;
    try{
      if(url.pathname==='/api/research/portfolio'){send(200,await researchPortfolio(url.searchParams.get('id')||''));return;}
      if(url.pathname==='/api/research/export-momentum'){const j=exportMomentum(url.searchParams.has('fresh'));send(200,{status:j.status,progress:j.progress,error:j.error,result:j.status==='done'?j.result:undefined});return;}
      if(url.pathname==='/api/research/export-mapping'){const [m,g]=await Promise.all([loadMapping(root),loadGroups(root)]);send(200,{mapping:m,groups:g});return;}
      // Read endpoints other Market Studio copies use to fill their price files (update-research-prices.mjs).
      if(url.pathname==='/api/research/bars'){const d=await researchBars(url.searchParams.get('code')||'');send(200,{...d,mock});return;}
      if(url.pathname==='/api/research/kospi'){send(200,{...await researchKospi(),mock});return;}
      send(404,{error:'없는 경로입니다.'});
    }catch(err){if(process.env.DEBUG_RESEARCH)console.error(err);send(502,{error:known.test(err.message)?err.message:'불러오지 못했습니다.'});}
    return;
  }
  if (url.pathname === '/api/replay-bars') {
    const code=url.searchParams.get('code')||'';
    if(!/^[0-9A-Z]{6}$/.test(code)){res.writeHead(400);res.end();return;}
    try{const d=await longBars(code);res.writeHead(200,{'Content-Type':'application/json; charset=utf-8'});res.end(JSON.stringify({...d,mock}));}
    catch(err){res.writeHead(502,{'Content-Type':'application/json; charset=utf-8'});res.end(JSON.stringify({error:/^(나무|종목마스터|API 키)/.test(err.message)?err.message:'일봉을 불러오지 못했습니다.'}));}
    return;
  }
  if (url.pathname === '/api/fx') {
    try { const data=await fxCache();res.writeHead(200,{'Content-Type':'application/json; charset=utf-8'});res.end(JSON.stringify(data)); }
    catch {res.writeHead(502,{'Content-Type':'application/json; charset=utf-8'});res.end(JSON.stringify({error:'환율을 조회할 수 없습니다.'}));}return;
  }
  if (url.pathname === '/api/index') {
    const symbol=url.searchParams.get('symbol')||'.DJI';if(!['.DJI','SPX','KOSPI','COMP'].includes(symbol)){res.writeHead(400);res.end();return;}
    try { const data=await indexCache[symbol]();res.writeHead(200,{'Content-Type':'application/json; charset=utf-8'});res.end(JSON.stringify(data)); }
    catch (err) {res.writeHead(502,{'Content-Type':'application/json; charset=utf-8'});res.end(JSON.stringify({error:err.message.startsWith('나무 시세 조회 실패') ? err.message : '지수를 조회할 수 없습니다.'}));}return;
  }
  if (url.pathname === '/api/history') {
    // Daily totals from the store, fetched here so the token never reaches the browser.
    const send=(code,body)=>{res.writeHead(code,{'Content-Type':'application/json; charset=utf-8'});res.end(JSON.stringify(body));};
    if(!store){send(200,{configured:false,rows:[]});return;}
    const days=Math.min(365,Math.max(7,Number(url.searchParams.get('days'))||90));
    try{const data=await store.read(`/v1/portfolio/history?days=${days}`);send(200,{configured:true,rows:data.rows,lastWrite:store.status.lastWrite});}
    catch(err){send(502,{configured:true,error:err.name==='TimeoutError'?'저장소가 응답하지 않습니다.':`저장소를 읽지 못했습니다 (${err.message}).`,lastWrite:store.status.lastWrite});}
    return;
  }
  if (url.pathname === '/api/snapshot') { res.writeHead(200,{'Content-Type':'application/json; charset=utf-8'}); res.end(JSON.stringify(await snapshots.get())); return; }
  if (url.pathname === '/api/fundamentals') {
    // fundamentals.json is made by update-fundamentals.mjs with the user's OpenDART key.
    let data={year:null,fundamentals:{}};
    if(mock)data=mockFundamentals(JSON.parse(await readFile(join(root,'master.json'),'utf8')));else{try{data=JSON.parse(await readFile(join(root,'fundamentals.json'),'utf8'))}catch{}}
    res.writeHead(200,{'Content-Type':'application/json; charset=utf-8'}); res.end(JSON.stringify(data)); return;
  }
  if (url.pathname === '/api/sectors') {
    // sectors.json is made by update-sectors.mjs with the user's key; MOCK serves fake sector names instead.
    let data={generatedAt:null,sectors:{}};
    if(mock)data=mockSectors([...(await instruments).keys()]);else{try{data=JSON.parse(await readFile(join(root,'sectors.json'),'utf8'))}catch{}}
    res.writeHead(200,{'Content-Type':'application/json; charset=utf-8'}); res.end(JSON.stringify(data)); return;
  }
  if (url.pathname === '/api/stock' || url.pathname === '/api/quote' || url.pathname === '/api/snap') {
    if (!/^[0-9A-Z]{6}$/.test(url.searchParams.get('code') || '')) { res.writeHead(400); res.end(); return; }
    try { const code=url.searchParams.get('code'), data = await (url.pathname === '/api/quote' ? quoteOnly(code) : url.pathname === '/api/snap' ? snap(code) : market(code)); res.writeHead(200,{'Content-Type':'application/json; charset=utf-8'}); res.end(JSON.stringify(data)); }
    catch (err) { res.writeHead(502,{'Content-Type':'application/json; charset=utf-8'}); res.end(JSON.stringify({error:err.message.startsWith('나무') || err.message.startsWith('API ') || err.message.startsWith('시세 ') || err.message.startsWith('일봉 ') || err.message.startsWith('유효한 ') ? err.message : '시세 서버에 연결할 수 없습니다.'})); }
    return;
  }
  if (!types[url.pathname]) { res.writeHead(404); res.end(); return; }
  // MOCK screens pair stock names with fake prices, so the names are marked too.
  if (mock && url.pathname === '/master.json') { const list=JSON.parse(await readFile(join(root,'master.json'),'utf8')).map(x=>({...x,name:'[모의] '+x.name})); res.writeHead(200,{'Content-Type':types[url.pathname]}); res.end(JSON.stringify(list)); return; }
  try { const file = await readFile(join(root,url.pathname === '/' ? 'index.html' : url.pathname.slice(1))); res.writeHead(200,{'Content-Type':types[url.pathname]}); res.end(file); }
  catch { res.writeHead(500); res.end(); }
}
server.on('error',()=>{ try { writeFileSync(join(root,'.startup-status.json'),JSON.stringify({stage:'server_listen_failed',updatedAt:new Date().toISOString()})); } catch {} });
server.listen(port,'127.0.0.1',()=>{ try { writeFileSync(join(root,'.startup-status.json'),JSON.stringify({stage:'server_listening',updatedAt:new Date().toISOString()})); } catch {} console.log(`Market Studio${mock?' (MOCK: 모의 데이터)':''}: http://127.0.0.1:${port}/`); if(store&&process.env.DAILY_RECORD!=='0')dailyRecord.start(); });
