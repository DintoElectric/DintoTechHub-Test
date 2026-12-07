// App shell: navigation and routing. Sign-in belongs to the Tech Hub: this page never asks for a
// password. If the Hub session is missing or expired it sends the person to the Hub's sign-in page
// and brings them back here afterwards.
import { h, mount, icon, el$, clear, canCapture, toast } from './ui.js';
import { api } from './api.js';
import { state, loadRef } from './state.js';
import { flushOutbox, outboxCount } from './photos.js';

const VIEWS = {
  dashboard: () => import('./views/dashboard.js'),
  records: () => import('./views/records.js'),
  record: () => import('./views/record.js'),
  field: () => import('./views/field.js'),
  capture: () => import('./views/capture.js'),
  notes: () => import('./views/notes.js'),
  tasks: () => import('./views/tasks.js'),
  checklists: () => import('./views/checklists.js'),
  settings: () => import('./views/settings.js'),
};

const BASE = '/safety/';
const query = new URLSearchParams(location.search);
// Inside the Hub the page is shown in a frame: the Hub supplies the top bar and the sign-out, so
// this page drops its own and keeps only its section menu.
export const EMBEDDED = query.get('embed') === '1' || window.self !== window.top;
if (EMBEDDED) document.documentElement.classList.add('embedded');
const HUB_PROJECT = query.get('hubProject') || '';

const isPhone = () => window.matchMedia('(max-width: 860px)').matches;
const app = () => el$('#app');

// ---------- messages ----------
function loginShell(title, intro, ...body) {
  mount(app(), h('div', { class: 'login' }, h('div', { class: 'card' },
    h('img', { src: `${BASE}icon.svg`, alt: '' }), h('h1', null, title), intro ? h('p', { class: 'muted' }, intro) : null, ...body)));
}

const loginAddress = () => `/login?next=${encodeURIComponent(location.pathname + location.search + location.hash)}`;

function showSignedOut() {
  // Standalone (home-screen app or its own tab): go straight to the Hub sign-in page.
  if (!EMBEDDED) { location.replace(loginAddress()); return; }
  // Inside the Hub a frame cannot sign anyone in; point at the Hub page.
  loginShell('Safety', 'Your Hub session has ended.',
    h('a', { class: 'btn primary', href: loginAddress(), target: '_top' }, 'Sign in again'));
}

function showBlocked(message, canLeave = true) {
  loginShell('Safety', '', h('p', { class: 'notice err' }, message),
    canLeave ? h('a', { class: 'btn', href: '/', target: '_top' }, 'Back to the Tech Hub') : null);
}

async function signOut() {
  // Signing out of Safety signs out of the whole Tech Hub, because it is the same account.
  try { await fetch('/api/logout', { method: 'POST', credentials: 'same-origin' }); } catch { /* ignore */ }
  location.href = '/login';
}

// ---------- shell ----------
const NAV = [
  { group: null, items: [
    { href: '#/', label: 'Dashboard', icon: 'home', match: /^\/$/ },
    { href: '#/records/new', label: 'New record', icon: 'plus', match: /^\/records\/new/ },
  ] },
  { group: 'Records', items: [
    { href: '#/records?group=safety', label: 'Safety incidents', icon: 'alert', match: /^\/records$/, query: 'group=safety' },
    { href: '#/records?group=other', label: 'Other incidents', icon: 'building', match: /^\/records$/, query: 'group=other' },
    { href: '#/records', label: 'All records', icon: 'list', match: /^\/records(\/\d+)?$/, query: '' },
    { href: '#/records?status=draft', label: 'Drafts to finalize', icon: 'file', match: /^\/records$/, query: 'status=draft', badge: 'drafts' },
  ] },
  { group: 'Field tools', items: [
    { href: '#/field', label: 'Field home', icon: 'camera', match: /^\/field$/ },
    { href: '#/field/capture', label: 'Quick capture', icon: 'image', match: /^\/field\/capture/, camera: true },
    { href: '#/notes', label: 'Notes', icon: 'note', match: /^\/notes/ },
    { href: '#/tasks', label: 'Tasks & calendar', icon: 'calendar', match: /^\/tasks/ },
    { href: '#/checklists', label: 'Checklists', icon: 'checklist', match: /^\/checklists/ },
  ] },
  { group: 'Admin', items: [{ href: '#/settings', label: 'Settings', icon: 'gear', match: /^\/settings/ }] },
];

const TABS = [
  { href: '#/field', label: 'Field', icon: 'home', match: /^\/field$|^\/$/ },
  { href: '#/records', label: 'Records', icon: 'list', match: /^\/records/ },
  { href: '#/field/capture', label: 'Capture', icon: 'camera', match: /^\/field\/capture/ },
  { href: '#/notes', label: 'Notes', icon: 'note', match: /^\/notes/ },
  { href: '#/tasks', label: 'Tasks', icon: 'calendar', match: /^\/tasks/ },
];

function renderShell() {
  const nav = h('nav', { class: 'nav' }, NAV.map((g) => [
    g.group ? h('div', { class: 'nav-group' }, g.group) : null,
    g.items.filter((it) => !it.camera || canCapture()).map((it) => h('a', { href: it.href, 'data-match': it.match.source, 'data-query': it.query ?? '', 'data-key': it.label }, icon(it.icon, 18), it.label,
      it.badge ? h('span', { class: 'count hidden', id: `badge-${it.badge}` }, '0') : null)),
  ]));
  mount(app(),
    h('div', { class: 'shell' },
      h('aside', { class: 'sidebar' },
        h('div', { class: 'brand' }, h('img', { src: `${BASE}icon.svg`, alt: '' }), h('div', null, h('b', null, 'Safety'), h('span', null, 'Observations & incidents'))),
        nav,
        h('div', { class: 'side-foot' }, h('div', { class: 'who' }, state.me.username, state.me.isAdmin ? ' (admin)' : ''),
          h('button', { onclick: signOut }, icon('logout', 16), 'Sign out'))),
      h('div', null,
        h('div', { class: 'topbar' }, h('img', { src: `${BASE}icon.svg`, alt: '' }), h('b', null, 'Safety'),
          h('button', { class: 'right icon-btn', style: { color: '#F4E9DA' }, onclick: signOut, 'aria-label': 'Sign out' }, icon('logout', 20))),
        h('div', { id: 'banner' }),
        h('main', { class: 'main', id: 'main' }))),
    h('nav', { class: 'tabbar' }, TABS.map((t) => h('a', { href: t.href, 'data-match': t.match.source }, icon(t.icon, 22), t.label))));
}

function parseHash() {
  const raw = location.hash.replace(/^#/, '') || '/';
  const [path, query = ''] = raw.split('?');
  return { path: path || '/', query: Object.fromEntries(new URLSearchParams(query)), rawQuery: query };
}

function markActive({ path, rawQuery }) {
  const phone = isPhone();
  for (const a of document.querySelectorAll('.nav a')) {
    const re = new RegExp(a.dataset.match);
    const wantQuery = a.dataset.query;
    let on = re.test(path);
    if (on && a.dataset.key !== 'Dashboard') {
      if (wantQuery) on = rawQuery.split('&').includes(wantQuery);
      else if (a.dataset.key === 'All records') on = !/(group|status)=/.test(rawQuery);
    }
    a.classList.toggle('active', on);
  }
  for (const a of document.querySelectorAll('.tabbar a')) a.classList.toggle('active', new RegExp(a.dataset.match).test(path));
  if (phone) window.scrollTo(0, 0);
}

let cleanup = null;
let currentHash = location.hash;

async function route() {
  if (state.dirty && !confirm('You have unsaved changes. Leave without saving?')) {
    history.replaceState(null, '', currentHash || '#/');
    return;
  }
  state.dirty = false;
  currentHash = location.hash;
  if (cleanup) { try { cleanup(); } catch { /* ignore */ } cleanup = null; }

  const loc = parseHash();
  let { path } = loc;
  const main = el$('#main');
  if (!main) return;
  if (path === '/' && isPhone()) { location.replace('#/field'); return; }

  let view; let params = {};
  let m;
  if (path === '/') view = 'dashboard';
  else if (path === '/records') view = 'records';
  else if (path === '/records/new') { view = 'record'; params = { mode: 'pick' }; }
  else if ((m = /^\/records\/new\/([a-z_]+)$/.exec(path))) { view = 'record'; params = { mode: 'new', kind: m[1] }; }
  else if ((m = /^\/records\/(\d+)$/.exec(path))) { view = 'record'; params = { mode: 'edit', id: Number(m[1]) }; }
  else if (path === '/field') view = 'field';
  else if (path === '/field/capture') {
    if (!canCapture()) { location.replace('#/'); return; }
    view = 'capture';
  }
  else if (path === '/notes') view = 'notes';
  else if (path === '/tasks') view = 'tasks';
  else if (path === '/checklists') view = 'checklists';
  else if (path === '/settings') view = 'settings';
  else { mount(main, h('div', { class: 'empty' }, 'Page not found. ', h('a', { href: '#/' }, 'Go home'))); return; }

  markActive(loc);
  mount(main, h('p', { class: 'muted' }, 'Loading...'));
  try {
    const mod = await VIEWS[view]();
    clear(main);
    cleanup = (await mod.default(main, { params, query: loc.query, refreshBadges })) || null;
  } catch (err) {
    console.error(err);
    mount(main, h('div', { class: 'notice err' }, err.message || 'Something went wrong loading this page.'));
  }
  refreshBadges();
}

async function refreshBadges() {
  try {
    const { records } = await api('/records?status=draft&limit=200');
    const b = el$('#badge-drafts');
    if (b) { b.textContent = records.length; b.classList.toggle('hidden', !records.length); }
  } catch { /* offline: leave as is */ }
  updateBanner();
}

async function updateBanner() {
  const n = await outboxCount();
  const box = el$('#banner');
  if (!box) return;
  if (!n) { clear(box); return; }
  mount(box, h('div', { class: 'notice', style: { margin: '10px 14px 0' } }, icon('warn', 18),
    `${n} capture${n === 1 ? '' : 's'} saved on this device, waiting to upload.`,
    h('button', { class: 'btn sm', onclick: async () => { const sent = await flushOutbox(); await updateBanner(); if (sent) { toast(`Uploaded ${sent} capture${sent === 1 ? '' : 's'}.`); route(); } else toast('Still offline. It will retry automatically.', 'err'); } }, 'Upload now')));
}

document.addEventListener('outbox-check', () => updateBanner());
window.addEventListener('beforeunload', (e) => { if (state.dirty) { e.preventDefault(); e.returnValue = ''; } });
window.addEventListener('online', async () => { const sent = await flushOutbox(); if (sent) { toast(`Back online: uploaded ${sent} capture${sent === 1 ? '' : 's'}.`); } updateBanner(); });
window.addEventListener('auth-required', () => { if (!el$('.login')) showSignedOut(); });

let booted = false;
async function boot() {
  try {
    state.me = await api('/me');
  } catch (err) {
    if (err.status === 401) return showSignedOut();
    if (err.status === 403) return showBlocked(err.message);
    return showBlocked(err.message || 'Could not reach the server.', false);
  }
  try { await loadRef(); } catch (err) { return showBlocked(err.message, false); }
  // Opened from a Hub project: start on that project's records, if it has been synced.
  if (HUB_PROJECT) state.scopeProject = state.projects.find((p) => p.hub_ref === HUB_PROJECT)?.id || null;
  renderShell();
  if (!booted) {
    window.addEventListener('hashchange', route);
    booted = true;
  }
  route();
  flushOutbox().then(updateBanner);
}

boot();
