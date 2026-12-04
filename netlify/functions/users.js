import { hubStore } from './lib/store.js';
import { hashPassword, jsonResponse } from './lib/auth.js';
import { loadUsers, saveUsers, publicUser, findUser, isRootAdmin, getFreshSession } from './lib/users.js';
import { ROLES } from '../../shared/catalog.js';

const clean = (v) => (typeof v === 'string' ? v.trim() : '');
const USERNAME_RE = /^[A-Za-z0-9._-]{2,40}$/;

// Hub accounts. These sign people in to the Hub and, once the other apps are pointed at the
// Hub's sign-in, to every Dinto app. Admin only.
export default async (req) => {
  const store = hubStore();
  const session = await getFreshSession(req, store);
  if (!session || session.role !== 'admin') {
    return jsonResponse({ error: 'Admin login required' }, { status: 403 });
  }

  const users = await loadUsers(store);
  const list = () => ({
    users: users.map(publicUser),
    rootAdmin: process.env.ADMIN_USERNAME || null,
  });

  if (req.method === 'GET') return jsonResponse(list());

  const body = await req.json().catch(() => ({}));

  if (req.method === 'POST') {
    const username = clean(body.username);
    const password = String(body.password || '');
    const role = ROLES.includes(body.role) ? body.role : 'user';
    if (!USERNAME_RE.test(username)) {
      return jsonResponse({ error: 'Username must be 2 to 40 letters, numbers, dots, dashes or underscores' }, { status: 400 });
    }
    if (password.length < 8) {
      return jsonResponse({ error: 'Password must be at least 8 characters' }, { status: 400 });
    }
    if (findUser(users, username) || isRootAdmin(username)) {
      return jsonResponse({ error: 'That username already exists' }, { status: 409 });
    }
    users.push({
      username,
      passwordHash: hashPassword(password),
      role,
      profile: clean(body.profile) || (role === 'viewer' ? 'Viewer' : ''),
      createdAt: new Date().toISOString(),
    });
    await saveUsers(store, users);
    return jsonResponse(list());
  }

  if (req.method === 'PUT') {
    const u = findUser(users, body.username);
    if (!u) return jsonResponse({ error: 'User not found' }, { status: 404 });
    if (body.role !== undefined) {
      if (!ROLES.includes(body.role)) return jsonResponse({ error: 'Unknown role' }, { status: 400 });
      u.role = body.role;
    }
    if (body.profile !== undefined) u.profile = clean(body.profile);
    if (body.password !== undefined) {
      if (String(body.password).length < 8) {
        return jsonResponse({ error: 'Password must be at least 8 characters' }, { status: 400 });
      }
      u.passwordHash = hashPassword(String(body.password));
    }
    await saveUsers(store, users);
    return jsonResponse(list());
  }

  if (req.method === 'DELETE') {
    if (!body.username) return jsonResponse({ error: 'username is required' }, { status: 400 });
    const next = users.filter((u) => u.username.toLowerCase() !== String(body.username).toLowerCase());
    await saveUsers(store, next);
    users.length = 0;
    users.push(...next);
    return jsonResponse(list());
  }

  return jsonResponse({ error: 'Method not allowed' }, { status: 405 });
};

export const config = { path: '/api/users' };
