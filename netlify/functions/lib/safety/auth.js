// Who may use the Safety module. It signs in with the Hub, like everything else, and then two
// more checks apply:
//   1. the account must be allowed to open the Safety tool (Admin, Tools and modules, Safety:
//      admins always, plus the accounts named there; viewers never), and
//   2. SAFETY_ADMINS (optional, Netlify environment variable, account names separated by commas)
//      narrows who may delete records and edit the dropdown lists. Left blank, everyone who can
//      open Safety can do both.
import { hubStore } from '../store.js';
import { getFreshSession } from '../users.js';
import { requireModuleAccess } from '../modules-store.js';
import { HttpError } from './http.js';

export const MODULE_ID = 'safety';

const list = (v) => String(v || '').split(/[,\s;]+/).map((s) => s.trim().toLowerCase()).filter(Boolean);

// CSRF defense for requests that change data. Browsers always send an Origin header on
// same-origin POST/PUT/DELETE, so the host in it must match the host being requested.
// (Hosts are compared, not schemes, so a proxy that rewrites http/https cannot break saving.)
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
  if (session.role === 'viewer') throw new HttpError(403, 'View-only accounts cannot use Safety.');
  const { ok } = await requireModuleAccess(store, session, MODULE_ID);
  if (!ok) throw new HttpError(403, 'Your account is not authorized to use Safety. Ask an admin to add you under Admin, Tools and modules.');
  const admins = list(process.env.SAFETY_ADMINS);
  const username = session.username;
  return {
    username,
    name: username,
    hubAdmin: session.role === 'admin',
    isAdmin: session.role === 'admin' || (admins.length ? admins.includes(username.toLowerCase()) : true),
  };
}

export function requireAdmin(user) {
  if (!user.isAdmin) throw new HttpError(403, 'Only an admin can do that.');
}

// Changing which Hub projects Safety mirrors is a Hub-admin job.
export function requireHubAdmin(user) {
  if (!user.hubAdmin) throw new HttpError(403, 'Only a Hub administrator can do that.');
}
