import { findUser, isRootAdmin, loadUsers } from './users.js';

// Which Hub account another app means when it names a person. Used by the endpoints other apps send chats and
// documents to. People are held as "jdinto" in one app and "jdinto@company.com" in another. The part before the @
// is the same, so when there is no exact match, the person is the one account whose part before the @ matches.
// If two accounts match that way it is not guessed.
const beforeAt = (s) => String(s || '').trim().toLowerCase().split('@')[0];

/** Returns { owner, role, ambiguous }. owner is '' when nobody matches. */
export async function findOwner(store, wanted) {
  const username = String(wanted || '').trim();
  if (!username) return { owner: '', role: '', ambiguous: false };
  if (isRootAdmin(username)) return { owner: process.env.ADMIN_USERNAME, role: 'admin', ambiguous: false };
  const users = await loadUsers(store);
  const exact = findUser(users, username);
  if (exact) return { owner: exact.username, role: exact.role, ambiguous: false };
  const want = beforeAt(username);
  const root = process.env.ADMIN_USERNAME;
  const near = users.filter((x) => beforeAt(x.username) === want).map((x) => ({ username: x.username, role: x.role }));
  if (root && beforeAt(root) === want) near.push({ username: root, role: 'admin' });
  if (want && near.length === 1) return { owner: near[0].username, role: near[0].role, ambiguous: false };
  return { owner: '', role: '', ambiguous: near.length > 1 };
}
