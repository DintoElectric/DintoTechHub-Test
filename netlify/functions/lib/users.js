import { getSession } from './auth.js';

const KEY = 'users';

// Users live under "users". The previous hub kept viewer accounts under "viewers";
// those are carried over as viewers until the first time the user list is saved.
export async function loadUsers(store) {
  const users = await store.get(KEY, { type: 'json' });
  if (Array.isArray(users)) return users;
  const legacy = (await store.get('viewers', { type: 'json' })) || [];
  return legacy.map((v) => ({
    username: v.username,
    passwordHash: v.passwordHash,
    role: 'viewer',
    profile: 'Viewer',
    createdAt: v.createdAt,
  }));
}

export function saveUsers(store, users) {
  return store.setJSON(KEY, users);
}

export function publicUser(u) {
  return { username: u.username, role: u.role, profile: u.profile || '', createdAt: u.createdAt };
}

export function findUser(users, username) {
  const key = String(username || '').toLowerCase();
  return users.find((u) => u.username.toLowerCase() === key);
}

export function isRootAdmin(username) {
  const root = process.env.ADMIN_USERNAME;
  return !!root && String(username).toLowerCase() === root.toLowerCase();
}

// Verifies the cookie, then re-reads the account so a deleted user, or a changed role
// or profile, takes effect straight away instead of when the cookie expires.
export async function getFreshSession(req, store) {
  const s = getSession(req);
  if (!s) return null;
  if (isRootAdmin(s.username) && s.role === 'admin') {
    return { username: s.username, role: 'admin', profile: 'Administrator', root: true };
  }
  const users = await loadUsers(store);
  const u = findUser(users, s.username);
  if (!u) return null;
  return { username: u.username, role: u.role, profile: u.profile || '' };
}
