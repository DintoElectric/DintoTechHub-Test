import { hubStore } from './lib/store.js';
import { jsonResponse } from './lib/auth.js';
import { getFreshSession } from './lib/users.js';
import { DEFAULT_PROJECTS } from '../../shared/catalog.js';
import { addItem, changeItem, loadWork, removeItem, tidyWork } from './lib/work.js';
import { loadRepeats, materialize, plausibleToday } from './lib/repeats.js';
import { receiveAssigned } from './lib/assign.js';

// The signed-in person's own task and appointment list. Viewer accounts do not have one.
//   GET  /api/work?today=YYYY-MM-DD   the list and the repeating tasks (first adding any task another person gave this
//                                     one, and any repeating task that has come due)
//   POST /api/work                    add; send parentId to make it the next step after an earlier task
//   PUT  /api/work                    change; send status "open" with the id of a finished or deleted task to bring it back
//   (finished tasks older than a month and deleted tasks are kept: see /api/work/history)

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

  if (req.method === 'GET') {
    // The page sends the person's local date so repeating tasks that have come due are created before the list is returned.
    const today = new URL(req.url).searchParams.get('today');
    await receiveAssigned(store, me); // tasks other people have given this person arrive on the list now
    if (plausibleToday(today)) await materialize(store, me, today);
    // Finished tasks older than a month move into the permanent Task history here, so the list stays short.
    return jsonResponse({ items: await tidyWork(store, me), repeats: await loadRepeats(store, me) });
  }

  const body = await req.json().catch(() => ({}));
  const projects = await loadProjects(store);

  if (req.method === 'POST') {
    const { item, error } = await addItem(store, me, {
      kind: body.kind || 'task', title: body.title, due: body.due || '', time: body.time || '',
      project: body.project || '', notes: body.notes || '', parentId: body.parentId,
    }, projects);
    if (error) return jsonResponse({ error }, { status: 400 });
    return jsonResponse({ item, items: await loadWork(store, me) });
  }

  if (req.method === 'PUT') {
    if (!body.id) return jsonResponse({ error: 'id is required' }, { status: 400 });
    const fields = {};
    for (const k of ['kind', 'title', 'due', 'time', 'project', 'notes', 'status']) if (body[k] !== undefined) fields[k] = body[k];
    const { item, error } = await changeItem(store, me, body.id, fields, projects);
    if (error) return jsonResponse({ error }, { status: error.startsWith('No item') ? 404 : 400 });
    return jsonResponse({ item, items: await loadWork(store, me) });
  }

  if (req.method === 'DELETE') {
    if (!body.id) return jsonResponse({ error: 'id is required' }, { status: 400 });
    const { error } = await removeItem(store, me, body.id);
    if (error) return jsonResponse({ error }, { status: 404 });
    return jsonResponse({ items: await loadWork(store, me) });
  }

  return jsonResponse({ error: 'Method not allowed' }, { status: 405 });
};

export const config = { path: '/api/work' };
