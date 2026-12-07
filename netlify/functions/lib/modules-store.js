import { buildModules, normalizeModule, isHidden } from '../../../shared/catalog.js';

const KEY = 'modules';

// The saved list of tools. On the very first run it is built from the previous Hub's "apps" list
// plus the Dinto catalog, then saved. After that only an admin changes it.
export async function loadModules(store) {
  const saved = await store.get(KEY, { type: 'json' });
  if (Array.isArray(saved)) return saved.map((m) => normalizeModule(m));
  const legacy = await store.get('apps', { type: 'json' });
  const built = buildModules(legacy);
  await store.setJSON(KEY, built);
  return built;
}

export const saveModules = (store, modules) => store.setJSON(KEY, modules);

// The one rule for who may open a tool, applied on the server. Every module's own back end calls
// this (through requireModuleAccess) so a hidden menu item is never the only thing protecting it.
//   admin      always
//   anyone     never, while the tool is Proposed (parked): only admins get through
//   viewer     never for a restricted tool; signed-in tools are open to every account
//   user       restricted tools only when named in the tool's allowedUsers list
export function mayOpen(mod, session) {
  if (!mod) return false;
  if (isHidden(mod)) return session?.role === 'admin';
  if (mod.visibility === 'public') return true;
  if (!session) return false;
  if (session.role === 'admin') return true;
  if (mod.visibility !== 'restricted') return true;
  if (session.role !== 'user') return false;
  return (mod.allowedUsers || []).includes(String(session.username).toLowerCase());
}

export async function requireModuleAccess(store, session, moduleId) {
  const mod = (await loadModules(store)).find((m) => m.id === moduleId);
  // A tool whose code is deployed but that has not been added to the Hub's list yet is open to
  // admins only, so they can finish setting it up; nobody else gets in until it is listed.
  if (!mod) return { ok: session?.role === 'admin', mod: null };
  return { ok: mayOpen(mod, session), mod };
}
