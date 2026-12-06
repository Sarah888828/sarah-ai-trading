// "오늘 시장 한눈에": a few rule-based sentences from data Market Studio already has. Pure; no AI, no forecasts.
// Every number comes from an input; a missing input drops its sentence instead of guessing. Wording stays descriptive
// (올랐습니다/내렸습니다) so it never reads as advice.

const md = ymd => /^\d{8}$/.test(String(ymd)) ? `${+ymd.slice(4, 6)}/${+ymd.slice(6)}` : null;
const signed = (n, digits = 2) => `${n > 0 ? '+' : n < 0 ? '−' : ''}${Math.abs(n).toFixed(digits)}%`;
const move = n => Math.abs(n) < 0.005 ? '변동이 없었습니다' : n > 0 ? `${Math.abs(n).toFixed(2)}% 올랐습니다` : `${Math.abs(n).toFixed(2)}% 내렸습니다`;
const fmt = (n, digits = 2) => n.toLocaleString('ko-KR', {maximumFractionDigits: digits});
const ok = x => x && Number.isFinite(x.price) && Number.isFinite(x.change);
const eok = won => `${won > 0 ? '+' : won < 0 ? '−' : ''}${Math.abs(Math.round(won / 1e8)).toLocaleString('ko-KR')}억`;

// input: {kospi, spx, comp, dji: {price, change, tradeDate}, fx: {rate}, rates: {latest:{date,y10}, previous}, wti: {price, change},
//         gold: {price, change}, flows: {markets:[{market, foreign, institution, individual}]}, sectors: [{sector, change, collected}],
//         weekend: {KR, US} (true when that market is shut today)}
export function buildBriefing(input) {
  const lines = [];
  const {kospi, spx, comp, dji, fx, rates, wti, gold, flows, sectors = [], weekend = {}} = input;
  if (weekend.KR && weekend.US) lines.push('오늘은 주말이라 국내·미국 시장이 쉽니다. 아래 값은 마지막 거래일 기준입니다.');
  if (ok(kospi)) lines.push(`코스피(${md(kospi.tradeDate) || '최근 거래일'}, ${fmt(kospi.price)})는 전일보다 ${move(kospi.change)}.`);
  const us = [['S&P 500', spx], ['나스닥 종합', comp], ['다우', dji]].filter(([, x]) => ok(x));
  if (us.length) {
    const day = md(us[0][1].tradeDate);
    lines.push(`미국은 ${day ? day + ' ' : ''}${us.map(([name, x]) => `${name} ${signed(x.change)}`).join(', ')}입니다.`);
  }
  const market = flows?.markets?.find(m => m.market === 'KOSPI');
  if (market && [market.foreign, market.institution, market.individual].every(Number.isFinite)) {
    lines.push(`코스피 투자자별 순매수는 외국인 ${eok(market.foreign)}, 기관 ${eok(market.institution)}, 개인 ${eok(market.individual)}입니다.`);
  }
  const ranked = sectors.filter(s => Number.isFinite(s.change) && s.collected >= 3);
  if (ranked.length >= 2) {
    const top = ranked.reduce((a, b) => b.change > a.change ? b : a), bottom = ranked.reduce((a, b) => b.change < a.change ? b : a);
    lines.push(`수집된 종목 기준으로 가장 많이 오른 업종은 ${top.sector}(${signed(top.change)}), 가장 많이 내린 업종은 ${bottom.sector}(${signed(bottom.change)})입니다.`);
  }
  const macro = [];
  if (fx && Number.isFinite(fx.rate)) macro.push(`원/달러 ${fmt(fx.rate, 1)}원`);
  if (rates?.latest && Number.isFinite(rates.latest.y10)) {
    const bp = rates.previous && Number.isFinite(rates.previous.y10) ? Math.round((rates.latest.y10 - rates.previous.y10) * 100) : null;
    macro.push(`미 국채 10년 ${rates.latest.y10.toFixed(2)}%${bp === null ? '' : `(${bp > 0 ? '+' : ''}${bp}bp)`}`);
  }
  if (ok(wti)) macro.push(`WTI $${wti.price.toFixed(2)}(${signed(wti.change)})`);
  if (ok(gold)) macro.push(`금 ${fmt(gold.price, 0)}원/g(${signed(gold.change)})`);
  if (macro.length) lines.push(`${macro.join(', ')}입니다.`);
  return lines;
}
