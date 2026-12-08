import { ITEM_KINDS } from '../../../shared/assistant.js';

// A person's own task and appointment list. Private to the account: it is stored under
// the username and no endpoint ever reads another person's list.
//
// kinds:  task | followup | appointment
// An appointment with a date is mirrored onto the person's calendar (the "events" list)
// so it shows up on Home and on the Calendar page.

const MAX_ITEMS = 500;
const DAY = 24 * 60 * 60 * 1000;

export const workKey = (username) => `work:${String(username).toLowerCase()}`;

export async function loadWork(store, username) {
  const list = await store.get(workKey(username), { type: 'json' });
  return Array.isArray(list) ? list : [];
}

export function saveWork(store, username, items) {
  // Finished items older than 90 days are dropped so the list does not grow forever.
  const cutoff = Date.now() - 90 * DAY;
  const kept = items.filter((i) => i.status !== 'done' || !i.completedAt || Date.parse(i.completedAt) > cutoff);
  return store.setJSON(workKey(username), kept.slice(-MAX_ITEMS));
}

export function isRealDate(str) {
  if (typeof str !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(str)) return false;
  const d = new Date(`${str}T12:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === str;
}

export const isRealTime = (str) => typeof str === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(str);

const clip = (v, n) => (typeof v === 'string' ? v.trim().slice(0, n) : '');

// Turns "3:30 PM" style text into HH:MM; returns '' when it cannot.
export function toTime(v) {
  const s = clip(v, 20).toLowerCase();
  if (!s) return '';
  if (isRealTime(s)) return s;
  const m = s.match(/^(\d{1,2})(?::(\d{2}))?\s*(am|pm)$/);
  if (!m) return '';
  let h = Number(m[1]) % 12;
  if (m[3] === 'pm') h += 12;
  const out = `${String(h).padStart(2, '0')}:${m[2] || '00'}`;
  return isRealTime(out) ? out : '';
}

export function formatTime(t) {
  if (!isRealTime(t)) return '';
  const [h, m] = t.split(':').map(Number);
  const hr = h % 12 === 0 ? 12 : h % 12;
  return `${hr}:${String(m).padStart(2, '0')} ${h >= 12 ? 'PM' : 'AM'}`;
}

function newId(items) {
  for (;;) {
    const id = crypto.randomUUID().slice(0, 8);
    if (!items.some((i) => i.id === id)) return id;
  }
}

// Builds a clean item from loose input. `projects` is the saved project list, used to turn
// a project name or job number into its id. Returns { item } or { error }.
export function buildItem(input, base, projects, items = []) {
  const x = { ...input };
  const item = base ? { ...base } : {
    id: newId(items), kind: 'task', title: '', notes: '', due: '', time: '', project: '', status: 'open',
    createdAt: new Date().toISOString(), createdBy: x.createdBy === 'assistant' ? 'assistant' : 'you',
  };

  if (x.kind !== undefined) {
    if (!ITEM_KINDS.includes(x.kind)) return { error: `kind must be one of: ${ITEM_KINDS.join(', ')}` };
    item.kind = x.kind;
  }
  if (x.title !== undefined) {
    const t = clip(x.title, 200);
    if (!t) return { error: 'A title is required' };
    item.title = t;
  }
  if (x.notes !== undefined) item.notes = clip(x.notes, 2000);

  if (x.due !== undefined) {
    if (x.due === '' || x.due === null) item.due = '';
    else if (isRealDate(x.due)) item.due = x.due;
    else return { error: `Dates must look like 2026-12-08 (year-month-day). Got "${x.due}".` };
  }
  if (x.time !== undefined) {
    if (x.time === '' || x.time === null) item.time = '';
    else {
      const t = toTime(x.time);
      if (!t) return { error: `Times must look like 14:30 or 2:30 PM. Got "${x.time}".` };
      item.time = t;
    }
  }
  if (x.project !== undefined) {
    if (x.project === '' || x.project === null) item.project = '';
    else {
      const found = findProject(projects, x.project);
      if (!found) {
        const names = projects.filter((p) => p.status !== 'archived').map((p) => `${p.id} (${p.name})`).join('; ');
        return { error: `No active project matches "${x.project}". Active projects: ${names || 'none'}` };
      }
      item.project = found.id;
    }
  }
  if (x.status !== undefined) {
    if (x.status !== 'open' && x.status !== 'done') return { error: 'status must be open or done' };
    if (x.status === 'done' && item.status !== 'done') item.completedAt = new Date().toISOString();
    if (x.status === 'open') delete item.completedAt;
    item.status = x.status;
  }
  if (item.kind === 'appointment' && !item.due) return { error: 'An appointment needs a date' };
  if (!item.title) return { error: 'A title is required' };
  item.updatedAt = new Date().toISOString();
  return { item };
}

export function findProject(projects, wanted) {
  const w = String(wanted || '').trim().toLowerCase();
  if (!w) return null;
  const active = projects.filter((p) => p.status !== 'archived');
  return (
    active.find((p) => p.id.toLowerCase() === w) ||
    active.find((p) => p.job && String(p.job).toLowerCase() === w) ||
    active.find((p) => p.name.toLowerCase() === w) ||
    active.find((p) => p.name.toLowerCase().includes(w) || w.includes(p.name.toLowerCase())) ||
    null
  );
}

// ---- Calendar mirror -------------------------------------------------------------------
// Appointments are copied to the shared "events" list under the owner's name, tagged with
// the item id so changes and deletions stay in step.

async function loadEvents(store) {
  const e = await store.get('events', { type: 'json' });
  return Array.isArray(e) ? e : [];
}

export async function syncEvent(store, username, item, { remove = false } = {}) {
  const events = await loadEvents(store);
  const idx = events.findIndex((e) => e.itemId === item.id && e.owner === username);
  const wanted = !remove && item.kind === 'appointment' && item.status !== 'done' && item.due;
  if (!wanted) {
    if (idx === -1) return;
    events.splice(idx, 1);
    await store.setJSON('events', events);
    return;
  }
  const next = {
    id: idx === -1 ? crypto.randomUUID() : events[idx].id,
    date: item.due,
    title: item.title,
    notes: item.notes || '',
    time: item.time || '',
    owner: username,
    itemId: item.id,
  };
  if (idx === -1) events.push(next); else events[idx] = next;
  await store.setJSON('events', events);
}

// `input.parentId` makes the new task the next step after an earlier one (a chain). The earlier task can be open
// or finished. The new one remembers its title, so the link still reads properly if the earlier one is later
// deleted or ages out, and it starts in the same project unless it is given another.
export async function addItem(store, username, input, projects) {
  const items = await loadWork(store, username);
  const { item, error } = buildItem(input, null, projects, items);
  if (error) return { error };
  if (input.parentId !== undefined && input.parentId !== null && input.parentId !== '') {
    const parent = items.find((i) => i.id === String(input.parentId));
    if (!parent) return { error: `No item with id "${input.parentId}" to follow` };
    item.parentId = parent.id;
    item.parentTitle = String(parent.title || '').slice(0, 200);
    if (!item.project && parent.project) item.project = parent.project;
  }
  items.push(item);
  await saveWork(store, username, items);
  await syncEvent(store, username, item);
  return { item };
}

export async function changeItem(store, username, id, input, projects) {
  const items = await loadWork(store, username);
  const idx = items.findIndex((i) => i.id === id);
  if (idx === -1) return { error: `No item with id "${id}"` };
  const { item, error } = buildItem(input, items[idx], projects);
  if (error) return { error };
  items[idx] = item;
  await saveWork(store, username, items);
  await syncEvent(store, username, item);
  return { item };
}

export async function removeItem(store, username, id) {
  const items = await loadWork(store, username);
  const target = items.find((i) => i.id === id);
  if (!target) return { error: `No item with id "${id}"` };
  await saveWork(store, username, items.filter((i) => i.id !== id));
  await syncEvent(store, username, target, { remove: true });
  return { item: target };
}
