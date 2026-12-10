import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createKiwoomClient } from './kiwoom.mjs';
const now=()=>Date.parse('2026-11-28T00:00:00Z');
function response(data,ok=true){return {ok,json:async()=>data}}
test('requests only token and KOSDAQ quote, caches token, and has no time when the response has none',async()=>{
 const calls=[];
 const fetchImpl=async(url,opts)=>{calls.push({url,opts});return url.endsWith('/oauth2/token')?response({return_code:0,token:'dummy',expires_dt:'20261129120000'}):response({return_code:0,cur_prc:'-1234.56',flu_rt:'-1.23'});};
 const quote=createKiwoomClient({key:'dummy',secret:'dummy',fetchImpl,now});
 const [a,b]=await Promise.all([quote(),quote()]);
 assert.equal(calls.filter(c=>c.url.endsWith('/oauth2/token')).length,1);
 assert.deepEqual(JSON.parse(calls[1].opts.body),{mrkt_tp:'1',inds_cd:'101'});
 assert.equal(a.price,1234.56);assert.equal(a.change,-1.23);assert.equal(a.dataTime,null);assert.equal(b.closed,false);
});
test('missing credentials and upstream failures do not leak details',async()=>{
 await assert.rejects(createKiwoomClient({})(),/설정이 필요/);
 const quote=createKiwoomClient({key:'dummy',secret:'dummy',now,fetchImpl:async()=>response({return_code:3,return_msg:'secret-value'})});
 await assert.rejects(quote(),e=>!e.message.includes('secret-value'));
});
test('rejects empty quote values',async()=>{
 const quote=createKiwoomClient({key:'dummy',secret:'dummy',now,fetchImpl:async url=>url.endsWith('/oauth2/token')?response({return_code:0,token:'dummy',expires_dt:'20261129120000'}):response({return_code:0,cur_prc:'',flu_rt:'0'})});
 await assert.rejects(quote(),/응답을 확인/);
});
test('the KOSDAQ time skips the close/after-hours markers (live shape 2026-12-06)',async()=>{
 const fetchImpl=async url=>url.endsWith('/oauth2/token')?response({return_code:0,token:'dummy',expires_dt:'20261129120000'}):response({return_code:0,cur_prc:'-711.39',flu_rt:'-5.92',inds_cur_prc_tm:[{tm_n:'999999'},{tm_n:'888888'},{tm_n:'153250'},{tm_n:'153240'}]});
 const q=await createKiwoomClient({key:'dummy',secret:'dummy',fetchImpl,now,pace:fn=>fn()})();
 assert.equal(q.price,711.39);assert.equal(q.change,-5.92);assert.equal(q.dataTime,'15:32');assert.equal(q.closed,true);
});
test('a refused token is reissued once and the call retried; the token never appears in errors',async()=>{
 let tokens=0,calls=0;
 const fetchImpl=async(url,opts)=>{
  if(url.endsWith('/oauth2/token')){tokens++;return response({return_code:0,token:'tok'+tokens,expires_dt:'20261129120000'});}
  calls++;
  if(opts.headers.authorization==='Bearer tok1')return {ok:false,status:401,json:async()=>({return_code:3,return_msg:'[8005:Token이 유효하지 않습니다]'})};
  return response({return_code:0,cur_prc:'1',flu_rt:'0'});
 };
 const q=createKiwoomClient({key:'dummy',secret:'dummy',fetchImpl,now,pace:fn=>fn()});
 assert.equal((await q()).price,1);
 assert.deepEqual([tokens,calls],[2,2]);
 const always=createKiwoomClient({key:'dummy',secret:'dummy',now,pace:fn=>fn(),fetchImpl:async url=>url.endsWith('/oauth2/token')?response({return_code:0,token:'secret-token',expires_dt:'20261129120000'}):{ok:false,status:401,json:async()=>({return_code:3,return_msg:'token expired'})}});
 await assert.rejects(always(),e=>!e.message.includes('secret-token')&&/키움 인증/.test(e.message)); // gives up after one retry
});
test('daily chart reads follow cont-yn/next-key, stop at the start date and drop the price sign',async()=>{
 const pages=[{rows:[{dt:'20261209',cur_prc:'-1000'},{dt:'20261208',cur_prc:'+990'}],next:'K1'},{rows:[{dt:'20261205',cur_prc:'980'},{dt:'20261204',cur_prc:'970'}],next:'K2'},{rows:[{dt:'20261203',cur_prc:'960'}],next:null}];
 const sent=[];
 const fetchImpl=async(url,opts)=>{
  if(url.endsWith('/oauth2/token'))return response({return_code:0,token:'t',expires_dt:'20261129120000'});
  sent.push(opts.headers);const i=opts.headers['next-key']==='K1'?1:opts.headers['next-key']==='K2'?2:0;
  return {ok:true,json:async()=>({return_code:0,stk_dt_pole_chart_qry:pages[i].rows}),headers:{get:k=>k==='cont-yn'?(pages[i].next?'Y':'N'):k==='next-key'?pages[i].next:null}};
 };
 const q=createKiwoomClient({key:'dummy',secret:'dummy',fetchImpl,now,pace:fn=>fn()});
 const bars=await q.chart('ka10081',{stk_cd:'005930',base_dt:'20261209',upd_stkpc_tp:'1'},{since:'20261205'});
 assert.deepEqual(bars.map(b=>[b.date,b.close]),[['20261205',980],['20261208',990],['20261209',1000]]);
 assert.equal(sent.length,2); assert.equal(sent[1]['cont-yn'],'Y'); assert.equal(sent[1]['next-key'],'K1');
 await assert.rejects(q.tr('kt10000',{}),/허용되지 않은/);
});
test('a throttled call (1700, too many requests) waits and is asked again, at most three times',async()=>{
 let calls=0;const waits=[];
 const fetchImpl=async url=>{if(url.endsWith('/oauth2/token'))return response({return_code:0,token:'t',expires_dt:'20261129120000'});calls++;
  return calls<3?{ok:true,status:200,json:async()=>({return_code:5,return_msg:'[1700:허용된 요청 개수를 초과하였습니다]'})}:response({return_code:0,stk_dt_pole_chart_qry:[{dt:'20261209',cur_prc:'100'}]});};
 const q=createKiwoomClient({key:'dummy',secret:'dummy',fetchImpl,now,pace:fn=>fn(),wait:async ms=>{waits.push(ms)}});
 assert.equal((await q.chart('ka10081',{stk_cd:'005930'},{})).length,1);
 assert.deepEqual(waits,[1000,2000]);
 const always=createKiwoomClient({key:'dummy',secret:'dummy',now,pace:fn=>fn(),wait:async()=>{},fetchImpl:async url=>url.endsWith('/oauth2/token')?response({return_code:0,token:'t',expires_dt:'20261129120000'}):{ok:true,status:200,json:async()=>({return_code:5,return_msg:'1700'})}});
 await assert.rejects(always.tr('ka10081',{}),e=>!/1700/.test(e.message));
});
