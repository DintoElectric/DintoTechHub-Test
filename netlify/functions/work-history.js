import { hubStore } from './lib/store.js';
import { jsonResponse } from './lib/auth.js';
import { getFreshSession } from './lib/users.js';
import { searchClosed } from './lib/work.js';

// Every task this person has finished, kept permanently, and the ones they deleted (the last 200). Private to the
// signed-in person; viewer accounts have no task list.
//   GET /api/work/history?view=done|deleted&q=words&project=id&kind=task|followup|appointment&from=YYYY-MM-DD&to=YYYY-MM-DD
//                        &tz=America/New_York&limit=30&offset=0
//   -> { items, more }   newest first. `from` and `to` are days in the time zone given by `tz`.
// To bring one back, PUT /api/work with { id, status: "open" } (the same call that reopens any task).

export default async (req) => {
  const store = hubStore();
  const session = await getFreshSession(req, store);
  if (!session) return jsonResponse({ error: 'Sign in required' }, { status: 401 });
  if (session.role === 'viewer') return jsonResponse({ error: 'This account does not have a task list' }, { status: 403 });
  if (req.method !== 'GET') return jsonResponse({ error: 'Method not allowed' }, { status: 405 });

  const p = new URL(req.url).searchParams;
  const result = await searchClosed(store, session.username, {
    view: p.get('view') || 'done',
    q: (p.get('q') || '').slice(0, 200),
    project: p.get('project') || '',
    kind: p.get('kind') || '',
    from: p.get('from') || '',
    to: p.get('to') || '',
    zone: p.get('tz') || '',
    limit: p.get('limit'),
    offset: p.get('offset'),
  });
  return jsonResponse(result);
};

export const config = { path: '/api/work/history' };
