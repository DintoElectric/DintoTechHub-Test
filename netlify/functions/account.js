import { hubStore } from './lib/store.js';
import { hashPassword, verifyPassword, jsonResponse } from './lib/auth.js';
import { loadUsers, saveUsers, findUser, getFreshSession } from './lib/users.js';

// Lets a signed-in person change their own password.
export default async (req) => {
  if (req.method !== 'POST') return jsonResponse({ error: 'Method not allowed' }, { status: 405 });
  const store = hubStore();
  const session = await getFreshSession(req, store);
  if (!session) return jsonResponse({ error: 'Sign in required' }, { status: 401 });
  if (session.root) {
    return jsonResponse({ error: 'The root admin password is set in the Netlify environment variables (ADMIN_PASSWORD).' }, { status: 400 });
  }

  const body = await req.json().catch(() => ({}));
  const next = String(body.newPassword || '');
  if (next.length < 8) return jsonResponse({ error: 'New password must be at least 8 characters' }, { status: 400 });

  const users = await loadUsers(store);
  const u = findUser(users, session.username);
  if (!u || !verifyPassword(String(body.currentPassword || ''), u.passwordHash)) {
    return jsonResponse({ error: 'Current password is not correct' }, { status: 400 });
  }
  u.passwordHash = hashPassword(next);
  await saveUsers(store, users);
  return jsonResponse({ ok: true });
};

export const config = { path: '/api/account' };
