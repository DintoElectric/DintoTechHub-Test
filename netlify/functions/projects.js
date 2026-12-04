import { hubStore } from './lib/store.js';
import { jsonResponse } from './lib/auth.js';
import { getFreshSession } from './lib/users.js';
import { DEFAULT_PROJECTS, PHASES } from '../../shared/catalog.js';

const KEY = 'projects';

async function loadProjects(store) {
  const saved = await store.get(KEY, { type: 'json' });
  if (Array.isArray(saved)) return saved;
  await store.setJSON(KEY, DEFAULT_PROJECTS);
  return DEFAULT_PROJECTS;
}

const clean = (v) => (typeof v === 'string' ? v.trim() : '');

function slugify(name) {
  const base = clean(name).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40) || 'project';
  return `${base}-${crypto.randomUUID().slice(0, 4)}`;
}

function fromBody(body, base = {}) {
  return {
    ...base,
    name: clean(body.name ?? base.name),
    job: clean(body.job ?? base.job),
    gc: clean(body.gc ?? base.gc),
    phase: PHASES.includes(body.phase) ? body.phase : (base.phase || 'Construction'),
    status: (body.status ?? base.status) === 'archived' ? 'archived' : 'active',
  };
}

export default async (req) => {
  const store = hubStore();
  const session = await getFreshSession(req, store);
  if (!session) return jsonResponse({ error: 'Sign in required' }, { status: 401 });

  if (req.method === 'GET') {
    return jsonResponse({ projects: await loadProjects(store) });
  }

  if (session.role !== 'admin') {
    return jsonResponse({ error: 'Admin login required' }, { status: 403 });
  }

  const projects = await loadProjects(store);

  if (req.method === 'POST') {
    const body = await req.json().catch(() => ({}));
    const project = fromBody(body);
    if (!project.name) return jsonResponse({ error: 'A name is required' }, { status: 400 });
    project.id = slugify(project.name);
    projects.push(project);
    await store.setJSON(KEY, projects);
    return jsonResponse({ projects });
  }

  if (req.method === 'PUT') {
    const body = await req.json().catch(() => ({}));
    const idx = projects.findIndex((p) => p.id === body.id);
    if (idx === -1) return jsonResponse({ error: 'Project not found' }, { status: 404 });
    const next = fromBody(body, projects[idx]);
    if (!next.name) return jsonResponse({ error: 'A name is required' }, { status: 400 });
    projects[idx] = next;
    await store.setJSON(KEY, projects);
    return jsonResponse({ projects });
  }

  if (req.method === 'DELETE') {
    const body = await req.json().catch(() => ({}));
    if (!body.id) return jsonResponse({ error: 'id is required' }, { status: 400 });
    const next = projects.filter((p) => p.id !== body.id);
    await store.setJSON(KEY, next);
    return jsonResponse({ projects: next });
  }

  return jsonResponse({ error: 'Method not allowed' }, { status: 405 });
};

export const config = { path: '/api/projects' };
