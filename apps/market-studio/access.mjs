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
