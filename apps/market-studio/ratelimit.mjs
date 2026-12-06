// 나무 answers HTTP 429 / IGW42902 (호출 거래건수 초과) when the per-second limit is exceeded, for example while
// another process uses the same app key. Retry after 1, 2 and 4 seconds with the same token (the spec forbids
// re-issuing a token for 429), then return the last response so the caller reports it as before.
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
async function rateLimited(res) {
  if (res.status === 429) return true;
  return !res.ok && (await res.clone().text().catch(() => '')).includes('IGW42902');
}
export async function retryRateLimited(send, wait = sleep) {
  for (const delay of [1000, 2000, 4000]) {
    const res = await send();
    if (!(await rateLimited(res))) return res;
    await wait(delay);
  }
  return send();
}
// One request at a time, at least `gap` ms apart (350ms keeps under 나무's 5 per second). Three levels, served in order:
// 0 a person's request, 1 auto-refresh of the open panels, 2 background (the market tab's all-stock collection).
// `level` may also be the old boolean (true = background). `pace.counts(windowMs)` reports calls per level for checks.
export const LEVELS = ['person', 'auto', 'background'];
export function createPacer(gap = 350, wait = sleep, now = () => Date.now()) {
  const queues = [[], [], []];
  const done = []; // [time, level] of calls in the last 10 minutes
  const total = [0, 0, 0];
  let running = false, nextAt = 0;
  async function drain() {
    running = true;
    for (let job; (job = queues[0].shift() || queues[1].shift() || queues[2].shift());) {
      const ms = nextAt - now();
      if (ms > 0) await wait(ms);
      nextAt = now() + gap;
      done.push([now(), job.level]); total[job.level]++;
      while (done.length && done[0][0] < now() - 600000) done.shift();
      await Promise.resolve().then(job.fn).then(job.resolve, job.reject);
    }
    running = false;
  }
  const pace = (fn, level = 0) => new Promise((resolve, reject) => {
    const l = level === true ? 2 : level === false ? 0 : Math.min(2, Math.max(0, Number(level) || 0));
    queues[l].push({fn, resolve, reject, level: l});
    if (!running) drain();
  });
  pace.counts = (windowMs = 60000) => {
    const since = now() - windowMs, recent = [0, 0, 0];
    for (const [at, l] of done) if (at >= since) recent[l]++;
    return {windowMs, recent: Object.fromEntries(LEVELS.map((n, i) => [n, recent[i]])), total: Object.fromEntries(LEVELS.map((n, i) => [n, total[i]])), waiting: Object.fromEntries(LEVELS.map((n, i) => [n, queues[i].length]))};
  };
  return pace;
}
