import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createKiwoomClient } from './kiwoom.mjs';
const now=()=>Date.parse('2026-11-28T00:00:00Z');
function response(data,ok=true){return {ok,json:async()=>data}}
test('requests only token and KOSDAQ quote, caches token, and reports uncertain freshness',async()=>{
 const calls=[];
 const fetchImpl=async(url,opts)=>{calls.push({url,opts});return url.endsWith('/oauth2/token')?response({return_code:0,token:'dummy',expires_dt:'20261129120000'}):response({return_code:0,cur_prc:'-1234.56',flu_rt:'-1.23'});};
 const quote=createKiwoomClient({key:'dummy',secret:'dummy',fetchImpl,now});
 const [a,b]=await Promise.all([quote(),quote()]);
 assert.equal(calls.filter(c=>c.url.endsWith('/oauth2/token')).length,1);
 assert.deepEqual(JSON.parse(calls[1].opts.body),{mrkt_tp:'1',inds_cd:'101'});
 assert.equal(a.price,1234.56);assert.equal(a.change,-1.23);assert.equal(a.dataTime,null);assert.equal(b.freshness,'미검증');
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
