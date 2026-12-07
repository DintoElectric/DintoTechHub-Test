// Who may use Drawings. It signs in with the Hub, like everything else, and then:
//   - the account must be allowed to open the Drawings tool (Admin, Tools and modules). By default
//     that is every signed-in account; an admin can narrow it. A tool that has not been added to the
//     Hub's list yet is open to admins only.
//   - Hub admins are Drawings admins: they create projects, upload and rename sheets.
//   - everyone else can view projects and drawings, and use Compare with their own saved comparisons.
import { hubStore } from '../store.js';
import { getFreshSession } from '../users.js';
import { requireModuleAccess } from '../modules-store.js';
import { HttpError } from './http.js';

export const MODULE_ID = 'drawings';

// CSRF defense for requests that change data. Browsers always send an Origin header on
// same-origin POST/PUT/DELETE, so the host in it must match the host being requested.
export function checkOrigin(req) {
  const hosts = new Set([
    new URL(req.url).host,
    req.headers.get('host'),
    req.headers.get('x-forwarded-host'),
    req.headers.get('x-nf-original-host'),
  ].filter(Boolean).map((h) => h.toLowerCase()));
  const origin = req.headers.get('origin');
  if (origin) {
    let host = '';
    try { host = new URL(origin).host.toLowerCase(); } catch { /* invalid */ }
    return hosts.has(host);
  }
  const site = req.headers.get('sec-fetch-site');
  return site === 'same-origin' || site === 'none';
}

export async function authenticate(req) {
  if (req.method !== 'GET' && req.method !== 'HEAD' && !checkOrigin(req)) {
    throw new HttpError(403, 'Request blocked (it did not come from this site).');
  }
  const store = hubStore();
  const session = await getFreshSession(req, store);
  if (!session) throw new HttpError(401, 'Please sign in.');
  const { ok } = await requireModuleAccess(store, session, MODULE_ID);
  if (!ok) throw new HttpError(403, 'Your account is not authorized to use Drawings. Ask an admin to check it under Admin, Tools and modules.');
  return { username: session.username, admin: session.role === 'admin' };
}

export function requireAdmin(user) {
  if (!user.admin) throw new HttpError(403, 'Admin only.');
}
