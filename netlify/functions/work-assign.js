import { hubStore } from './lib/store.js';
import { jsonResponse } from './lib/auth.js';
import { getFreshSession } from './lib/users.js';
import { DEFAULT_PROJECTS } from '../../shared/catalog.js';
import { assignNew, handOff, loadPeople, trackAssigned } from './lib/assign.js';

// Giving tasks to other people. Viewer accounts have no task list, so they cannot give or receive tasks.
//   GET  /api/work/assign   who a task can go to, and the tasks this person gave to others with their live status
//   POST /api/work/assign   { to, title, due?, time?, project?, notes?, kind? }  give a new task to someone
//   PUT  /api/work/assign   { id, to }  hand a task from this person's own list to someone else, or send it back
// A task given to someone shows up on their list the next time they open it (see lib/assign.js).

async function loadProjects(store) {
  const saved = await store.get('projects', { type: 'json' });
  return Array.isArray(saved) ? saved : DEFAULT_PROJECTS;
}

const slim = (p) => ({ username: p.username, profile: p.profile });

export default async (req) => {
  const store = hubStore();
  const session = await getFreshSession(req, store);
  if (!session) return jsonResponse({ error: 'Sign in required' }, { status: 401 });
  if (session.role === 'viewer') return jsonResponse({ error: 'This account does not have a task list' }, { status: 403 });
  const me = session.username;
  const people = async () => (await loadPeople(store)).filter((p) => p.username.toLowerCase() !== me.toLowerCase()).map(slim);

  if (req.method === 'GET') return jsonResponse({ people: await people(), assigned: await trackAssigned(store, me) });

  const body = await req.json().catch(() => ({}));

  if (req.method === 'POST') {
    const { item, person, error } = await assignNew(store, me, {
      to: body.to, kind: body.kind || 'task', title: body.title, due: body.due || '', time: body.time || '',
      project: body.project || '', notes: body.notes || '',
    }, await loadProjects(store));
    if (error) return jsonResponse({ error }, { status: 400 });
    return jsonResponse({ item: { id: item.id, title: item.title, due: item.due }, person: slim(person), assigned: await trackAssigned(store, me) });
  }

  if (req.method === 'PUT') {
    if (!body.id) return jsonResponse({ error: 'id is required' }, { status: 400 });
    const { person, sentBack, items, error } = await handOff(store, me, String(body.id), body.to);
    if (error) return jsonResponse({ error }, { status: error.startsWith('No item') ? 404 : 400 });
    return jsonResponse({ person: slim(person), sentBack, items, assigned: await trackAssigned(store, me) });
  }

  return jsonResponse({ error: 'Method not allowed' }, { status: 405 });
};

export const config = { path: '/api/work/assign' };
