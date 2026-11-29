// OpenProxy is a separate third-party MCP service; only the read-only company tool is exposed.
export async function getCompanyFilings(code, key, fetchImpl=fetch) {
  if(!/^[0-9A-Z]{6}$/.test(code)) throw new Error('INVALID_CODE');
  if(!key) throw new Error('NOT_CONFIGURED');
  const url=new URL('https://open-proxy-mcp.fly.dev/mcp');
  url.searchParams.set('opendart',key);
  let response;
  try {
    response=await fetchImpl(url,{method:'POST',redirect:'error',headers:{'content-type':'application/json','accept':'application/json, text/event-stream'},body:JSON.stringify({jsonrpc:'2.0',id:1,method:'tools/call',params:{name:'company',arguments:{query:code,max_recent_filings:3,format:'json',language:'ko'}}}),signal:AbortSignal.timeout(30000)});
  } catch { throw new Error('UPSTREAM_UNAVAILABLE'); }
  if(!response.ok)throw new Error('UPSTREAM_UNAVAILABLE');
  let result;
  try { result=await response.json(); } catch { throw new Error('UPSTREAM_INVALID'); }
  if(result.error||result.result?.isError)throw new Error('UPSTREAM_ERROR');
  const texts=(result.result?.content||[]).filter(x=>x.type==='text'&&typeof x.text==='string').map(x=>x.text);
  if(!texts.length)throw new Error('UPSTREAM_INVALID');
  // Output is treated as plain text by the UI, never injected as HTML.
  const text=texts.join('\n').split(key).join('[redacted]').split(encodeURIComponent(key)).join('[redacted]').slice(0,50000);
  return {source:'OpenProxy MCP / OpenDART',code,text,receivedAt:new Date().toISOString()};
}
