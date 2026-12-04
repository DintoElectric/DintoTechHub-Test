import { hubStore } from './lib/store.js';
import { clearSessionCookie, getSession, jsonResponse } from './lib/auth.js';
import { getFreshSession } from './lib/users.js';

// Who is signed in right now? Used by the front end on every page load.
// Other Dinto apps on the same domain can also call this to learn the current user.
export default async (req) => {
  if (req.method !== 'GET') return jsonResponse({ error: 'Method not allowed' }, { status: 405 });
  const hadCookie = !!getSession(req);
  const session = await getFreshSession(req, hubStore());
  if (!session) {
    // A valid cookie for an account that no longer exists is cleared.
    return jsonResponse({ user: null }, hadCookie ? { headers: { 'Set-Cookie': clearSessionCookie() } } : {});
  }
  return jsonResponse({ user: { username: session.username, role: session.role, profile: session.profile } });
};

export const config = { path: '/api/session' };
