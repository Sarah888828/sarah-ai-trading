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
// One request at a time, at least `gap` ms apart (350ms keeps under 나무's 5 per second). Requests a person made go
// before background ones (the market tab's all-stock collection), so a balance lookup does not wait behind it.
export function createPacer(gap = 350, wait = sleep, now = () => Date.now()) {
  const queues = [[], []]; // [person, background]
  let running = false, nextAt = 0;
  async function drain() {
    running = true;
    for (let job; (job = queues[0].shift() || queues[1].shift());) {
      const ms = nextAt - now();
      if (ms > 0) await wait(ms);
      nextAt = now() + gap;
      await Promise.resolve().then(job.fn).then(job.resolve, job.reject);
    }
    running = false;
  }
  return (fn, background = false) => new Promise((resolve, reject) => {
    queues[background ? 1 : 0].push({fn, resolve, reject});
    if (!running) drain();
  });
}
