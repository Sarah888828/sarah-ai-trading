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
