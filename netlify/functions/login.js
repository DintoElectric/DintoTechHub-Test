import { hubStore } from './lib/store.js';
import { verifyPassword, timingSafeStringEqual, createSessionCookie, jsonResponse } from './lib/auth.js';
import { loadUsers, findUser } from './lib/users.js';

export default async (req) => {
  if (req.method !== 'POST') return jsonResponse({ error: 'Method not allowed' }, { status: 405 });

  const body = await req.json().catch(() => ({}));
  const { username, password } = body;
  if (!username || !password) {
    return jsonResponse({ error: 'Username and password required' }, { status: 400 });
  }

  // The root admin is set in Netlify environment variables, so you can never be locked out.
  const adminUser = process.env.ADMIN_USERNAME;
  const adminPass = process.env.ADMIN_PASSWORD;
  if (adminUser && adminPass && String(username).toLowerCase() === adminUser.toLowerCase() && timingSafeStringEqual(password, adminPass)) {
    const user = { username: adminUser, role: 'admin', profile: 'Administrator' };
    return jsonResponse({ user }, { headers: { 'Set-Cookie': createSessionCookie(user) } });
  }

  const store = hubStore();
  const users = await loadUsers(store);
  const found = findUser(users, username);
  if (found && verifyPassword(password, found.passwordHash)) {
    const user = { username: found.username, role: found.role, profile: found.profile || '' };
    return jsonResponse({ user }, { headers: { 'Set-Cookie': createSessionCookie(user) } });
  }

  return jsonResponse({ error: 'Invalid username or password' }, { status: 401 });
};

export const config = { path: '/api/login' };
