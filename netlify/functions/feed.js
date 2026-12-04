// Activity feed endpoint.
//   POST /api/feed   other Dinto apps send their events here (needs the HUB_API_KEY, see ACTIVITY_FEED.md)
//   GET  /api/feed   signed-in Hub users read the list (?limit, ?cursor, ?kind, ?q) or one event (?hash)
import { getStore } from '@netlify/blobs';
import { getSession, jsonResponse } from './lib/auth.js';
import { LIMITS, STORE_NAME, canRead, checkKey, checkPayload, getEvent, getStatus, ingest, listFeed, appLabel } from './lib/feed-core.js';

export default async (req) => {
  try {
    // Strong consistency: a list read right after a write must show it.
    const store = getStore({ name: STORE_NAME, consistency: 'strong' });

    if (req.method === 'POST') {
      const denied = checkKey(req.headers);
      if (denied) return jsonResponse({ error: denied.error }, { status: denied.status });

      const declared = Number(req.headers.get('content-length') || 0);
      if (declared > LIMITS.bodyChars) return jsonResponse({ error: 'The request is too large.' }, { status: 413 });
      const body = await req.text();
      if (body.length > LIMITS.bodyChars) return jsonResponse({ error: 'The request is too large.' }, { status: 413 });

      const parsed = checkPayload(body);
      if (parsed.error) return jsonResponse({ error: parsed.error }, { status: 400 });
      if (!parsed.records.length) {
        return jsonResponse({ error: 'None of the events could be used.', rejected: parsed.rejected.slice(0, 10) }, { status: 400 });
      }
      const { accepted, duplicates } = await ingest(store, parsed);
      return jsonResponse({ ok: true, accepted, duplicates, rejected: parsed.rejected.length });
    }

    if (req.method === 'GET') {
      const allowed = canRead(getSession(req));
      if (!allowed.ok) return jsonResponse({ error: allowed.error }, { status: allowed.status });
      const url = new URL(req.url);

      const hash = url.searchParams.get('hash');
      if (hash) {
        const event = await getEvent(store, hash);
        if (!event) return jsonResponse({ error: 'Event not found.' }, { status: 404 });
        return jsonResponse({ event: { ...event, appLabel: appLabel(event.app) } });
      }

      const page = await listFeed(store, {
        limit: url.searchParams.get('limit'),
        cursor: url.searchParams.get('cursor') || '',
        kind: url.searchParams.get('kind') || '',
        q: url.searchParams.get('q') || '',
      });
      const status = url.searchParams.get('cursor') ? undefined : await getStatus(store);
      return jsonResponse({ ...page, ...(status ? { status } : {}) });
    }

    return jsonResponse({ error: 'Method not allowed' }, { status: 405, headers: { Allow: 'GET, POST' } });
  } catch (err) {
    console.error('feed error:', err);
    return jsonResponse({ error: 'The activity feed hit a problem. Check the Netlify function log.' }, { status: 500 });
  }
};

export const config = { path: '/api/feed' };
