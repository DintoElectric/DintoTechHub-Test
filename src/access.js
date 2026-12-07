// The single place that decides who may open what.
//
// Today the rules are simple and come from each module's `visibility`:
//   public       anyone, even without signing in
//   signed-in    any account
//   restricted   admins, plus the accounts an admin named for that tool (the server reports
//                this as `locked: false`; everyone else gets `locked: true`)
//
// Phase 2 (permission templates): replace the body of canAccess with a lookup of the user's
// profile against a template, for example `template.modules[module.id] !== 'none'`.
// Every page and menu calls this function, so nothing else has to change.
export function canAccess(user, mod) {
  if (!mod) return false;
  if (mod.visibility === 'public') return true;
  if (!user) return false;
  if (mod.visibility === 'restricted') return user.role === 'admin' || (user.role === 'user' && mod.locked === false);
  return true;
}

export const isAdmin = (user) => !!user && user.role === 'admin';
export const isViewer = (user) => !!user && user.role === 'viewer';

// A module appears in a project's menu only when it opted in and the person may use it.
export function projectMenuModules(modules, user) {
  return modules.filter((m) => m.projectMenu && m.status !== 'Proposed' && canAccess(user, m));
}
