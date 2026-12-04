import { hubStore } from './lib/store.js';
import { jsonResponse } from './lib/auth.js';
import { getFreshSession } from './lib/users.js';

const KEY = 'prefs';
const MAX_PINS = 12;

// Per-person home page settings. Today that is the pinned quick-launch tools.
export default async (req) => {
  const store = hubStore();
  const session = await getFreshSession(req, store);
  if (!session) return jsonResponse({ error: 'Sign in required' }, { status: 401 });

  const all = (await store.get(KEY, { type: 'json' })) || {};
  const key = session.username.toLowerCase();

  if (req.method === 'GET') {
    return jsonResponse({ prefs: all[key] || { pins: null } });
  }

  if (req.method === 'PUT') {
    const body = await req.json().catch(() => ({}));
    if (!Array.isArray(body.pins)) return jsonResponse({ error: 'pins must be a list' }, { status: 400 });
    const pins = body.pins.filter((p) => typeof p === 'string').slice(0, MAX_PINS);
    all[key] = { ...(all[key] || {}), pins };
    await store.setJSON(KEY, all);
    return jsonResponse({ prefs: all[key] });
  }

  return jsonResponse({ error: 'Method not allowed' }, { status: 405 });
};

export const config = { path: '/api/prefs' };
