import http from 'node:http';
import { readFile } from 'node:fs/promises';
import { writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { getCompanyFilings } from './openproxy.mjs';
import { createKiwoomClient } from './kiwoom.mjs';
import { loadPortfolio, cacheFor } from './portfolio.mjs';
import { retryRateLimited, createPacer } from './ratelimit.mjs';
import { AsyncLocalStorage } from 'node:async_hooks';
import { mockCall, mockSectors, mockFundamentals, mockTreasuryCsv, mockKiwoom } from './mock.mjs';
import { futureCandidates, parseFuture, pickFront, parseGold, parseTreasuryCsv, investorTotals, netBuyTop, usTradeValueTop } from './macro.mjs';
import { stockMetrics } from './metrics.mjs';
import { createSnapshotStore, kstDate } from './snapshot.mjs';
import { accessAllowed, ownOrigin } from './access.mjs';
import { createStoreClient, createBatcher, quoteRow, portfolioPayload } from './store.mjs';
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
const portfolio = cacheFor(30000, async () => { const data=await loadPortfolio(call, holdingChange); store?.portfolio(portfolioPayload(data, kstDate())); return data; });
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
const types = {'/':'text/html; charset=utf-8','/app.js':js,'/portfolio-view.mjs':js,'/growup.mjs':js,'/trend.mjs':js,'/format.mjs':js,'/treemap.mjs':js,'/market-view.mjs':js,'/market-stats.mjs':js,'/macro.mjs':js,'/refresh.mjs':js,'/screener.mjs':js,'/screener-view.mjs':js,'/master.json':'application/json; charset=utf-8','/master-meta.json':'application/json; charset=utf-8'};
const server = http.createServer((req,res) => req.headers['x-ms-auto']==='1' ? collecting.run('auto',()=>handle(req,res)) : handle(req,res));
async function handle(req,res) {
  res.setHeader('Cache-Control','no-store'); res.setHeader('X-Content-Type-Options','nosniff');
  const host = req.headers.host || '';
  if (!accessAllowed(req.headers, access) || req.headers['sec-fetch-site'] === 'cross-site') { res.writeHead(403); res.end(); return; }
  const url = new URL(req.url, `http://127.0.0.1:${port}`);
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
    try{const data=await getCompanyFilings(code,process.env.OPENDART_API_KEY);res.writeHead(200,{'Content-Type':'application/json; charset=utf-8'});res.end(JSON.stringify(data));}
    catch{res.writeHead(502,{'Content-Type':'application/json; charset=utf-8'});res.end(JSON.stringify({error:'OpenProxy 공시 조회에 실패했습니다. 키와 서비스 상태를 확인하세요.'}));}return;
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
server.listen(port,'127.0.0.1',()=>{ try { writeFileSync(join(root,'.startup-status.json'),JSON.stringify({stage:'server_listening',updatedAt:new Date().toISOString()})); } catch {} console.log(`Market Studio${mock?' (MOCK: 모의 데이터)':''}: http://127.0.0.1:${port}/`); });
