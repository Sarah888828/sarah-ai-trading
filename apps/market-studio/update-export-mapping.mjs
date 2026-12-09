// Builds research/export-mapping.json: which KOSPI companies sell which export product group, each link with the
// 사업보고서 quote it came from. Read-only. 사업보고서 tables come from the local OpenProxy MCP server (OpenDART key
// stays inside that server; nothing here reads a key):
//   node update-export-mapping.mjs [--sectors=<path to sectors.json>] [--min-cap=1000] [--mcp=http://127.0.0.1:8771/mcp]
// Guardrails (리포트 9쪽·62쪽 방식을 따름):
//   - a link needs a group term found verbatim in the 품목 column of "II-2. 주요 제품 및 서비스" (the 용도 column is
//     ignored, since it names customer industries, not what the company makes);
//   - a product row that hits two groups (a bundled family such as "전자부품 등") is held back, not guessed;
//   - 수출 금액 0 in the 매출실적표 means "no exports" → not linked; no figure ("-" or not found) means unknown → linked
//     but marked, which is not the same as 0.
// Raw answers are cached in data/research/dart/ so a rerun only asks for companies not seen yet (--fresh asks again,
// --cached-only relinks from the cache alone, e.g. after changing the rules below).
import { readFile, writeFile, mkdir, rename } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = dirname(fileURLToPath(import.meta.url));
const arg = (k, d) => { const a = process.argv.find(x => x.startsWith(`--${k}=`)); return a ? a.slice(k.length + 3) : d; };
const mcpUrl = arg('mcp', process.env.OPENPROXY_MCP_URL || 'http://127.0.0.1:8771/mcp');
const minCap = Number(arg('min-cap', '1000'));
const fresh = process.argv.includes('--fresh');
const cachedOnly = process.argv.includes('--cached-only'); // relink from data/research/dart without asking the MCP server
const cacheDir = join(root, 'data', 'research', 'dart');

// ---- group terms (matched verbatim, case-insensitive for Latin letters) ----
export const TERMS = {
  refinery: ['휘발유', '경유', '등유', '납사', '나프타', '항공유', '윤활기유', '윤활유', '아스팔트', 'Bunker', '벙커', '석유제품', '정유'],
  solar: ['태양광', '태양전지'],
  semis: ['DRAM', 'D램', 'NAND', '낸드', '메모리', 'HBM', '파운드리', '시스템반도체', '시스템 반도체', '비메모리', '이미지센서', '반도체 장비', '반도체장비', '반도체 제조장비', '증착', '식각', '본더', 'BONDER', '웨이퍼'],
  cosmetics: ['화장품', '스킨케어', '색조'],
  hair: ['샴푸', '헤어', '염모', '두발'],
  pharma: ['의약품', '바이오시밀러', '항체', '백신', 'CMO', 'CDMO', '위탁생산', '치료제', '주사제', '신약'],
  components: ['MLCC', '적층세라믹', '콘덴서', '커패시터', 'PCB', '인쇄회로', '패키지기판', '반도체기판', 'FC-BGA', 'MLB', '카메라모듈', '카메라 모듈', '광학솔루션', 'LED'],
  phones: ['스마트폰', '휴대폰', '휴대전화'],
  autos: ['승용', '완성차', 'RV', 'SUV', '상용차'],
  autoparts: ['자동차부품', '자동차 부품', '차량부품', '타이어', '납축전지', '변속기', '차체', '제동', '섀시', '샤시', '램프', '모듈부품'],
  display: ['OLED', 'LCD', '디스플레이'],
  food: ['라면', '면류', '스낵', '과자', '제과', '소주', '맥주', '음료', '주류', '소스', '장류', '김치', '만두', '냉동식품', '식품'],
  supplements: ['건강기능식품'],
  amino: ['아미노산', '라이신', '핵산', '메치오닌', '트립토판'],
  ginseng: ['인삼', '홍삼'],
  computers: ['노트북', '컴퓨터', '냉장고', '세탁기', '에어컨', 'TV', '가전', 'SSD'],
  battery_materials: ['양극재', '음극재', '전구체', '수산화리튬', '탄산리튬', '양극활물질', '음극활물질', '분리막'],
  battery: ['2차전지', '이차전지', '리튬이온', '배터리', '일차전지', 'ESS'],
  chemicals: ['합성수지', 'PE', 'PP', 'ABS', 'PVC', '폴리', '에폭시', '합성고무', '석유화학', '에틸렌', '프로필렌', '파라자일렌', 'PX', '기초유분', '페놀', 'Chemical', 'Polymer'],
  entertainment: ['음반', '앨범'],
  molds: ['금형'],
  machinery_other: ['피팅', '밸브', '베어링', '펌프', '플랜지', '절삭공구'],
  machine_tools: ['공작기계', '머시닝센터'],
  construction_machinery: ['굴착기', '굴삭기', '건설기계', '휠로더', '지게차', 'Excavator', 'Loader', '콤팩트'],
  robots: ['로봇'],
  nonferrous: ['아연', '구리', '전기동', '신동', '동판', '귀금속', '니켈', '연괴', '은괴'],
  medical_devices: ['임플란트', '의료기기', '진단', 'X-ray', '엑스레이', '초음파', '치과'],
  transformers: ['변압기', '차단기', '배전반', '개폐기', '전력기기', '전선', '케이블', 'GIS', '전력변환'],
  steel: ['열연', '냉연', '강판', '후판', '강관', '철근', '형강', '봉강', '선재', '강선', '와이어로프', '특수강', '스테인리스', '컬러강판', '도금강'],
  apparel: ['의류', '니트', '스웨터', '아웃도어'],
  ships: ['선박', '조선', '컨테이너선', 'LNG선', '유조선', '탱커', '해양플랜트', 'FPSO', '상선', '함정'],
  aerospace_defense: ['방산', '전차', '자주포', '탄약', '유도무기', '항공기', '기체', '항공엔진', '화약', '방위'],
};
// When one 품목 cell hits both, the more specific group wins (not a bundle): e.g. "2차전지 양극재" is a battery material.
export const BEATS = [['battery_materials', 'battery'], ['autoparts', 'autos'], ['ginseng', 'supplements'], ['components', 'phones'], ['components', 'display'], ['components', 'semis'], ['autoparts', 'battery'], ['solar', 'battery'], ['ships', 'aerospace_defense'], ['supplements', 'food'], ['steel', 'molds']];
const ascii = /^[\x20-\x7e]+$/;
function termHit(text, term) {
  // Korean terms: an occurrence right before 용 names a use ("선박용 도료", "스마트폰용 패널"), not the product itself.
  if (!ascii.test(term)) { for (let i = text.indexOf(term); i >= 0; i = text.indexOf(term, i + 1)) if (text[i + term.length] !== '용') return true; return false; }
  // Latin terms: whole token only, so "PE" does not match "PET" or "Spec".
  return new RegExp(`(^|[^A-Za-z])${term.replace(/[.*+?^${}()|[\]\\-]/g, '\\$&')}([^A-Za-z]|$)`, 'i').test(text);
}
export function groupsIn(text) {
  const hits = {};
  for (const [g, terms] of Object.entries(TERMS)) { const t = terms.filter(x => termHit(text, x)); if (t.length) hits[g] = t; }
  for (const [win, lose] of BEATS) if (hits[win] && hits[lose]) delete hits[lose];
  return hits;
}

// ---- markdown product table → rows of {product, share} ----
const cells = line => line.trim().replace(/^\||\|$/g, '').split('|').map(s => s.trim());
const num = s => { const n = Number(String(s).replace(/[,%\s]/g, '').replace(/^\((.*)\)$/, '-$1')); return Number.isFinite(n) ? n : null; };
export function productRows(md) {
  const lines = String(md || '').split('\n').filter(l => l.trim().startsWith('|'));
  const out = [];
  let header = null;
  for (const l of lines) {
    const c = cells(l);
    if (c.every(x => /^:?-+:?$/.test(x) || x === '')) continue;
    // a header names its columns exactly ("품 목", "제품"); a data cell such as "제품 외" is not one
    const isHeader = c.some(x => /^(품\s*목|제\s*품\s*명?|구\s*분|사업\s*부문|주요\s*제품)$/.test(x)) && !c.some(x => /\d{2,}/.test(x));
    if (isHeader) { header = c; continue; }
    if (!header) continue;
    const pi = header.findIndex(x => /^(품\s*목|주요\s*제품|제\s*품\s*명?)$/.test(x));
    const typeIdx = header.findIndex(x => /매\s*출\s*유\s*형/.test(x));
    const useIdx = header.findIndex(x => /용\s*도|특\s*징|내\s*용|설\s*명|브랜드/.test(x));
    const shareIdx = header.findIndex(x => /비\s*율|비\s*중/.test(x));
    // the product cell, else every text cell that is not the usage column or a number
    const text = pi >= 0 && c[pi] ? c[pi] : c.filter((x, i) => i !== useIdx && num(x) === null).join(' ');
    if (!text || /소\s*계|합\s*계|총\s*계|^계$|^기\s*타$|^-$/.test(text.trim())) continue;
    const label = c.filter((x, i) => i !== useIdx && num(x) === null && x !== '-').join(' · ');
    let share = shareIdx >= 0 ? num(c[shareIdx]) : null;
    // "35.2%", or a combined cell such as "97,146,675(100%)"
    if (share === null) { const m = c.map(x => x.match(/([\d.]+)\s*%\s*\)?\s*$/)).find(Boolean); share = m ? Number(m[1]) : null; }
    // 매출유형 "상품" only: goods bought and resold, not made here
    const merchandise = typeIdx >= 0 && /^상\s*품$/.test(c[typeIdx] || '');
    out.push({product: text, label, merchandise, share: share !== null && share >= 0 && share <= 100 ? share / 100 : null});
  }
  return out;
}

// ---- OpenProxy MCP (streamable HTTP, JSON answers) ----
let rpcId = 1;
async function mcp(name, args) {
  for (let i = 0; i < 4; i++) {
    try {
      const r = await fetch(mcpUrl, {method: 'POST', headers: {'content-type': 'application/json', accept: 'application/json, text/event-stream'},
        body: JSON.stringify({jsonrpc: '2.0', id: rpcId++, method: 'tools/call', params: {name, arguments: args}}), signal: AbortSignal.timeout(180000)});
      let body = await r.text();
      if (body.startsWith('event:') || body.includes('\ndata:')) body = body.split('\n').filter(l => l.startsWith('data:')).map(l => l.slice(5)).join('');
      const j = JSON.parse(body);
      if (j.error) throw new Error(j.error.message || 'MCP error');
      return JSON.parse(j.result.content[0].text);
    } catch (err) { if (i === 3) throw err; await new Promise(r => setTimeout(r, 3000 * (i + 1))); }
  }
}
async function businessDetails(code) {
  const file = join(cacheDir, `${code}.json`);
  if (!fresh) { try { return JSON.parse(await readFile(file, 'utf8')); } catch {} }
  if (cachedOnly) throw new Error('캐시 없음');
  const d = await mcp('business_details', {company: code, period: 'annual', fields: 'revenue_breakdown', format: 'json', section_chars: 30000});
  const keep = {status: d.status, report: d.data?.report || null, by_product: d.data?.revenue_breakdown?.by_product || null, by_trade: d.data?.revenue_breakdown?.by_trade || null, fetchedAt: new Date().toISOString()};
  await mkdir(cacheDir, {recursive: true}); await writeFile(file, JSON.stringify(keep), 'utf8');
  return keep;
}

// ---- 리포트가 직접 적은 종목·품목 (66쪽 표 24) ----
const REPORT_LINKS = [
  ['S-Oil', 'refinery', '석유제품'], ['한국쉘석유', 'refinery', '윤활유'], ['국도화학', 'chemicals', '에폭시수지'], ['고려아연', 'nonferrous', '은·아연·연'],
  ['삼성SDI', 'battery', '리튬이온전지'], ['LG에너지솔루션', 'battery', '리튬이온전지'], ['엘앤에프', 'battery_materials', '양극재'], ['코스모신소재', 'battery_materials', '양극재'],
  ['KG스틸', 'steel', '판재'], ['현대제철', 'steel', '판재'], ['세아베스틸지주', 'steel', '특수강 봉강'], ['고려제강', 'steel', '강선'], ['세아제강', 'steel', '강관'],
  ['산일전기', 'transformers', '변압기'], ['삼성중공업', 'ships', '선박'], ['기아', 'autos', '자동차'], ['현대차', 'autos', '자동차'],
  ['넥센타이어', 'autoparts', '타이어'], ['금호타이어', 'autoparts', '타이어'], ['세방전지', 'autoparts', '납축전지'], ['아모레퍼시픽', 'cosmetics', '기초화장품'],
  ['삼양식품', 'food', '라면'], ['덴티움', 'medical_devices', '임플란트'], ['LG이노텍', 'components', '카메라 모듈'], ['대덕전자', 'components', 'PCB'],
  ['서울반도체', 'components', 'LED'], ['SK하이닉스', 'semis', '메모리'], ['DB하이텍', 'semis', '시스템반도체'],
];

// Reviewed by reading each quote (2026-12-09). drop: links taken out (moved to heldBack with the reason);
// add: a link whose words are in the same 사업보고서 row but outside the column the parser read.
export const REVIEW = {
  '한국주철관': {drop: ['cosmetics'], reason: '화장품은 자회사의 도소매'},
  'KG케미칼': {drop: ['autos'], reason: '상장 자회사 KG모빌리티와 겹침'},
  '현대약품': {drop: ['cosmetics'], reason: '「화장품 외」는 임대 등 기타 묶음'},
  '에스엘': {drop: ['molds'], add: [['autoparts', '자동차부품 · LAMP PARTS']], reason: '금형은 램프 부품 묶음 안의 일부, 사업부문이 자동차부품'},
  '아이에스동서': {drop: ['battery'], reason: '폐배터리 재활용(배터리 수출 아님)'},
  'DS단석': {drop: ['battery'], reason: '배터리 재활용 재생연(배터리 수출 아님)'},
  '한솔케미칼': {drop: ['battery'], add: [['battery_materials', '전자 및 이차전지소재제품']], reason: '이차전지 소재'},
  '신성이엔지': {drop: ['chemicals', 'display'], reason: '클린룸 장비 설명의 「Chemical」·「LCD」(용도)'},
  '두산에너빌리티': {drop: ['construction_machinery'], reason: '상장 자회사 두산밥캣과 겹침'},
  'SBS': {drop: ['computers'], reason: '「TV」 방송 광고'},
  'LG디스플레이': {drop: ['computers'], add: [['display', 'Display · TV']], reason: 'TV용 디스플레이 패널'},
  'LG화학': {drop: ['battery'], reason: '상장 자회사 LG에너지솔루션과 겹침'},
  '한화에어로스페이스': {drop: ['ships'], reason: '상장 자회사 한화오션과 겹침'},
  '한화시스템': {drop: ['ships'], reason: '「기타」 자회사 묶음'},
  '전진건설로봇': {drop: ['machinery_other'], add: [['construction_machinery', '건설기계 · 콘크리트 펌프카']], reason: '사업부문이 건설기계'},
  '디아이씨': {drop: ['autos'], add: [['autoparts', '자동차 부품 · Diff Case, 밋션']], reason: '완성차가 아니라 자동차 부품'},
  '일진하이솔루스': {drop: ['autos'], add: [['autoparts', '승용수소용기']], reason: '완성차가 아니라 차량용 수소용기'},
  '애경케미칼': {drop: ['refinery'], add: [['chemicals', '가소제, PA, 윤활기유 등']], reason: '가소제 중심의 화학 제품 묶음'},
  '제이에스코퍼레이션': {drop: ['food'], reason: '호텔 식음료'},
  '해성디에스': {drop: ['semis', 'steel'], add: [['components', '칩의 기판']], reason: '반도체 기판(리드프레임 등)'},
  'HL만도': {drop: ['chemicals'], reason: '「ABS」는 브레이크 장치'},
  '효성티앤씨': {drop: ['autoparts'], reason: '무역 부문의 타이어보강재'},
  'F&F': {drop: ['components', 'entertainment'], reason: '「MLB」는 의류 브랜드, 음반은 기타 묶음'},
  '동국씨엠': {drop: ['computers', 'autoparts'], reason: '가전·자동차용 강판(용도)'},
  '태경산업': {drop: ['cosmetics'], reason: '「화장품, 인조대리석, 합성왁스 등」 묶음'},
};
export const HOLDING = /홀딩스|지주$|^(한화|두산|LG|SK|GS|CJ|LS|HD현대|효성|코오롱|한진칼|DL|SK스퀘어|HL홀딩스|대웅|녹십자홀딩스|SNT홀딩스|동원산업|농심홀딩스|풍산홀딩스|아모레퍼시픽홀딩스|한국앤컴퍼니|넥센|KISCO홀딩스|세아홀딩스|일진홀딩스|하림지주)$/;
async function main() {
  const master = JSON.parse(await readFile(join(root, 'master.json'), 'utf8'));
  const sectorsPath = arg('sectors', join(root, 'sectors.json'));
  const sectors = JSON.parse(await readFile(sectorsPath, 'utf8')).sectors || {};
  const MAKERS = ['전기·전자', '화학', '제약', '금속', '기계·장비', '운송장비·부품', '음식료·담배', '섬유·의류', '의료·정밀기기', '비금속', '제조', '오락·문화', '종이·목재'].map(x => `코스피 ${x}`);
  const byName = new Map(master.map(x => [x.name, x]));
  const reportCodes = new Set(REPORT_LINKS.map(([n]) => byName.get(n)?.code).filter(Boolean));
  const candidates = master.filter(x => x.market === 'KOSPI' && x.kind === 'STOCK' && !/우$|우B$|\d우B?$|우\(/.test(x.name) &&
    ((MAKERS.includes(sectors[x.code]) && x.cap >= minCap) || reportCodes.has(x.code)));
  console.log(`후보 ${candidates.length}개 (코스피 제조 업종, 시가총액 ${minCap}억원 이상 + 리포트 표 24 종목)`);
  const companies = [];
  let done = 0;
  const queue = [...candidates];
  async function worker() {
    for (let x = queue.shift(); x; x = queue.shift()) {
      let d = null, error = null;
      try { d = await businessDetails(x.code); } catch (err) { error = String(err.message || err).slice(0, 120); }
      companies.push(link(x, d, error));
      if (++done % 10 === 0) console.log(`${done}/${candidates.length}`);
    }
  }
  function link(x, d, error) {
    const entry = {code: x.code, name: x.name, sector: sectors[x.code] || null, report: d?.report ? {rcept_no: d.report.rcept_no, name: d.report.report_nm, date: d.report.rcept_dt} : null, links: [], heldBack: []};
    if (error || !d) { entry.error = error || '응답 없음'; }
    const trade = d?.by_trade;
    entry.exportKrw = trade && trade.status === 'SUCCESS' && Number.isFinite(trade.export_krw) ? trade.export_krw : null; // null = "-"/미기재, 0 = 수출 없음
    entry.exportShare = trade && Number.isFinite(trade.export_share_pct) ? trade.export_share_pct / 100 : null;
    const rows = d?.by_product?.markdown ? productRows(d.by_product.markdown) : [];
    entry.productRows = rows.length;
    const byGroup = {};
    for (const row of rows) {
      const hits = groupsIn(row.product);
      const ids = Object.keys(hits);
      if (ids.length && row.merchandise) { entry.heldBack.push({quote: row.label.slice(0, 160), groups: ids, reason: '매출유형이 상품(사서 파는 것)'}); continue; }
      if (ids.length > 1) { entry.heldBack.push({quote: row.label.slice(0, 160), groups: ids, reason: '한 품목이 여러 품목군에 걸침(묶음)'}); continue; }
      if (!ids.length) continue;
      const g = ids[0];
      (byGroup[g] ||= {group: g, terms: new Set(), quotes: [], share: 0, shareKnown: true});
      hits[g].forEach(t => byGroup[g].terms.add(t));
      byGroup[g].quotes.push(row.label.slice(0, 160));
      if (row.share === null) byGroup[g].shareKnown = false; else byGroup[g].share += row.share;
    }
    for (const l of Object.values(byGroup)) {
      const share = l.shareKnown ? Math.round(l.share * 1000) / 1000 : null;
      const out = {group: l.group, source: '사업보고서 II-2 주요 제품', terms: [...l.terms], quote: l.quotes.slice(0, 4).join(' / '), revenueShare: share};
      if (share !== null && share < 0.05) { entry.heldBack.push({...out, reason: '매출 비중 5% 미만'}); continue; }
      entry.links.push(out);
    }
    for (const [n, g, product] of REPORT_LINKS) if (n === x.name && !entry.links.some(l => l.group === g))
      entry.links.push({group: g, source: '리포트 66쪽 표 24', terms: [product], quote: `리포트 표 24 품목군 「${product}」`, revenueShare: null});
    for (const l of entry.links) if (REPORT_LINKS.some(([n, g]) => n === x.name && g === l.group)) l.alsoInReport = true;
    const rv = REVIEW[x.name];
    if (rv) {
      for (const g of rv.drop || []) { const l = entry.links.find(k => k.group === g); if (l) { entry.heldBack.push({...l, reason: `검토: ${rv.reason}`}); entry.links = entry.links.filter(k => k !== l); } }
      for (const [g, quote] of rv.add || []) if (!entry.links.some(k => k.group === g)) entry.links.push({group: g, source: '사업보고서 II-2 주요 제품(검토)', terms: [], quote, revenueShare: null, review: rv.reason});
    }
    // 리포트 9쪽 셋째 허들: a holding company's table repeats its listed subsidiaries' sales, so the same exports
    // would count twice. Holding companies are held back unless the report itself lists them (세아베스틸지주).
    if (HOLDING.test(x.name) && !REPORT_LINKS.some(([n]) => n === x.name) && entry.links.length) { entry.heldBack.push(...entry.links.map(l => ({...l, reason: '지주회사: 자회사 수출과 겹침'}))); entry.links = []; }
    if (entry.exportKrw === 0) { entry.heldBack.push(...entry.links.map(l => ({...l, reason: '매출실적표의 수출 금액이 0'}))); entry.links = []; }
    return entry;
  }
  await Promise.all([worker(), worker(), worker()]);
  companies.sort((a, b) => a.code.localeCompare(b.code));
  const mapped = companies.filter(c => c.links.length);
  const file = {
    about: '코스피 기업 → 수출 품목군 연결. 근거는 각 기업의 최근 사업보고서 「II. 사업의 내용 2. 주요 제품 및 서비스」 표의 품목명(OpenProxy MCP business_details로 읽음)과, 미래에셋증권 리포트(2026-11-16) 66쪽 표 24. quote는 그 표의 행을 그대로 옮긴 것입니다. 수출 금액이 0인 기업은 빼고, 수출 금액이 없는(\"-\"·미기재) 기업은 exportKrw=null로 남겼습니다.',
    generatedAt: new Date().toISOString(), candidates: candidates.length, mapped: mapped.length, minCapEok: minCap,
    rules: {verbatim: '품목 열에서 품목군 용어를 그대로 찾음(용도 열 제외)', bundle: '한 행이 두 품목군에 걸리면 보류', materiality: '매출 비중 5% 미만 보류', exportZero: '수출 0이면 제외, 미기재는 표시 후 포함'},
    companies,
  };
  const out = join(root, 'research', 'export-mapping.json');
  await writeFile(out + '.tmp', JSON.stringify(file, null, 1), 'utf8'); await rename(out + '.tmp', out);
  console.log(`연결된 기업 ${mapped.length}/${candidates.length}, 오류 ${companies.filter(c => c.error).length}`);
}
if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) await main();
