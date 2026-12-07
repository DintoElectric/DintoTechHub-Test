// Shared by the Netlify Functions and the front end. Pure JavaScript, no dependencies.
// Defines what a "module" is, the starting catalog of Dinto modules, and how an older
// list of hub apps (the previous Tech Hub's "apps" list) is carried over.

export const CATEGORIES = [
  'Project management',
  'Drawings and field docs',
  'Field',
  'Prefab and materials',
  'Estimating',
  'External',
  'Other',
];

export const STATUSES = ['Live', 'Beta', 'Planned', 'Proposed'];

// A tool with this status is parked. Nobody sees it in the Hub: not in menus, All tools, search,
// direct links or the Assistant, and the server does not send it to anyone but an admin. Admins
// still list and edit it, under its own "Proposed" heading in Admin -> Modules. Changing the
// status brings it back.
export const HIDDEN_STATUS = 'Proposed';
export const isHidden = (mod) => !!mod && mod.status === HIDDEN_STATUS;

// public: anyone, no sign-in (QR/public view).  signed-in: any account.
// restricted: admins, plus any accounts named in the tool's `allowedUsers` list. Permission
// templates will replace this later. Viewer accounts never get restricted tools.
export const VISIBILITIES = ['public', 'signed-in', 'restricted'];

// iframe: shown inside the Hub.  external: opens in a new tab.
// native: a module whose code lives in this repo (src/modules/registry.js).
export const EMBEDS = ['iframe', 'external', 'native'];

export const ICONS = [
  'file', 'qr', 'camera', 'users', 'wrench', 'box', 'truck', 'bulb', 'hash',
  'clipboard', 'panel', 'out', 'help', 'stack', 'bars', 'calendar', 'meeting', 'grid', 'folder', 'shield',
];

export const PHASES = ['Pre-construction', 'Construction', 'Closeout', 'Warranty', 'Complete'];

// Starting suggestions only. A profile is a label today; permission templates will give it meaning.
export const PROFILES = ['Project Manager', 'Foreman', 'Prefab', 'Estimator', 'Office', 'Viewer'];

export const ROLES = ['admin', 'user', 'viewer'];

const t = (v, d = '') => (typeof v === 'string' ? v.trim() : d);
const pick = (v, list, d) => (list.includes(v) ? v : d);

// A list of account names, lower case, no repeats. Used by `allowedUsers`.
const nameList = (v) => {
  const raw = Array.isArray(v) ? v : [];
  const out = [];
  for (const n of raw) {
    const name = typeof n === 'string' ? n.trim().toLowerCase() : '';
    if (name && name.length <= 64 && !out.includes(name)) out.push(name);
    if (out.length >= 100) break;
  }
  return out;
};

export function normalizeModule(input, base = {}) {
  const x = { ...base, ...input };
  const category = pick(x.category, CATEGORIES, 'Other');
  const url = /^https?:\/\//i.test(t(x.url)) ? t(x.url) : '';
  return {
    id: t(x.id),
    name: t(x.name),
    blurb: t(x.blurb),
    url,
    category,
    status: pick(x.status, STATUSES, 'Beta'),
    visibility: pick(x.visibility, VISIBILITIES, 'signed-in'),
    allowedUsers: nameList(x.allowedUsers),
    embed: pick(x.embed, EMBEDS, category === 'External' ? 'external' : 'iframe'),
    icon: pick(x.icon, ICONS, 'grid'),
    projectMenu: x.projectMenu === undefined ? category !== 'External' : !!x.projectMenu,
    logo: t(x.logo),
    logoFit: x.logoFit === 'cover' ? 'cover' : 'contain',
  };
}

// `match` finds an older hub app that is the same tool, by name or address.
export const CATALOG = [
  { id: 'drawings', name: 'Drawings', blurb: 'Current revisions, version history and compare.', category: 'Drawings and field docs', status: 'Beta', embed: 'native', icon: 'file', match: /compar|drawing/i },
  { id: 'as-built-viewer', name: 'As-Built Viewer', blurb: 'Panel schedules and as-built drawings, reached by QR.', category: 'Drawings and field docs', status: 'Live', visibility: 'public', url: 'https://asbuiltviewer.netlify.app/', icon: 'qr', match: /as-?built/i },
  { id: 'matterport', name: 'Matterport Viewer', blurb: 'Walk a scanned space in 3D, with 360 photos.', category: 'Drawings and field docs', status: 'Planned', icon: 'camera', projectMenu: true },
  { id: 'manpower', name: 'Manpower Tracker', blurb: 'Crew assignments, transfers and the schedule by job.', category: 'Field', status: 'Beta', icon: 'users', match: /manpower/i },
  { id: 'tool-tracker', name: 'Tool Register', blurb: 'Monthly QR scan to confirm every tool is accounted for.', category: 'Field', status: 'Beta', url: 'https://dintotool.netlify.app/', icon: 'wrench', match: /tool/i },
  { id: 'prefab-catalog', name: 'Prefab Catalog', blurb: 'Request prefabricated assemblies.', category: 'Prefab and materials', status: 'Beta', url: 'https://prefabcatalog.netlify.app/', icon: 'box', match: /prefab/i },
  { id: 'delivery', name: 'Delivery Scheduler', blurb: 'Schedule pickups and deliveries.', category: 'Prefab and materials', status: 'Beta', url: 'https://dintodelivery.netlify.app/', icon: 'truck', match: /deliver/i },
  { id: 'fixture-tracker', name: 'Fixture Tracker', blurb: 'Lighting fixtures by floor, with install status.', category: 'Prefab and materials', status: 'Beta', icon: 'bulb', match: /fixture/i },
  { id: 'tally', name: 'Tally', blurb: 'Count fixtures and devices from drawings.', category: 'Estimating', status: 'Beta', visibility: 'restricted', icon: 'hash', match: /tally/i },
  { id: 'panel-schedule', name: 'Panel Schedule from Photo', blurb: 'Turn a panel directory photo into a schedule workbook.', category: 'Estimating', status: 'Beta', icon: 'panel', match: /panel/i },
  { id: 'closeout', name: 'Closeout reports', blurb: 'Fill the closeout meeting sheet from project documents.', category: 'Project management', status: 'Beta', visibility: 'restricted', icon: 'clipboard', match: /closeout/i },
  { id: 'rfis', name: 'RFIs and cost impacts', blurb: 'Log RFIs and track their electrical cost impact.', category: 'Project management', status: 'Proposed', icon: 'help' },
  { id: 'submittals', name: 'Submittals', blurb: 'Track submittal review and status.', category: 'Project management', status: 'Proposed', icon: 'stack' },
  { id: 'schedule', name: 'Schedule and look-ahead', blurb: 'Look-ahead and manpower projection by project.', category: 'Project management', status: 'Proposed', icon: 'bars', projectMenu: false },
  { id: 'daily-logs', name: 'Daily logs', blurb: 'Daily field reports and photos.', category: 'Field', status: 'Proposed', icon: 'calendar', projectMenu: false },
  { id: 'punch-list', name: 'Punch list', blurb: 'GC-trackable punch items with status and close date.', category: 'Project management', status: 'Proposed', icon: 'clipboard', projectMenu: false },
  { id: 'meetings', name: 'Meetings and minutes', blurb: 'Agendas, minutes and action items.', category: 'Project management', status: 'Proposed', icon: 'meeting', projectMenu: false },
  { id: 'procore', name: 'Procore', blurb: 'Opens Procore in a new tab. Retire as modules replace it.', category: 'External', status: 'Live', url: 'https://login.procore.com/?cookies_enabled=true', embed: 'external', icon: 'out', projectMenu: false, match: /procore/i },
];

// Builds the first module list. `legacy` is the previous hub's saved "apps" list, if any:
// those apps keep their name, address, status and logo, and gain a category and icon.
// Catalog entries that do not match an existing app are added after them.
export function buildModules(legacy) {
  const out = [];
  const used = new Set();
  for (const l of Array.isArray(legacy) ? legacy : []) {
    const hit = CATALOG.find((c) => !used.has(c.id) && (c.id === l.id || (c.match && c.match.test(`${l.name || ''} ${l.url || ''}`))));
    if (hit) used.add(hit.id);
    const { match, ...catalog } = hit || {};
    const visibility = catalog.visibility === 'restricted' ? 'restricted' : (l.status === 'Live' ? 'public' : 'signed-in');
    out.push(normalizeModule({
      ...catalog,
      id: l.id,
      name: l.name,
      blurb: l.blurb || catalog.blurb,
      url: l.url,
      status: l.status,
      logo: l.logo,
      logoFit: l.logoFit,
      visibility,
      category: hit ? catalog.category : 'Other',
    }));
  }
  for (const c of CATALOG) {
    if (used.has(c.id)) continue;
    const { match, ...catalog } = c;
    out.push(normalizeModule(catalog));
  }
  return out;
}

export const DEFAULT_PROJECTS = [
  { id: 'yale-oml', name: 'Yale OML (Main)', job: '39022', gc: 'Suffolk Construction', phase: 'Construction', status: 'active' },
  { id: 'ynhh-src-ed-hvc-phase2', name: "YNHH Saint Raphael's ED/HVC Phase 2", job: '38005', gc: 'Gilbane', phase: 'Construction', status: 'active' },
];
