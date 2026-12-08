import { hubStore } from './lib/store.js';
import { jsonResponse } from './lib/auth.js';
import { getFreshSession } from './lib/users.js';
import { DEFAULT_PROJECTS } from '../../shared/catalog.js';
import { loadWork } from './lib/work.js';
import { addRepeat, loadRepeats, materialize, plausibleToday, removeRepeat } from './lib/repeats.js';

// The signed-in person's repeating tasks: a task that comes back on the same day every month, or the same
// weekday every week. Viewer accounts do not have a task list, so they do not have these either.
//   GET    /api/work/repeats
//   POST   /api/work/repeats   { title, repeat: { type: 'monthly', day: 10 } | { type: 'weekly', day: 'monday' }, project?, today }
//   DELETE /api/work/repeats   { id }   stops it; tasks it already made stay on the list

async function loadProjects(store) {
  const saved = await store.get('projects', { type: 'json' });
  return Array.isArray(saved) ? saved : DEFAULT_PROJECTS;
}

export default async (req) => {
  const store = hubStore();
  const session = await getFreshSession(req, store);
  if (!session) return jsonResponse({ error: 'Sign in required' }, { status: 401 });
  if (session.role === 'viewer') return jsonResponse({ error: 'This account does not have a task list' }, { status: 403 });
  const me = session.username;

  if (req.method === 'GET') return jsonResponse({ repeats: await loadRepeats(store, me) });

  const body = await req.json().catch(() => ({}));

  if (req.method === 'POST') {
    if (!plausibleToday(body.today)) return jsonResponse({ error: 'The date today is required (YYYY-MM-DD)' }, { status: 400 });
    const { repeat, error } = await addRepeat(store, me, {
      title: body.title, repeat: body.repeat, project: body.project || '',
    }, await loadProjects(store), body.today);
    if (error) return jsonResponse({ error }, { status: 400 });
    await materialize(store, me, body.today); // if today is one of its days, today's task exists straight away
    return jsonResponse({ repeat, repeats: await loadRepeats(store, me), items: await loadWork(store, me) });
  }

  if (req.method === 'DELETE') {
    if (!body.id) return jsonResponse({ error: 'id is required' }, { status: 400 });
    const { error } = await removeRepeat(store, me, String(body.id));
    if (error) return jsonResponse({ error }, { status: 404 });
    return jsonResponse({ repeats: await loadRepeats(store, me) });
  }

  return jsonResponse({ error: 'Method not allowed' }, { status: 405 });
};

export const config = { path: '/api/work/repeats' };
