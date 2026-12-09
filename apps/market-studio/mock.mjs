// Fake 나무 PLUG responses for MOCK=1 and tests. Field names follow the official spec; every value is fake.
const hash = text => [...String(text)].reduce((h, c) => (Math.imul(h, 31) + c.charCodeAt(0)) >>> 0, 7);
function random(key) {
  let x = hash(key) || 1;
  return () => (x = (Math.imul(x, 1103515245) + 12345) >>> 0) / 2 ** 32;
}
const ok = (body, headers = {}) => ({ok: true, status: 200, body: {rsp_cd: '00000', rsp_msg: '모의 응답입니다.', ...body}, headers});
const yymmdd = d => d.toISOString().slice(2, 10).replaceAll('-', '/');

// 100 weekday bars ending on `today`, deterministic per code; the quote uses the last two closes.
export function mockBars(code, today = new Date()) {
  const next = random(code), bars = [];
  let close = Math.round(2000 + next() * 98000), day = new Date(today);
  while (bars.length < 100) {
    if (day.getUTCDay() % 6) {
      const open = close, move = (next() - 0.5) * 0.08;
      close = Math.max(100, Math.round(open * (1 + move)));
      bars.push({bsop_date: yymmdd(day), stck_oprc: String(open), stck_hgpr: String(Math.max(open, close) + 50), stck_lwpr: String(Math.min(open, close) - 50), stck_clpr: String(close), acml_vol: String(Math.round(10000 + next() * 990000))});
    }
    day.setUTCDate(day.getUTCDate() - 1);
  }
  return bars; // newest first, like currentDaily
}

const domesticHoldings = [
  {iem_cd: '005930', iem_nm: '[모의] 삼성전자', itg_bnc_qty: '10.000000', phs_pr: '50000', now_pr: '60000', eal_amt: '600000', eal_pls_amt: '100000', pft_rt: '20.000000000'},
  {iem_cd: '000660', iem_nm: '[모의] SK하이닉스', itg_bnc_qty: '3.000000', phs_pr: '100000', now_pr: '90000', eal_amt: '270000', eal_pls_amt: '-30000', pft_rt: '-10.000000000'},
  {iem_cd: '035420', iem_nm: '[모의] NAVER', itg_bnc_qty: '2.000000', phs_pr: '150000', now_pr: '165000', eal_amt: '330000', eal_pls_amt: '30000', pft_rt: '10.000000000'},
  {iem_cd: '069500', iem_nm: '[모의] KODEX 200', itg_bnc_qty: '20.000000', phs_pr: '30000', now_pr: '30000', eal_amt: '600000', eal_pls_amt: '0', pft_rt: '0.000000000'},
];
const overseasHoldings = [
  {fc_sec_trd_nat_cd: '200', iem_cd: 'AAPL', iem_nm: '[모의] 애플', cns_bse_bnc_qty: '2', fc_phs_uit_pr: '100.000000', fc_avg_phs_pr: '0.000000', fc_sec_end_pr: '110.000000', krw_eal_amt: '308000', krw_eal_pls_amt: '28000', eal_pft_rt: '10.000000000', cur_cd: 'USD'},
  {fc_sec_trd_nat_cd: '200', iem_cd: 'MSFT', iem_nm: '[모의] 마이크로소프트', cns_bse_bnc_qty: '1', fc_phs_uit_pr: '', fc_avg_phs_pr: '200.000000', fc_sec_end_pr: '190.000000', krw_eal_amt: '266000', krw_eal_pls_amt: '-14000', eal_pft_rt: '-5.000000000', cur_cd: 'USD'},
  {fc_sec_trd_nat_cd: '120', iem_cd: '00700', iem_nm: '[모의] 텐센트', cns_bse_bnc_qty: '10', fc_phs_uit_pr: '300.000000', fc_avg_phs_pr: '0.000000', fc_sec_end_pr: '320.000000', krw_eal_amt: '576000', krw_eal_pls_amt: '36000', eal_pft_rt: '6.666666667', cur_cd: 'HKD'},
];
const indexNames = {'.DJI': '다우존스 산업지수', SPX: 'S&P500', KOSPI: '한국코스피지수', COMP: '나스닥 종합'};

export function mockCall(path, input = {}, headers = {}) {
  if (path === '/n2/acctinfo') return ok({cust_no: '0000000000', Output_0: [{acct_no: '99999990001', acct_type: '01'}, {acct_no: '99999990003', acct_type: '03'}]});
  if (path === '/krstock/inquiry/v1/balance') {
    // Two pages so the cts continuation path is exercised; the summary arrives on the last page.
    if (headers.cts !== 'MOCKPAGE2') return ok({Output_1: domesticHoldings.slice(0, 2)}, {cts: 'MOCKPAGE2', cts_flag: 'Y'});
    return ok({Output_0: {dca: '500000', tot_eal_amt: '1800000', tot_eal_pls: '100000'}, Output_1: domesticHoldings.slice(2)}, {cts: 'MOCKPAGE2', cts_flag: 'N'});
  }
  // Like the live fc_avg_phs_pr = 0 case; every country request gets all rows, so the caller must filter by country.
  // Japan returns no blocks at all, as the spec allows.
  if (path === '/gbstock/inquiry/v1/balance') return input.fc_sec_trd_nat_cd === '070' ? ok({}) : ok({Output_0: {krw_dca: '0', eal_amt_sum: '1150000'}, Output_1: overseasHoldings});
  // assetStatus lists stocks again next to non-stock products; only the 발행어음 rows are new money.
  if (path === '/krstock/inquiry/v1/assetStatus') return ok({Output_0: {dca: '500000'}, Output_1: [
    {iem_mlf_nm: '주식', iem_cd: '005930', iem_nm: '[모의] 삼성전자', eal_amt: '600000', eal_pls_amt: '100000', cur_cd: ''},
    {iem_mlf_nm: 'ETF', iem_cd: '069500', iem_nm: '[모의] KODEX 200', eal_amt: '600000', eal_pls_amt: '0', cur_cd: 'KRW'},
    {iem_mlf_nm: '외화주식', iem_cd: 'US0378331005', tck_iem_cd: 'AAPL', iem_nm: '[모의] 애플', eal_amt: '308000', eal_pls_amt: '28000', cur_cd: 'USD'},
    {iem_mlf_nm: '외화ETP', iem_cd: 'US0000000000', tck_iem_cd: 'MSFT', iem_nm: '[모의] 마이크로소프트', eal_amt: '266000', eal_pls_amt: '-14000', cur_cd: 'USD'},
    {iem_mlf_nm: '발행어음', iem_cd: 'MOCKNOTE01', iem_nm: '[모의] 원화 발행어음', eal_amt: '10000000', eal_pls_amt: '50000', cur_cd: 'KRW', xrn_dt: '20270101'},
    {iem_mlf_nm: '외화발행어음', iem_cd: 'MOCKNOTE02', iem_nm: '[모의] 달러 발행어음', eal_amt: '14000000', eal_pls_amt: '70000', cur_cd: 'USD', xrn_dt: '20270101'},
    {iem_mlf_nm: '외화예수금', iem_cd: '', iem_nm: 'HKD', eal_amt: '9000', eal_pls_amt: '0', cur_cd: 'HKD'},
    {iem_mlf_nm: '외화예수금', iem_cd: '', iem_nm: 'USD', eal_amt: '140000', eal_pls_amt: '0', cur_cd: 'USD'},
    {iem_mlf_nm: '예수금', iem_cd: '', iem_nm: '원화', eal_amt: '500000', eal_pls_amt: '0', cur_cd: 'KRW'},
    {iem_mlf_nm: '발행어음', iem_cd: 'MOCKNOTE03', iem_nm: '[모의] 만기 상환 완료', eal_amt: '0', eal_pls_amt: '0', cur_cd: 'KRW'},
  ]});
  if (path === '/gbstock/inquiry/v1/margin') return ok({Output_0: [{cur_cd: 'USD', fc_dca: '100.000', dca: '140000', sby_bse_xcg_rt: '1400.000000'}, {cur_cd: 'HKD', fc_dca: '50.000', dca: '9000', sby_bse_xcg_rt: '180.000000'}, {cur_cd: 'KRW', fc_dca: '0', dca: '500000', sby_bse_xcg_rt: '1.000000'}]});
  if (path === '/krstock/quote/v1/currentDaily') return ok({Output_0: mockBars(input.iem_cd)});
  if (path === '/krstock/quote/v1/currentPrice' || path === '/krstock/quote/v1/etfCurrent') {
    const [last, previous] = mockBars(input.iem_cd);
    const prev = path.endsWith('etfCurrent') ? 'prdy_clpr' : 'stck_prdy_clpr';
    return ok({Output_0: {iem_nm: `[모의] ${input.iem_cd}`, stck_prpr: last.stck_clpr, [prev]: previous.stck_clpr, acml_vol: last.acml_vol}});
  }
  if (path === '/gbstock/quote/v1/current') {
    const next = random(input.iem_cd);
    return ok({Output_0: {iem_cd: input.iem_cd, iem_nm: `[모의] ${input.iem_cd}`, trdprc: (100 + next() * 100).toFixed(2), pctchng: ((next() - 0.5) * 6).toFixed(2), currency_unit: 'USD', currency_prc: '1400.00'}});
  }
  if (path === '/gbstock/quote/v1/symbolIndexFxPeriod') {
    const next = random(input.iem_cd), price = 1000 + next() * 40000;
    const Output_1 = mockBars(input.iem_cd).slice(0, Number(input.array_cnt) || 30).map(b => ({bsop_date: '20' + b.bsop_date.replaceAll('/', ''), ovrs_prpr: b.stck_clpr}));
    return ok({Output_0: {iem_cd: input.iem_cd, iem_nm: indexNames[input.iem_cd] || '', ovrs_prpr: price.toFixed(2), prdy_clpr: (price * (1 + (next() - 0.5) * 0.04)).toFixed(2), qry_date: input.end_dt, qry_time: '000000'}, Output_1});
  }
  if (path === '/krstock/quote/v1/period') {
    // 1,000 fake daily bars in two pages (newest first), like the live cts paging.
    const next = random('period' + input.iem_cd), rows = [];
    let close = 50000 + next() * 50000;
    for (let i = 0; i < 1000; i++) { const open = close * (1 + (next() - 0.5) * 0.02); close = open * (1 + (next() - 0.5) * 0.04); const day = new Date(Date.UTC(2026, 11, 4) - (999 - i) * 86400000 * 1.4); rows.push({bsop_date: day.toISOString().slice(0, 10).replaceAll('-', ''), stck_oprc: open.toFixed(0), stck_hgpr: (Math.max(open, close) * 1.01).toFixed(0), stck_lwpr: (Math.min(open, close) * 0.99).toFixed(0), stck_prpr: close.toFixed(0), vol: String(Math.round(next() * 1e6))}); }
    rows.reverse();
    return headers.cts === 'MOCKP2' ? ok({Output_1: rows.slice(500)}, {cts: '', cts_flag: 'N'}) : ok({Output_1: rows.slice(0, 500)}, {cts: 'MOCKP2', cts_flag: 'Y'});
  }
  if (path === '/gbfuture/quote/v1/current') {
    const next = random(input.iem_cd), last = 60 + next() * 30, month = {F: '01', G: '02'}[input.iem_cd[2]] || '03';
    return ok({Output_0: {exnm: input.exnm, iem_cd: input.iem_cd, iem_nm: `[모의] WTI -${input.iem_cd.slice(3)}${month}`, last, pcls: last * (1 + (next() - 0.5) * 0.04), tvol: Math.round(next() * 200000), sday: '20261204', tdtm: '065959', cur: 'USD'}});
  }
  if (path === '/krgold/quote/v1/goldCurrent') {
    const next = random(input.iem_cd), price = Math.round(140000 + next() * 30000);
    return ok({Output_0: {iem_cd: input.iem_cd, iem_nm: '[모의] 금 99.99_1kg', stck_prpr: price, stck_prdy_clpr: Math.round(price * (1 + (next() - 0.5) * 0.02)), bsop_hour: '153000'}});
  }
  return {ok: false, status: 404, body: {rsp_cd: 'MOCK404', rsp_msg: '모의 응답이 없는 경로입니다.'}, headers: {}};
}

// Fake sector names for MOCK=1, with the market prefix real names carry (the real sectors.json comes from update-sectors.mjs).
export const mockSectors = codes => ({generatedAt: null, source: 'MOCK', sectors: Object.fromEntries(codes.map(code => [code, `${Math.floor(hash(code) / 12) % 2 ? '코스피' : '코스닥'} 모의업종 ${hash(code) % 12 + 1}`]))});

// Fake OpenDART accounts for MOCK=1: about 1 in 10 has no data and 1 in 7 is loss-making, to exercise N/A paths.
// Amounts are scaled to the master market cap (억원) so PER/PBR land in a plausible range.
export function mockFundamentals(list) {
  const fundamentals = {};
  for (const {code, kind, cap} of list) {
    const next = random('fs' + code);
    if (kind !== 'STOCK' || !(cap > 0) || next() < 0.1) continue;
    const revenue = Math.round(cap * 1e8 * (0.2 + next() * 2)), revenuePrev = Math.round(revenue * (0.7 + next() * 0.6));
    const operatingIncome = Math.round(revenue * (next() * 0.3 - 0.05)), netIncome = next() < 0.15 ? -Math.round(revenue * next() * 0.1) : Math.round(revenue * next() * 0.15);
    fundamentals[code] = {fs: 'CFS', revenue, revenuePrev, operatingIncome, netIncome, equity: Math.round(cap * 1e8 * (0.3 + next() * 1.5))};
  }
  return {year: 'MOCK', generatedAt: null, source: 'MOCK', fundamentals};
}

// Fake Treasury CSV for MOCK=1 (the real file comes from home.treasury.gov).
export const mockTreasuryCsv = year => `Date,"1 Mo","2 Yr","10 Yr"
12/03/${year},4.1,3.91,4.32
12/02/${year},4.1,3.95,4.30
`;

// Fake Kiwoom TR bodies for MOCK=1 MOCK_KIWOOM=1, shaped like the spec examples; names carry [모의].
export function mockKiwoom(apiId) {
  if (apiId === 'ka20001') return {symbol: '101', price: 850.12, change: -0.42, receivedAt: new Date().toISOString(), dataTime: '15:32', closed: true, source: '[모의] 키움 ka20001'};
  if (apiId === 'ka10051') return {return_code: 0, inds_netprps: [{inds_cd: '001_AL', inds_nm: '종합(KOSPI)', frgnr_netprps: '-1234', orgn_netprps: '+567', ind_netprps: '+690'}, {inds_cd: '101_AL', inds_nm: '종합(KOSDAQ)', frgnr_netprps: '+210', orgn_netprps: '-95', ind_netprps: '-120'}]};
  if (apiId === 'ka90009') return {return_code: 0, frgnr_orgn_trde_upper: Array.from({length: 10}, (_, i) => ({for_netprps_stk_cd: String(5930 + i).padStart(6, '0'), for_netprps_stk_nm: `[모의] 외국인 ${i + 1}`, for_netprps_amt: String(5000 - i * 400), orgn_netprps_stk_cd: String(660 + i).padStart(6, '0'), orgn_netprps_stk_nm: `[모의] 기관 ${i + 1}`, orgn_netprps_amt: String(3000 - i * 250)}))};
  if (apiId === 'usa20540') return {return_code: 0, result_list: Array.from({length: 10}, (_, i) => ({rank: String(i + 1), stk_cd: `MOCK${i}`, stk_nm: `[모의] 미국 ${i + 1}`, cur_prc: String((i % 2 ? -1 : 1) * (100 + i * 7.5)), flu_rt: String((i % 2 ? -1 : 1) * (0.5 + i / 10)), trde_prica: String(30000000 - i * 2500000)}))};
  throw new Error('키움 모의 응답이 없는 TR입니다.');
}
// 리서치 화면용 가짜 일봉: 코드마다 같은 값이 나오는 무작위 걸음(2016-12부터 평일). 실제 시세가 아님.
export function mockResearchBars(code) {
  let seed = [...String(code)].reduce((a, c) => (a * 31 + c.charCodeAt(0)) >>> 0, 7) || 1;
  const rnd = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; };
  const bars = [], end = Date.now();
  let price = 10000 + rnd() * 90000;
  for (let t = Date.UTC(2016, 11, 1); t <= end; t += 86400000) {
    const d = new Date(t), wd = d.getUTCDay();
    if (wd === 0 || wd === 6) continue;
    price *= 1 + (rnd() - 0.49) * 0.04;
    bars.push({date: d.toISOString().slice(0, 10).replaceAll('-', ''), close: Math.round(price)});
  }
  return bars;
}
