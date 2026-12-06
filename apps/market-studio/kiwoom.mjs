// Read-only Kiwoom REST client (시세·순위 조회만, 주문 TR 없음). Secrets and access tokens stay in memory.
// Kiwoom calls use their own pacer, so they never wait in or slow down the 나무 queue (all-stock collection).
import { createPacer } from './ratelimit.mjs';

// Only these query TRs may be called; an order or account TR id is refused before any request is made.
export const KIWOOM_READ_TRS = {ka20001: '/api/dostk/sect', ka10051: '/api/dostk/sect', ka90009: '/api/dostk/rkinfo', usa20540: '/api/us/rkinfo'};

export function createKiwoomClient({key, secret, fetchImpl=fetch, now=()=>Date.now(), pace=createPacer(250)}={}) {
  let token, expiresAt=0, pending;
  const base='https://api.kiwoom.com';
  async function request(path, options) {
    try {
      const response=await pace(()=>fetchImpl(base+path,{...options,signal:AbortSignal.timeout(15000)}));
      const data=await response.json().catch(()=>({}));
      if(!response.ok || Number(data.return_code)!==0) {
        // Only whether the token was refused is kept; Kiwoom's message is never passed on (it may echo request data).
        const rejected=response.status===401||/토큰|token|8005|8001/i.test(String(data.return_msg||''));
        throw Object.assign(new Error('키움 인증 또는 시세 조회에 실패했습니다. 설정과 서비스 상태를 확인하세요.'),{tokenRejected:rejected});
      }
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
  async function tr(apiId, body, retry=true) {
    const path=KIWOOM_READ_TRS[apiId];
    if(!path) throw new Error('허용되지 않은 키움 TR입니다.');
    const bearer=await accessToken();
    try { return await request(path,{method:'POST',headers:{'content-type':'application/json;charset=UTF-8','api-id':apiId,authorization:`Bearer ${bearer}`},body:JSON.stringify(body)}); }
    catch (error) { if(retry&&error.tokenRejected){ if(token===bearer){token=null;expiresAt=0;} return tr(apiId,body,false); } throw error; }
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
  return quote;
}
