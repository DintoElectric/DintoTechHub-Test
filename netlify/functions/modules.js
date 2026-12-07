import { hubStore } from './lib/store.js';
import { jsonResponse } from './lib/auth.js';
import { getFreshSession } from './lib/users.js';
import { normalizeModule, isHidden } from '../../shared/catalog.js';
import { loadModules, saveModules, mayOpen } from './lib/modules-store.js';

const ID_RE = /^[a-z0-9][a-z0-9-]{1,40}$/;

// What each kind of visitor may see:
//   admin    everything, including Proposed tools (they need them for the Admin list; the Hub's own
//            pages leave them out)
//   user     everything; restricted modules come back locked, without their address, unless the
//            module's allowedUsers list names this account
//   viewer   public and signed-in modules; restricted ones are hidden
//   (none)   public modules only
// Proposed tools are never sent to anyone but an admin, whatever their visibility says.
// Only admins see the allowedUsers list itself.
function visibleTo(modules, session) {
  const role = session?.role || null;
  const out = [];
  for (const m of modules) {
    if (role === 'admin') { out.push({ ...m, locked: false }); continue; }
    if (isHidden(m)) continue;
    const { allowedUsers: _hidden, ...pub } = m;
    if (!role) { if (m.visibility === 'public') out.push({ ...pub, locked: false }); continue; }
    if (m.visibility === 'restricted') {
      if (role === 'viewer') continue;
      if (mayOpen(m, session)) { out.push({ ...pub, locked: false }); continue; }
      out.push({ ...pub, url: '', logo: '', locked: true });
      continue;
    }
    out.push({ ...pub, locked: false });
  }
  return out;
}

export default async (req) => {
  const store = hubStore();
  const session = await getFreshSession(req, store);

  if (req.method === 'GET') {
    const modules = await loadModules(store);
    return jsonResponse({ modules: visibleTo(modules, session) });
  }

  if (!session || session.role !== 'admin') {
    return jsonResponse({ error: 'Admin login required' }, { status: 403 });
  }

  const modules = await loadModules(store);

  if (req.method === 'POST') {
    const body = await req.json().catch(() => ({}));
    // A module whose code lives in this repo keeps its own id (its folder name in src/modules),
    // so the Hub can find the code. Anything else gets a generated id.
    const wanted = typeof body.id === 'string' ? body.id.trim() : '';
    const id = ID_RE.test(wanted) ? wanted : crypto.randomUUID();
    if (modules.some((m) => m.id === id)) {
      return jsonResponse({ error: 'A tool with that id is already listed' }, { status: 409 });
    }
    const mod = normalizeModule({ ...body, id });
    if (!mod.name) return jsonResponse({ error: 'A name is required' }, { status: 400 });
    modules.push(mod);
    await saveModules(store, modules);
    return jsonResponse({ modules });
  }

  if (req.method === 'PUT') {
    const body = await req.json().catch(() => ({}));

    // Reorder: body.order is a list of module ids in the wanted order.
    if (Array.isArray(body.order)) {
      const byId = new Map(modules.map((m) => [m.id, m]));
      const ordered = [];
      for (const id of body.order) {
        if (byId.has(id)) { ordered.push(byId.get(id)); byId.delete(id); }
      }
      for (const m of byId.values()) ordered.push(m); // anything not named keeps a place at the end
      await saveModules(store, ordered);
      return jsonResponse({ modules: ordered });
    }

    if (!body.id) return jsonResponse({ error: 'id is required' }, { status: 400 });
    const idx = modules.findIndex((m) => m.id === body.id);
    if (idx === -1) return jsonResponse({ error: 'Module not found' }, { status: 404 });
    const { id: _ignored, ...changes } = body;
    const next = normalizeModule(changes, modules[idx]);
    next.id = modules[idx].id;
    if (!next.name) return jsonResponse({ error: 'A name is required' }, { status: 400 });
    modules[idx] = next;
    await saveModules(store, modules);
    return jsonResponse({ modules });
  }

  if (req.method === 'DELETE') {
    const body = await req.json().catch(() => ({}));
    if (!body.id) return jsonResponse({ error: 'id is required' }, { status: 400 });
    const next = modules.filter((m) => m.id !== body.id);
    await saveModules(store, next);
    return jsonResponse({ modules: next });
  }

  return jsonResponse({ error: 'Method not allowed' }, { status: 405 });
};

export const config = { path: '/api/modules' };
