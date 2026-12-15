// Who may open Market Studio. The server listens on 127.0.0.1 only; `tailscale serve` forwards tailnet
// requests to it with Host = this PC's ts.net name, X-Forwarded-For and a Tailscale-User-Login header.
// Direct loopback requests pass as before. Anything that came through the proxy (or uses the ts.net Host)
// passes only for the one allowed login, even if the proxy were to rewrite Host to 127.0.0.1. Otherwise 403.
export function accessAllowed(headers, {port, tsHost, allowedLogin}) {
  const host = headers.host || '';
  const loopback = host === `127.0.0.1:${port}` || host === `localhost:${port}`;
  const proxied = headers['x-forwarded-for'] !== undefined || headers['tailscale-user-login'] !== undefined;
  if (loopback && !proxied) return true;
  if (!tsHost || !allowedLogin || !(loopback || host === tsHost)) return false;
  return String(headers['tailscale-user-login'] || '').trim().toLowerCase() === allowedLogin.trim().toLowerCase();
}

// The page's own origin, for the same-origin check on POST /api/setup (tailscale serve is HTTPS).
export const ownOrigin = (host, tsHost) => tsHost && host === tsHost ? `https://${host}` : `http://${host}`;

// GET routes that do more than read: they call 나무·키움·OpenDART (rate quota), start long jobs, or write snapshot,
// history or store rows. A page on another origin must not be able to fire them with an <img> or a no-cors fetch.
export const SIDE_EFFECT_GETS = new Set(['/api/snap', '/api/portfolio', '/api/research/export-momentum', '/api/research/bars', '/api/replay-bars']);

// Browsers send Sec-Fetch-Site: only same-origin (our own page) or none (typed in the address bar) pass.
// With no Sec-Fetch-Site (a browser without Fetch Metadata, or a local script): an Origin header must be our own,
// and with no Origin either, the request needs x-market-studio: 1. A cross-origin page cannot add that header
// without a CORS preflight, which this server never approves; local scripts (update-research-prices.mjs) send it.
export function sideEffectGetAllowed(headers, origin) {
  const site = headers['sec-fetch-site'];
  if (site !== undefined) return site === 'same-origin' || site === 'none';
  if (headers.origin !== undefined) return headers.origin === origin;
  return headers['x-market-studio'] === '1';
}
