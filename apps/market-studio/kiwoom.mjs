// Read-only Kiwoom REST client (시세·순위 조회만, 주문 TR 없음). Secrets and access tokens stay in memory.
// Kiwoom calls use their own pacer, so they never wait in or slow down the 나무 queue (all-stock collection).
import { createPacer } from './ratelimit.mjs';

// Only these query TRs may be called; an order or account TR id is refused before any request is made.
// ka10081 주식일봉차트(수정주가), ka20006 업종일봉(코스피 지수) are chart reads for the research views.
export const KIWOOM_READ_TRS = {ka20001: '/api/dostk/sect', ka10051: '/api/dostk/sect', ka90009: '/api/dostk/rkinfo', usa20540: '/api/us/rkinfo', ka10081: '/api/dostk/chart', ka20006: '/api/dostk/chart'};

export function createKiwoomClient({key, secret, fetchImpl=fetch, now=()=>Date.now(), pace=createPacer(250), wait=ms=>new Promise(r=>setTimeout(r,ms))}={}) {
  let token, expiresAt=0, pending;
  const base='https://api.kiwoom.com';
  async function request(path, options) {
    try {
      const response=await pace(()=>fetchImpl(base+path,{...options,signal:AbortSignal.timeout(15000)}));
      const data=await response.json().catch(()=>({}));
      if(!response.ok || Number(data.return_code)!==0) {
        // Only whether the token was refused is kept; Kiwoom's message is never passed on (it may echo request data).
        const rejected=response.status===401||/토큰|token|8005|8001/i.test(String(data.return_msg||''));
        // 1700 / 429: too many requests in a short time (Kiwoom throttles bursts); only the flag is kept, not the message
        const throttled=response.status===429||/1700|초과/.test(String(data.return_msg||''));
        throw Object.assign(new Error('키움 인증 또는 시세 조회에 실패했습니다. 설정과 서비스 상태를 확인하세요.'),{tokenRejected:rejected,throttled});
      }
      // continuation headers for paged chart reads (not enumerable, so the body is unchanged for every other caller)
      Object.defineProperty(data,'_next',{value:{cont:response.headers?.get?.('cont-yn')||null,key:response.headers?.get?.('next-key')||null}});
      return data;
    } catch (error) { if(error.tokenRejected!==undefined) throw error; throw new Error('키움 인증 또는 시세 조회에 실패했습니다. 설정과 서비스 상태를 확인하세요.'); }
  }
  async function accessToken() {
    if(!key || !secret) throw new Error('키움 API 키 설정이 필요합니다.');
    if(token && now()<expiresAt-60000) return token;
    if(pending) return pending;
    pending=(async()=>{
      const data=await request('/oauth2/token',{method:'POST',headers:{'content-type':'application/json;charset=UTF-8'},body:JSON.stringify({grant_type:'client_credentials',appkey:key,secretkey:secret})});
      const m=String(data.expires_dt||'').match(/^(\d{4})(\d{2})(\d{2})(\d{2})(\d{2})(\d{2})$/);
      if(!data.token || !m) throw new Error('키움 인증 응답을 확인할 수 없습니다.');
      const expiry=Date.parse(`${m[1]}-${m[2]}-${m[3]}T${m[4]}:${m[5]}:${m[6]}+09:00`);
      if(!Number.isFinite(expiry)||expiry<=now()+60000) throw new Error('키움 인증 응답을 확인할 수 없습니다.');
      token=data.token; expiresAt=expiry; return token;
    })();
    try{return await pending}finally{pending=null}
  }
  // One read-only TR call → the response body (return_code 0 checked). The token (24h) is reused until a minute
  // before expires_dt; if Kiwoom says it is no longer valid (reissued elsewhere), it is reissued once and the call retried.
  async function tr(apiId, body, retry=true, extra={}, throttledTries=0) {
    const path=KIWOOM_READ_TRS[apiId];
    if(!path) throw new Error('허용되지 않은 키움 TR입니다.');
    const bearer=await accessToken();
    try { return await request(path,{method:'POST',headers:{'content-type':'application/json;charset=UTF-8','api-id':apiId,authorization:`Bearer ${bearer}`,...extra},body:JSON.stringify(body)}); }
    catch (error) {
      if(retry&&error.tokenRejected){ if(token===bearer){token=null;expiresAt=0;} return tr(apiId,body,false,extra,throttledTries); }
      // throttled: wait 1s, then 2s, 4s, and ask again (three times at most)
      if(error.throttled&&throttledTries<3){ await wait(1000*2**throttledTries); return tr(apiId,body,retry,extra,throttledTries+1); }
      throw error;
    }
  }
  async function quote() {
    const data=await tr('ka20001',{mrkt_tp:'1',inds_cd:'101'});
    const parse=v=>{if(v===null||v===undefined||String(v).trim()==='')return null;const n=Number(String(v).replaceAll(',',''));return Number.isFinite(n)?n:null};
    const price=parse(data.cur_prc),change=parse(data.flu_rt);
    if(price===null||price===0||change===null) throw new Error('키움 지수 응답을 확인할 수 없습니다.');
    // inds_cur_prc_tm: 999999 (closing value) and 888888 (after-hours) markers first, then HHMMSS ticks newest first.
    const ticks=Array.isArray(data.inds_cur_prc_tm)?data.inds_cur_prc_tm.map(x=>String(x.tm_n||'')):[];
    const last=ticks.find(t=>/^\d{6}$/.test(t)&&Number(t)<240000);
    return {symbol:'101',price:Math.abs(price),change,receivedAt:new Date(now()).toISOString(),dataTime:last?`${last.slice(0,2)}:${last.slice(2,4)}`:null,closed:ticks.includes('999999'),source:'키움 ka20001 업종현재가'};
  }
  quote.tr=tr;
  quote.chart=(apiId,body,opts)=>chartPages(tr,apiId,body,opts);
  return quote;
}

// Paged daily chart read (ka10081 stock, ka20006 index): newest first, follows cont-yn/next-key until `since` or maxPages.
// Returns [{date, open, high, low, close, volume}] oldest first. Kiwoom may sign prices (+/-); the magnitude is the price.
const LISTS={ka10081:'stk_dt_pole_chart_qry',ka20006:'inds_dt_pole_qry'};
export async function chartPages(tr,apiId,body,{since='00000000',maxPages=8}={}){
  const rows=[];let key=null;
  for(let page=0;page<maxPages;page++){
    const data=await tr(apiId,body,true,key?{'cont-yn':'Y','next-key':key}:{});
    const list=Array.isArray(data[LISTS[apiId]])?data[LISTS[apiId]]:[];
    rows.push(...list);
    const oldest=list.map(x=>String(x.dt||'')).filter(Boolean).sort()[0];
    if(!list.length||(oldest&&oldest<=since)||data._next?.cont!=='Y'||!data._next?.key)break;
    key=data._next.key;
  }
  const n=v=>{const x=Math.abs(Number(String(v??'').replaceAll(',','')));return Number.isFinite(x)&&x>0?x:null};
  const bars=[...new Map(rows.map(x=>[String(x.dt),{date:String(x.dt),open:n(x.open_pric),high:n(x.high_pric),low:n(x.low_pric),close:n(x.cur_prc),volume:n(x.trde_qty)||0}])).values()]
    .filter(b=>/^\d{8}$/.test(b.date)&&b.close).sort((a,b)=>a.date.localeCompare(b.date));
  return bars.filter(b=>b.date>=since);
}
