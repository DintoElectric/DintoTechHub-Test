import { hubStore } from './lib/store.js';
import { jsonResponse } from './lib/auth.js';
import { getFreshSession } from './lib/users.js';

// Admin tool: asks an app's address whether it allows itself to be shown inside the Hub.
// A page that sends X-Frame-Options: DENY (or a frame-ancestors rule that leaves out the Hub)
// shows up blank when embedded; see docs/MIGRATION.md for the one-line fix in that app.
export default async (req) => {
  if (req.method !== 'POST') return jsonResponse({ error: 'Method not allowed' }, { status: 405 });
  const session = await getFreshSession(req, hubStore());
  if (!session || session.role !== 'admin') {
    return jsonResponse({ error: 'Admin login required' }, { status: 403 });
  }

  const body = await req.json().catch(() => ({}));
  let target;
  try {
    target = new URL(body.url);
    if (!/^https?:$/.test(target.protocol)) throw new Error('bad protocol');
  } catch {
    return jsonResponse({ error: 'Enter a full address starting with https://' }, { status: 400 });
  }

  let res;
  try {
    res = await fetch(target, { redirect: 'follow', signal: AbortSignal.timeout(8000), headers: { 'user-agent': 'DintoHub-FrameCheck' } });
  } catch (err) {
    return jsonResponse({ error: `Could not reach that address (${err.name === 'TimeoutError' ? 'timed out' : 'connection failed'})` }, { status: 502 });
  }

  const hubOrigin = new URL(req.url).origin;
  const xfo = (res.headers.get('x-frame-options') || '').trim();
  const csp = res.headers.get('content-security-policy') || '';
  const ancestors = (/frame-ancestors([^;]*)/i.exec(csp)?.[1] || '').trim();

  let canEmbed = true;
  let reason = 'No framing restrictions found.';
  if (/deny/i.test(xfo)) {
    canEmbed = false;
    reason = 'The app sends X-Frame-Options: DENY, so it cannot be shown inside the Hub.';
  } else if (/sameorigin/i.test(xfo)) {
    canEmbed = false;
    reason = 'The app sends X-Frame-Options: SAMEORIGIN, so only its own site can frame it.';
  } else if (ancestors) {
    const hubHost = new URL(hubOrigin).host;
    const allowed = ancestors.split(/\s+/).some((s) => s === '*' || s === hubOrigin || s === hubHost || (s.startsWith('*.') && hubHost.endsWith(s.slice(1))));
    canEmbed = allowed;
    reason = allowed
      ? 'The app allows this Hub in its frame-ancestors rule.'
      : `The app limits framing to: ${ancestors}. This Hub (${hubOrigin}) is not in that list.`;
  }

  return jsonResponse({ status: res.status, canEmbed, reason, hubOrigin });
};

export const config = { path: '/api/framecheck' };
