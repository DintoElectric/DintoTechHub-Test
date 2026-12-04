// Verifies the Tech Hub sign-in cookie. Dependency-free: copy this one file into any
// other Dinto app that lives on the same parent domain (for example tally.dintoelectric.com).
//
// The app needs the SAME `SESSION_SECRET` value as the Tech Hub. The Hub must have
// `COOKIE_DOMAIN` set to the shared parent domain (for example `.dintoelectric.com`)
// so the browser sends the cookie to every subdomain.
//
// Returns { username, role, profile } or null.  role is 'admin' | 'user' | 'viewer'.
import crypto from 'node:crypto';

const COOKIE_NAME = 'dinto_hub_session';

export function getHubSession(request) {
  const secret = process.env.SESSION_SECRET;
  if (!secret) throw new Error('SESSION_SECRET env var is not set');
  const header = request.headers.get('cookie') || '';
  const raw = header.split(';').map((p) => p.trim()).find((p) => p.startsWith(`${COOKIE_NAME}=`));
  if (!raw) return null;
  const token = raw.slice(COOKIE_NAME.length + 1);
  const [encoded, signature] = token.split('.');
  if (!encoded || !signature) return null;
  const expected = crypto.createHmac('sha256', secret).update(encoded).digest('base64url');
  const a = Buffer.from(signature);
  const b = Buffer.from(expected);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
  let payload;
  try {
    payload = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8'));
  } catch {
    return null;
  }
  if (!payload.exp || Date.now() > payload.exp) return null;
  return { username: payload.username, role: payload.role, profile: payload.profile || '' };
}

// Optional: ask the Hub whether this person is still allowed in right now.
// getHubSession only checks the cookie, so a deleted account or a changed role keeps
// working in your app until the cookie expires (up to 7 days). Call this on sensitive
// actions to close that gap. `hubOrigin` is the Hub's address, for example
// https://hub.dintoelectric.com
export async function getFreshHubSession(request, hubOrigin) {
  const local = getHubSession(request);
  if (!local) return null;
  const res = await fetch(`${hubOrigin}/api/session`, {
    headers: { cookie: request.headers.get('cookie') || '' },
    signal: AbortSignal.timeout(5000),
  });
  if (!res.ok) return null;
  const { user } = await res.json();
  return user || null;
}
