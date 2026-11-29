// Write APIs need `Authorization: Bearer <API_TOKEN>`. Without API_TOKEN, writes stay disabled.
export function isAuthorized(request, env) {
  if (!env.API_TOKEN) return false;
  const enc = new TextEncoder();
  const got = enc.encode(request.headers.get('Authorization') || '');
  const want = enc.encode(`Bearer ${env.API_TOKEN}`);
  return got.byteLength === want.byteLength && crypto.subtle.timingSafeEqual(got, want);
}
