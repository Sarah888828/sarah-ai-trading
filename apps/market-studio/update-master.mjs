// Refresh the public NH master without credentials; run without --apply to preview.
import { readFile, writeFile, rename, unlink } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root=dirname(fileURLToPath(import.meta.url));
const base='https://www.nhplug.com/instruments/m_new_stock';
const [headerResponse,dataResponse]=await Promise.all([fetch(base+'.h'),fetch(base+'.mst')]);
if(!headerResponse.ok||!dataResponse.ok)throw Error('공식 마스터 또는 구조체 다운로드 실패');
const header=await headerResponse.text();
for(const expected of ['@record     237','sCode[6]','sMarket[1]','sKorName[41]','gVenture[1]','prdy_avls[12]'])if(!header.includes(expected))throw Error('공식 구조체가 변경되었습니다. 파서를 검토하세요.');
const bytes=new Uint8Array(await dataResponse.arrayBuffer());
if(!bytes.length||bytes.length%237)throw Error('마스터 레코드 길이가 237바이트와 일치하지 않습니다.');
const decoder=new TextDecoder('euc-kr',{fatal:true});
const value=(r,start,length)=>decoder.decode(r.subarray(start,start+length)).trimEnd();
const result=[],seen=new Set();
for(let i=0;i<bytes.length;i+=237){
  const r=bytes.subarray(i,i+237),code=value(r,0,6),marketCode=value(r,6,1),venture=value(r,165,1);
  if(r[236]!==10)throw Error('마스터 레코드 구분자가 올바르지 않습니다.');
  if(!['1','4','A'].includes(marketCode))continue;
  const name=value(r,7,41).replace(/^[*#]/,'').trim();
  if(!/^[0-9A-Z]{6}$/.test(code)||!name||seen.has(code))throw Error(`마스터에 잘못되거나 중복된 종목코드: ${code}`);
  const kind=marketCode==='A'?'ETN':venture==='8'?'ETF':'STOCK';
  const capText=value(r,174,12).trim();
  if(capText&&!/^\d+$/.test(capText))throw Error(`시가총액 형식 오류: ${code}`);
  seen.add(code);result.push({code,name,market:marketCode==='4'?'KOSDAQ':marketCode==='A'?'KOSPI ETN':'KOSPI',kind,cap:Number(capText||0)});
}
if(result.length<1000||!seen.has('005930')||!result.some(x=>x.kind==='ETF')||!result.some(x=>x.kind==='ETN'))throw Error('마스터 내용 검증 실패; 기존 파일을 보존합니다.');
const destination=join(root,'master.json');
const old=JSON.parse(await readFile(destination,'utf8'));const oldCodes=new Set(old.map(x=>x.code));
console.log(JSON.stringify({source:base+'.mst',records:result.length,previous:old.length,added:result.filter(x=>!oldCodes.has(x.code)).length,removed:old.filter(x=>!seen.has(x.code)).length,applied:process.argv.includes('--apply')}));
if(process.argv.includes('--apply')){
  const temp=join(root,`master.${process.pid}.tmp`);
  try{await writeFile(temp,JSON.stringify(result),'utf8');await rename(temp,destination);}catch(error){await unlink(temp).catch(()=>{});throw error;}
  // The screen shows this date as the market-cap basis.
  await writeFile(join(root,'master-meta.json'),JSON.stringify({generatedAt:new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Seoul'}).format(new Date()),note:'cap은 이 날 공식 종목마스터의 전일 시가총액(억원). update-master.mjs --apply가 갱신합니다.'}),'utf8');
}
