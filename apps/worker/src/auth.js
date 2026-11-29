// Timing-safe check of `Authorization: Bearer <secret>`. False when the secret is unset.
// Shared with apps/store (market-studio-store), which imports this file.
export function bearerMatches(request, secret) {
  if (!secret) return false;
  const enc = new TextEncoder();
  const got = enc.encode(request.headers.get('Authorization') || '');
  const want = enc.encode(`Bearer ${secret}`);
  return got.byteLength === want.byteLength && crypto.subtle.timingSafeEqual(got, want);
}

// Write APIs need `Authorization: Bearer <API_TOKEN>`. Without API_TOKEN, writes stay disabled.
export const isAuthorized = (request, env) => bearerMatches(request, env.API_TOKEN);
