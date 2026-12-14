// 전략 연구소: 조건 조합 전략을 유전 알고리즘으로 만들고, 쉬운 검사부터 견고성 거름망을 통과시킵니다.
// Pure apart from the optional `tick` (yield to the event loop) and `progress` callbacks. Every random draw comes from
// the seeded generator, so the same bars, settings and seed give the same result.
// Data split: 학습 | 검증 | 아웃오브샘플(OOS). Generation, selection and every robustness check before the last one get
// prepared series built from bars that END before the OOS starts, so OOS bars are not even in their memory.
import { BLOCKS, EXITS, prepare, evaluate, buyHoldRun, describe } from './backtest.mjs';

export const DEFAULTS = {
  seed: 1, population: 60, generations: 25, fitness: 'retDD', candidates: 30, template: '',
  split: {train: 0.6, val: 0.2}, minTrades: 8, tradesPerYear: 6, maxDD: 0.35, capital: 10_000_000,
  bhMetric: 'sharpe', bhMargin: 0, bhScope: 'inSample',
  mcRuns: 500, mcJitter: 0.005, mcCost: 0.004, perturbRuns: 60, perturbPass: 0.7, wfRuns: 5, wfOos: 0.2, wfPass: 0.6, peerPass: 0.6, peerRule: 'profit',
};
// 단순 보유 비교 지표. off = 그 단계를 건너뜀.
export const BH_METRICS = {sharpe: '샤프', retDD: '낙폭 대비 수익', off: '비교 안 함'};
export const FITNESS = {retDD: '낙폭 대비 수익', net: '순이익', sharpe: '샤프', pf: '수익팩터'};
// 전략 종류: '' = 조건 조합(유전 알고리즘), otherwise one 볼린저 template whose numbers alone are searched.
export const TEMPLATES = {bbSqueeze: '볼린저 스퀴즈 돌파', bbTrend: '볼린저 추세 추종(%b·MFI)', bbW: '볼린저 W 바닥'};
export const STAGES = ['생성', '후보', '기본 기준', '단순 보유 비교', '몬테카를로 부트스트랩', '몬테카를로 파라미터·비용', '워크포워드', '다른 종목', '아웃오브샘플'];

// Settings from the screen, clamped so a typo cannot start a run that takes minutes. Unknown keys are dropped.
export function cleanSettings(input = {}) {
  const num = (v, lo, hi, d, int = false) => { const n = Number(v); if (!Number.isFinite(n)) return d; const c = Math.min(hi, Math.max(lo, n)); return int ? Math.round(c) : c; };
  const d = DEFAULTS, train = num(input.split?.train, 0.3, 0.8, d.split.train), val = num(input.split?.val, 0.1, 0.4, d.split.val);
  return {
    seed: num(input.seed, 1, 2 ** 31 - 1, d.seed, true), population: num(input.population, 10, 300, d.population, true), generations: num(input.generations, 2, 100, d.generations, true),
    fitness: Object.hasOwn(FITNESS, input.fitness) ? input.fitness : d.fitness, template: Object.hasOwn(TEMPLATES, input.template) ? input.template : '', candidates: num(input.candidates, 1, 100, d.candidates, true),
    split: train + val <= 0.9 ? {train, val} : d.split, minTrades: num(input.minTrades, 1, 100, d.minTrades, true), tradesPerYear: num(input.tradesPerYear, 0, 50, d.tradesPerYear), maxDD: num(input.maxDD, 0.05, 0.9, d.maxDD),
    bhMetric: Object.hasOwn(BH_METRICS, input.bhMetric) ? input.bhMetric : d.bhMetric, bhMargin: num(input.bhMargin, -5, 5, d.bhMargin), bhScope: input.bhScope === 'each' ? 'each' : d.bhScope,
    capital: num(input.capital, 1e6, 1e10, d.capital, true), mcRuns: num(input.mcRuns, 50, 2000, d.mcRuns, true), mcJitter: num(input.mcJitter, 0, 0.05, d.mcJitter), mcCost: num(input.mcCost, 0, 0.05, d.mcCost),
    perturbRuns: num(input.perturbRuns, 10, 500, d.perturbRuns, true), perturbPass: num(input.perturbPass, 0.3, 1, d.perturbPass),
    wfRuns: num(input.wfRuns, 2, 12, d.wfRuns, true), wfOos: num(input.wfOos, 0.1, 0.5, d.wfOos), wfPass: num(input.wfPass, 0.3, 1, d.wfPass), peerPass: num(input.peerPass, 0, 1, d.peerPass), peerRule: input.peerRule === 'beatBh' ? 'beatBh' : d.peerRule,
  };
}

// mulberry32: small, fast, seedable.
export function rng(seed) {
  let a = (Number(seed) >>> 0) || 1;
  const next = () => { a = (a + 0x6D2B79F5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  next.int = n => Math.floor(next() * n);
  next.pick = list => list[next.int(list.length)];
  return next;
}

// ---------- genome ----------
const TYPES = Object.keys(BLOCKS).filter(t => !BLOCKS[t].template);
function randomBlock(r, type = r.pick(TYPES)) {
  const def = BLOCKS[type];
  for (;;) {
    const b = {type};
    for (const [k, list] of Object.entries(def.params)) b[k] = r.pick(list);
    if (!def.valid || def.valid(b)) return b;
  }
}
// Canonical form: entries sorted by type, one block per type, at least one exit, 반대 신호 only when a block has one.
export function normalize(s) {
  const entries = [...new Map(s.entries.map(b => [b.type, b])).values()].sort((a, b) => a.type.localeCompare(b.type)).slice(0, 3);
  const out = {entries, stop: s.stop ?? null, target: s.target ?? null, hold: s.hold ?? null, opposite: Boolean(s.opposite && entries.some(b => BLOCKS[b.type].exit))};
  if (!out.stop && !out.target && !out.hold && !out.opposite) out.hold = EXITS.hold[2];
  return out;
}
export const keyOf = s => JSON.stringify(normalize(s));
// A template strategy: that one block, leaving on its own 반대 신호 only.
const templateOf = b => normalize({entries: [b], stop: null, target: null, hold: null, opposite: true});
export function randomStrategy(r, template = '') {
  if (template) return templateOf(randomBlock(r, template));
  const n = 1 + r.int(3), entries = [];
  while (entries.length < n) { const b = randomBlock(r); if (!entries.some(e => e.type === b.type)) entries.push(b); }
  return normalize({entries, stop: r() < 0.6 ? r.pick(EXITS.stop) : null, target: r() < 0.5 ? r.pick(EXITS.target) : null, hold: r() < 0.5 ? r.pick(EXITS.hold) : null, opposite: r() < 0.5});
}
function crossover(r, a, b) {
  const pool = [...a.entries, ...b.entries], n = 1 + r.int(Math.min(3, pool.length)), entries = [];
  for (const blk of pool.map(x => [r(), x]).sort((x, y) => x[0] - y[0]).map(x => x[1])) if (entries.length < n && !entries.some(e => e.type === blk.type)) entries.push(blk);
  const pickFrom = k => (r() < 0.5 ? a : b)[k];
  return normalize({entries, stop: pickFrom('stop'), target: pickFrom('target'), hold: pickFrom('hold'), opposite: pickFrom('opposite')});
}
const neighbor = (r, list, v) => { const i = Math.max(0, list.indexOf(v)), j = Math.max(0, Math.min(list.length - 1, i + (r() < 0.5 ? -1 : 1))); return list[j]; };
function mutate(r, s, template = '') {
  const out = {...s, entries: s.entries.map(b => ({...b}))}, roll = template ? 0 : r();
  if (roll < 0.4) { // one parameter of one block
    const b = r.pick(out.entries), def = BLOCKS[b.type], k = r.pick(Object.keys(def.params)), old = b[k];
    b[k] = r.pick(def.params[k]);
    if (def.valid && !def.valid(b)) b[k] = old;
  } else if (roll < 0.55 && out.entries.length < 3) out.entries.push(randomBlock(r));
  else if (roll < 0.65 && out.entries.length > 1) out.entries.splice(r.int(out.entries.length), 1);
  else if (roll < 0.75) out.entries[r.int(out.entries.length)] = randomBlock(r);
  else { // one exit rule
    const k = r.pick(['stop', 'target', 'hold', 'opposite']);
    out[k] = k === 'opposite' ? !out[k] : out[k] && r() < 0.3 ? null : r.pick(EXITS[k]);
  }
  return normalize(out);
}
// Small moves for robustness checks: each number shifts to a neighbouring allowed value with probability p.
// The structure (blocks and which exits are used) stays.
export function perturb(r, s, p = 0.5) {
  const entries = s.entries.map(b => {
    const def = BLOCKS[b.type], nb = {...b};
    for (const [k, list] of Object.entries(def.params)) if (typeof list[0] === 'number' && r() < p) { const old = nb[k]; nb[k] = neighbor(r, list, nb[k]); if (def.valid && !def.valid(nb)) nb[k] = old; }
    return nb;
  });
  const exit = k => s[k] && r() < p ? neighbor(r, EXITS[k], s[k]) : s[k];
  return normalize({entries, stop: exit('stop'), target: exit('target'), hold: exit('hold'), opposite: s.opposite});
}

// ---------- fitness ----------
export function fitness(m, criterion, minTrades) {
  if (m.trades < minTrades) return -1e9 + m.trades; // too few trades: ranked below any real result
  return m[criterion] ?? m.retDD;
}

// ---------- 구간 ----------
// Index ranges over n bars: 학습 [0, a), 검증 [a, b), OOS [b, n).
export function splitRanges(n, {train, val}) {
  const a = Math.round(n * train), b = Math.round(n * (train + val));
  if (a < 120 || b - a < 40 || n - b < 40) throw new Error(`일봉이 부족합니다(${n}봉). 학습 120봉, 검증·아웃오브샘플 각 40봉 이상이 필요합니다.`);
  return {train: [0, a - 1], val: [a, b - 1], oos: [b, n - 1]};
}

// ---------- 유전 알고리즘 ----------
// Tournament selection (3), 2 elites, crossover then mutation. `seen` dedupes so each distinct strategy runs once.
export async function evolve(ctxs, range, o, r, {tick = async () => {}, progress = () => {}} = {}) {
  const seen = new Map();
  const score = s => {
    const k = keyOf(s);
    if (!seen.has(k)) { const m = evaluate(ctxs, s, {from: range[0], to: range[1], capital: o.capital}).metrics; seen.set(k, {s, m, fit: fitness(m, o.fitness, o.minTrades)}); }
    return seen.get(k);
  };
  let pop = Array.from({length: o.population}, () => score(randomStrategy(r, o.template)));
  const best = [];
  for (let g = 0; g < o.generations; g++) {
    pop.sort((a, b) => b.fit - a.fit);
    best.push(pop[0].fit);
    progress({stage: '생성', generation: g + 1, generations: o.generations, best: pop[0].fit, evaluated: seen.size});
    await tick();
    if (g === o.generations - 1) break;
    const pickOne = () => { let w = null; for (let t = 0; t < 3; t++) { const c = pop[r.int(pop.length)]; if (!w || c.fit > w.fit) w = c; } return w.s; };
    const next = pop.slice(0, 2);
    while (next.length < o.population) {
      let child = r() < 0.7 ? crossover(r, pickOne(), pickOne()) : pickOne();
      if (r() < 0.6) child = mutate(r, child, o.template);
      next.push(score(child));
    }
    pop = next;
  }
  return {all: [...seen.values()], best};
}

// ---------- 견고성 검사 ----------
const quantile = (xs, q) => { const s = [...xs].sort((a, b) => a - b); return s[Math.min(s.length - 1, Math.max(0, Math.floor(q * (s.length - 1))))]; };

// Bootstrap: each run draws as many trades as there were, with replacement, so some repeat and some are left out.
// Each drawn trade's entry and exit prices move by up to ±jitter and it pays an extra cost between 0 and `cost`.
// Runs compound the trade returns (weight = each symbol's share of capital in a basket). Only reordering trades
// cannot change the final result, so the 1단계 shuffle filtered almost nothing; resampling does, and few trades widen
// the range, so a strategy with a handful of lucky trades fails here.
export function monteCarloTrades(trades, r, runs, {jitter = 0, cost = 0, weight = 1} = {}) {
  const rets = [], dds = [];
  for (let k = 0; k < runs; k++) {
    let eq = 1, peak = 1, dd = 0;
    for (let j = 0; j < trades.length; j++) {
      const t = trades[r.int(trades.length)], entry = 1 + (2 * r() - 1) * jitter, exit = 1 + (2 * r() - 1) * jitter;
      eq *= 1 + weight * ((1 + t.ret) * exit / entry * (1 - r() * cost) - 1);
      peak = Math.max(peak, eq); dd = Math.max(dd, (peak - eq) / peak);
    }
    rets.push(eq - 1); dds.push(dd);
  }
  return {ret5: quantile(rets, 0.05), retMedian: quantile(rets, 0.5), dd95: quantile(dds, 0.95), runs};
}

// Parameters nudged and costs raised (수수료 1~2배, 슬리피지 1~3배); share of runs that still make money.
export function monteCarloParams(ctxs, s, range, o, r) {
  let wins = 0; const nets = [];
  for (let k = 0; k < o.perturbRuns; k++) {
    const feeX = 1 + r(), slipX = 1 + 2 * r();
    const alt = ctxs.map(c => ({...c, costs: {...c.costs, fee: c.costs.fee * feeX, slip: c.costs.slip * slipX}}));
    const m = evaluate(alt, perturb(r, s), {from: range[0], to: range[1], capital: o.capital}).metrics;
    nets.push(m.net); if (m.net > 0) wins++;
  }
  return {share: wins / o.perturbRuns, netMedian: quantile(nets, 0.5), runs: o.perturbRuns};
}

// Rolling walk-forward inside 학습+검증: `runs` windows whose out-of-sample parts (wfOos of each window) tile the end.
// Each window re-optimizes the numbers (same blocks and exits; the original plus 24 nudged variants) on its in-sample
// part, then trades the next part untouched.
export function walkForward(ctxs, s, range, o, r) {
  const len = range[1] - range[0] + 1, win = Math.floor(len / (o.wfOos * o.wfRuns + 1 - o.wfOos));
  const os = Math.floor(win * o.wfOos), is = win - os, windows = [];
  if (os < 20 || is < 60) return {windows, ok: false, reason: '구간이 짧아 워크포워드를 나눌 수 없음'};
  const minTrades = Math.max(2, Math.round(o.minTrades * is / len));
  for (let k = 0; k < o.wfRuns; k++) {
    const isFrom = range[0] + k * os, isTo = isFrom + is - 1, osTo = Math.min(range[1], isTo + os);
    let pick = null;
    for (const v of [s, ...Array.from({length: 24}, () => perturb(r, s, 0.6))]) {
      const m = evaluate(ctxs, v, {from: isFrom, to: isTo, capital: o.capital}).metrics, f = fitness(m, o.fitness, minTrades);
      if (!pick || f > pick.f) pick = {v, f, m};
    }
    const out = evaluate(ctxs, pick.v, {from: isTo + 1, to: osTo, capital: o.capital}).metrics;
    windows.push({from: ctxs[0].bars[isTo + 1].date, to: ctxs[0].bars[osTo].date, net: out.net, netPct: out.netPct, trades: out.trades, isNetPct: pick.m.netPct, isDays: is, osDays: osTo - isTo});
  }
  const good = windows.filter(w => w.net > 0).length, total = windows.reduce((a, w) => a + w.net, 0);
  // Walk-forward efficiency: annualized out-of-sample return ÷ annualized in-sample return.
  const ann = (pct, days) => pct * 252 / days, isAnn = windows.reduce((a, w) => a + ann(w.isNetPct, w.isDays), 0) / windows.length;
  const osAnn = windows.reduce((a, w) => a + ann(w.netPct, w.osDays), 0) / windows.length;
  return {windows, good, total, wfe: isAnn > 0 ? osAnn / isAnn : null, ok: good / windows.length >= o.wfPass && total > 0};
}

// Entries a block labelled (e.g. 헤드페이크 for 스퀴즈 돌파), over the whole period: {tags: {label: {trades, wins}}}.
function tagCount(trades) {
  const tags = {};
  for (const t of trades) if (t.tag) { const x = tags[t.tag] ??= {trades: 0, wins: 0}; x.trades++; if (t.pnl > 0) x.wins++; }
  return Object.keys(tags).length ? {tags} : {};
}
const shrink = (equity, n = 260) => { const step = Math.max(1, Math.ceil(equity.length / n)); return equity.filter((_, i) => i % step === 0 || i === equity.length - 1).map(e => ({date: e.date, value: Math.round(e.value)})); };
const roundM = m => Object.fromEntries(Object.entries(m).map(([k, v]) => [k, Number.isFinite(v) ? +v.toFixed(4) : v]));

// Trades a segment must have: `perYear` per 252 bars (0 turns the length rule off), never fewer than `floor`.
export const tradesNeeded = (days, perYear, floor) => Math.max(floor, Math.round(perYear * days / 252));

// ---------- 전체 실행 ----------
// series: [{code, name, kind, bars, costs}] (aligned dates). peers: other symbols [{code, name, bars, costs}] the
// strategies are also run on (before the OOS start date only). Returns the funnel, survivors and, if none, why.
export async function runLab(series, settings = {}, {tick = async () => {}, progress = () => {}, peers = []} = {}) {
  const o = {...DEFAULTS, ...settings, split: {...DEFAULTS.split, ...settings.split}};
  const r = rng(o.seed), n = series[0].bars.length, R = splitRanges(n, o.split);
  const days = rg => rg[1] - rg[0] + 1;
  const need = {train: tradesNeeded(days(R.train), o.tradesPerYear, o.minTrades), val: tradesNeeded(days(R.val), o.tradesPerYear, 1), oos: tradesNeeded(days(R.oos), o.tradesPerYear, 2)};
  const oT = {...o, minTrades: need.train}; // generation and walk-forward rank by the length-based minimum
  const dates = rg => ({from: series[0].bars[rg[0]].date, to: series[0].bars[rg[1]].date, days: rg[1] - rg[0] + 1});
  // In-sample world: bars before the OOS only.
  const inCtx = series.map(x => prepare(x.bars.slice(0, R.oos[0]), {code: x.code, costs: x.costs}));
  const fullCtx = () => series.map(x => prepare(x.bars, {code: x.code, costs: x.costs}));
  const inRange = [0, R.val[1]];
  const bhOf = (ctxs, rg) => roundM(buyHoldRun(ctxs, {from: rg[0], to: rg[1], capital: o.capital}).metrics);
  const bh = {train: bhOf(inCtx, R.train), val: bhOf(inCtx, R.val), inSample: bhOf(inCtx, inRange)};
  // Peers: same calendar as the in-sample part (from the first bar's date to the day before the OOS starts).
  const inFrom = series[0].bars[0].date, oosStart = series[0].bars[R.oos[0]].date;
  const peerCtx = peers.filter(p => !series.some(x => x.code === p.code)).map(p => prepare(p.bars.filter(b => b.date >= inFrom && b.date < oosStart), {code: p.code, name: p.name, costs: p.costs})).filter(p => p.bars.length >= 120);
  const peerBh = peerCtx.map(p => bhOf([p], [0, p.bars.length - 1]));

  const gen = await evolve(inCtx, R.train, oT, r, {tick, progress});
  const ranked = gen.all.filter(x => x.fit > -1e8).sort((a, b) => b.fit - a.fit);
  // A converged population is mostly near-copies; candidates keep at most 2 per entry rule and skip any whose
  // training result (trades, profit) is identical to one already picked, so the filter tests different ideas.
  const perRule = new Map(), results = new Set(), picks = [];
  for (const x of ranked) {
    if (picks.length >= o.candidates) break;
    const rule = JSON.stringify(x.s.entries), res = `${x.m.trades}:${Math.round(x.m.net)}`;
    if ((perRule.get(rule) || 0) >= 2 || results.has(res)) continue;
    perRule.set(rule, (perRule.get(rule) || 0) + 1); results.add(res); picks.push(x);
  }
  let alive = picks.map(x => ({s: x.s, train: x.m, fit: x.fit}));
  const funnel = [{stage: '생성', count: gen.all.length, note: `${o.generations}세대 × ${o.population}개, 중복 제외`}, {stage: '후보', count: alive.length, note: `학습 구간 거래 ${need.train}회 이상 중 적합도 상위 ${o.candidates}개(같은 진입 규칙은 2개까지, 같은 결과는 하나만)`}];
  const dropped = [];
  const stage = async (name, check) => {
    const keep = [], reasons = {};
    for (const [i, c] of alive.entries()) {
      progress({stage: name, done: i, total: alive.length});
      const why = check(c);
      if (why) { reasons[why] = (reasons[why] || 0) + 1; dropped.push({c, stage: name, why}); } else keep.push(c);
      if (i % 3 === 2) await tick();
    }
    funnel.push({stage: name, count: keep.length, reasons});
    alive = keep;
  };
  const skip = (name, note) => funnel.push({stage: name, count: alive.length, note});
  const bhName = BH_METRICS[o.bhMetric], margin = o.bhMargin ? `+${o.bhMargin}` : '';
  const beatsBh = (m, b) => m[o.bhMetric] - b[o.bhMetric] >= o.bhMargin;

  await stage('기본 기준', c => {
    c.val = evaluate(inCtx, c.s, {from: R.val[0], to: R.val[1], capital: o.capital}).metrics;
    if (c.train.trades < need.train) return `학습 구간 거래 ${need.train}회 미만`;
    if (c.train.net <= 0) return '학습 구간 손실';
    if (c.train.ddPct > o.maxDD) return `학습 구간 최대 낙폭 ${Math.round(o.maxDD * 100)}% 초과`;
    if (c.val.trades < need.val) return need.val > 1 ? `검증 구간 거래 ${need.val}회 미만` : '검증 구간 거래 없음';
    if (c.val.net <= 0) return '검증 구간 손실';
    return null;
  });
  for (const c of alive) { c.isRun = evaluate(inCtx, c.s, {from: inRange[0], to: inRange[1], capital: o.capital}); c.inSample = c.isRun.metrics; }
  if (o.bhMetric === 'off') skip('단순 보유 비교', '비교 안 함(건너뜀)');
  else await stage('단순 보유 비교', c => {
    const segs = o.bhScope === 'each' ? [['학습', c.train, bh.train], ['검증', c.val, bh.val]] : [['학습+검증', c.inSample, bh.inSample]];
    const miss = segs.find(([, m, b]) => !beatsBh(m, b));
    return miss ? `${miss[0]} ${bhName}가 단순 보유${margin}에 못 미침` : null;
  });
  await stage('몬테카를로 부트스트랩', c => {
    const mc = monteCarloTrades(c.isRun.trades, r, o.mcRuns, {jitter: o.mcJitter, cost: o.mcCost, weight: 1 / inCtx.length});
    c.mc = roundM(mc);
    if (mc.ret5 <= 0) return '95% 하한 수익이 0 이하';
    if (mc.dd95 > o.maxDD) return `95% 상한 최대 낙폭 ${Math.round(o.maxDD * 100)}% 초과`;
    return null;
  });
  await stage('몬테카를로 파라미터·비용', c => {
    c.perturb = monteCarloParams(inCtx, c.s, inRange, o, r);
    return c.perturb.share < o.perturbPass ? `흔든 ${o.perturbRuns}회 중 수익 ${Math.round(o.perturbPass * 100)}% 미만` : null;
  });
  await stage('워크포워드', c => {
    c.wf = walkForward(inCtx, c.s, inRange, oT, r);
    if (!c.wf.windows.length) return c.wf.reason;
    if (c.wf.total <= 0) return '워크포워드 OOS 합계 손실';
    return c.wf.ok ? null : `워크포워드 수익 구간 ${Math.round(o.wfPass * 100)}% 미만`;
  });
  if (!peerCtx.length) skip('다른 종목', '비교 종목 없음(건너뜀)');
  else await stage('다른 종목', c => {
    c.peers = peerCtx.map((p, i) => {
      const m = evaluate([p], c.s, {from: 0, to: p.bars.length - 1, capital: o.capital}).metrics, b = peerBh[i];
      // A peer counts when the strategy made money there (peerRule beatBh: and beat holding it).
      const ok = m.net > 0 && (o.peerRule !== 'beatBh' || o.bhMetric === 'off' || beatsBh(m, b));
      return {code: p.code, name: p.name, ok, netPct: +m.netPct.toFixed(4), trades: m.trades, sharpe: +m.sharpe.toFixed(2), retDD: +m.retDD.toFixed(2), bh: {netPct: b.netPct, sharpe: +b.sharpe.toFixed(2), retDD: +b.retDD.toFixed(2)}};
    });
    const good = c.peers.filter(x => x.ok).length;
    return good / c.peers.length >= o.peerPass ? null : `다른 종목 ${c.peers.length}개 중 ${o.peerRule === 'beatBh' && o.bhMetric !== 'off' ? '단순 보유보다 나음' : '수익'} ${Math.round(o.peerPass * 100)}% 미만`;
  });
  // Only now are OOS bars prepared and traded, with the parameters fixed above.
  const outCtx = alive.length ? fullCtx() : null;
  if (outCtx) bh.oos = bhOf(outCtx, R.oos);
  await stage('아웃오브샘플', c => {
    c.oos = evaluate(outCtx, c.s, {from: R.oos[0], to: R.oos[1], capital: o.capital}).metrics;
    if (c.oos.trades === 0) return '아웃오브샘플 거래 없음';
    if (c.oos.trades < need.oos) return `아웃오브샘플 거래 ${need.oos}회 미만(판단 불가)`;
    if (c.oos.net <= 0) return '아웃오브샘플 손실';
    if (c.oos.ddPct > o.maxDD) return `아웃오브샘플 최대 낙폭 ${Math.round(o.maxDD * 100)}% 초과`;
    if (o.bhMetric !== 'off' && !beatsBh(c.oos, bh.oos)) return `아웃오브샘플 ${bhName}가 단순 보유${margin}에 못 미침`;
    return null;
  });
  bh.oos ??= bhOf(fullCtx(), R.oos); // display only, after every decision

  const card = (c, extra = {}) => {
    const ctx = outCtx || fullCtx(), run = evaluate(ctx, c.s, {from: 0, to: n - 1, capital: o.capital});
    return {strategy: c.s, rule: describe(c.s), train: roundM(c.train), val: c.val && roundM(c.val), oos: c.oos && roundM(c.oos), all: roundM(run.metrics),
      mc: c.mc, perturb: c.perturb, peers: c.peers, wf: c.wf && {good: c.wf.good, total: Math.round(c.wf.total || 0), wfe: c.wf.wfe === null || c.wf.wfe === undefined ? null : +c.wf.wfe.toFixed(2), windows: c.wf.windows},
      equity: shrink(run.equity), trades: run.trades.slice(-30), ...tagCount(run.trades), ...extra};
  };
  const passed = alive.map(c => card(c));
  // None passed: say where they fell, and show the one that went furthest (marked as eliminated).
  let why = null;
  if (!passed.length) {
    const last = [...funnel].reverse().find(f => f.reasons && Object.keys(f.reasons).length);
    const order = s => STAGES.indexOf(s);
    const furthest = dropped.sort((a, b) => order(b.stage) - order(a.stage) || b.c.fit - a.c.fit)[0];
    why = {
      summary: !ranked.length ? `학습 구간에서 거래 ${need.train}회 이상인 전략을 찾지 못했습니다. 최소 거래 수·연간 거래 수를 낮추거나 기간·종목을 바꿔 보세요.`
        : !last ? '후보가 남지 않았습니다.' : `${last.stage} 단계에서 남은 후보가 모두 떨어졌습니다. 가장 많은 이유: ${Object.entries(last.reasons).sort((a, b) => b[1] - a[1]).map(([k, v]) => `${k} ${v}개`).join(', ')}.`,
      nearest: furthest ? card(furthest.c, {droppedAt: furthest.stage, droppedWhy: furthest.why}) : null,
    };
  }
  progress({stage: '완료'});
  return {
    settings: o, codes: series.map(x => x.code), names: series.map(x => x.name),
    ranges: {train: dates(R.train), val: dates(R.val), oos: dates(R.oos)}, costs: series.map(x => ({code: x.code, ...x.costs})),
    funnel, passed, why, generationBest: gen.best.map(v => v > -1e8 ? +v.toFixed(4) : null), need,
    // 단순 보유: same symbols, same costs, bought at each segment's first open and sold at its last close.
    buyHold: bh, peers: peerCtx.map(p => ({code: p.code, name: p.name})),
  };
}
