import { ITEM_KINDS } from '../../../shared/assistant.js';

// A person's own task and appointment list. Private to the account: it is stored under
// the username and no endpoint ever reads another person's list.
//
// kinds:  task | followup | appointment
// An appointment with a date is mirrored onto the person's calendar (the "events" list)
// so it shows up on Home and on the Calendar page.

// The live list is the person's open items plus everything finished in roughly the last month. Anything finished
// longer ago moves, whole and unchanged, into a permanent archive kept one blob per month. Nothing is ever dropped
// for age or length: a finished task stays findable (and can be reopened) for as long as the account exists.
const MAX_ITEMS = 500;              // live list length at which the oldest finished items are moved out early
const MAX_DELETED = 200;            // how many deleted items are kept so they can be restored
const DAY = 24 * 60 * 60 * 1000;
export const ARCHIVE_AFTER_DAYS = 31; // longer than the 30 days finished tasks stay on the giver's follow list (lib/assign.js)

const lower = (u) => String(u).toLowerCase();
export const workKey = (username) => `work:${lower(username)}`;
export const closedPrefix = (username) => `workdone:${lower(username)}:`;
export const closedKey = (username, month) => `${closedPrefix(username)}${month}`;
export const deletedKey = (username) => `workdel:${lower(username)}`;

const validTime = (iso) => typeof iso === 'string' && !Number.isNaN(Date.parse(iso));
const monthOf = (iso) => new Date(iso).toISOString().slice(0, 7); // UTC month, only used to pick the archive blob
const isClosed = (i) => !!i && i.status === 'done' && validTime(i.completedAt);

export async function loadWork(store, username) {
  const list = await store.get(workKey(username), { type: 'json' });
  return Array.isArray(list) ? list : [];
}

// Which items leave the live list: finished more than ARCHIVE_AFTER_DAYS ago, plus (only when the list is over
// MAX_ITEMS) the oldest finished ones beyond that. Open items never move.
function splitForArchive(items, now = Date.now()) {
  const cutoff = now - ARCHIVE_AFTER_DAYS * DAY;
  const move = new Set(items.filter((i) => isClosed(i) && Date.parse(i.completedAt) < cutoff).map((i) => i.id));
  const left = items.length - move.size;
  if (left > MAX_ITEMS) {
    const oldest = items.filter((i) => isClosed(i) && !move.has(i.id)).sort((a, b) => Date.parse(a.completedAt) - Date.parse(b.completedAt));
    for (const i of oldest.slice(0, left - MAX_ITEMS)) move.add(i.id);
  }
  return move;
}

async function readList(store, key) {
  const list = await store.get(key, { type: 'json' });
  return Array.isArray(list) ? list : [];
}

// Adds finished items to their month's archive blob (an item already there with the same id is replaced) and reads it
// back to make sure they are in. Returns the ids that are safely archived: anything not in that set stays on the live list.
async function archiveItems(store, username, items) {
  const months = new Map();
  for (const i of items) {
    const m = monthOf(i.completedAt);
    if (!months.has(m)) months.set(m, []);
    months.get(m).push(i);
  }
  const archived = new Set();
  for (const [month, group] of months) {
    const key = closedKey(username, month);
    const ids = new Set(group.map((i) => i.id));
    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        const next = [...(await readList(store, key)).filter((i) => !ids.has(i.id)), ...group];
        await store.setJSON(key, next);
        const back = await readList(store, key);
        if (group.every((g) => back.some((b) => b.id === g.id))) { group.forEach((g) => archived.add(g.id)); break; }
      } catch { /* try again; if it keeps failing the items simply stay on the live list */ }
    }
  }
  return archived;
}

// Saves the live list. Finished items that are old enough are first copied into the archive; only the ones confirmed
// there are removed from the live list.
export async function saveWork(store, username, items) {
  const move = splitForArchive(items);
  let keep = items;
  if (move.size) {
    const archived = await archiveItems(store, username, items.filter((i) => move.has(i.id)));
    keep = items.filter((i) => !archived.has(i.id));
  }
  await store.setJSON(workKey(username), keep);
}

// Loads the live list, first moving old finished items out of it if there are any. Used when the list is opened.
export async function tidyWork(store, username) {
  const items = await loadWork(store, username);
  if (!splitForArchive(items).size) return items;
  await saveWork(store, username, items);
  return loadWork(store, username);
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
    const parent = items.find((i) => i.id === String(input.parentId)) || (await findClosed(store, username, String(input.parentId)))?.item;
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

// Changes an item. An item that is no longer on the live list because it was finished long ago (or deleted) can be
// brought back by changing its status to open; any other change to one of those is refused.
export async function changeItem(store, username, id, input, projects) {
  const items = await loadWork(store, username);
  let idx = items.findIndex((i) => i.id === id);
  let found = null;
  if (idx === -1) {
    found = await findClosed(store, username, id);
    if (!found) return { error: `No item with id "${id}"` };
    if (input.status !== 'open') {
      return { error: `"${found.item.title}" is ${found.deleted ? 'deleted' : 'finished'} and kept in the Task history. Set its status to open to bring it back before changing it.` };
    }
    const { deletedAt: _gone, ...back } = found.item;
    items.push(back);
    idx = items.length - 1;
  }
  const { item, error } = buildItem(input, items[idx], projects);
  if (error) return { error };
  items[idx] = item;
  await saveWork(store, username, items);
  if (found) await dropClosed(store, found); // after the live list is saved, so a stop in between can only leave a spare copy, never lose the task
  await syncEvent(store, username, item);
  return { item };
}

// Deleting is not final: a copy goes to the "deleted" list (the last MAX_DELETED are kept) and can be restored.
export async function removeItem(store, username, id) {
  const items = await loadWork(store, username);
  const target = items.find((i) => i.id === id);
  if (!target) return { error: `No item with id "${id}"` };
  const kept = (await readList(store, deletedKey(username))).filter((i) => i.id !== id);
  kept.push({ ...target, deletedAt: new Date().toISOString() });
  await store.setJSON(deletedKey(username), kept.slice(-MAX_DELETED));
  await saveWork(store, username, items.filter((i) => i.id !== id));
  await syncEvent(store, username, target, { remove: true });
  return { item: target };
}

// ---- Finished and deleted items ----------------------------------------------------------

// Archive blob keys for a person, newest month first.
async function closedKeys(store, username) {
  const { blobs } = await store.list({ prefix: closedPrefix(username) });
  return blobs.map((b) => b.key).sort().reverse();
}

// Looks for an item that is not on the live list: the deleted list first, then the archive, newest month first.
// Returns { item, key, deleted } or null.
export async function findClosed(store, username, id) {
  const dkey = deletedKey(username);
  const gone = (await readList(store, dkey)).find((i) => i.id === id);
  if (gone) return { item: gone, key: dkey, deleted: true };
  for (const key of await closedKeys(store, username)) {
    const hit = (await readList(store, key)).find((i) => i.id === id);
    if (hit) return { item: hit, key, deleted: false };
  }
  return null;
}

// Removes an item found by findClosed from where it was kept.
async function dropClosed(store, found) {
  const rest = (await readList(store, found.key)).filter((i) => i.id !== found.item.id);
  if (rest.length) await store.setJSON(found.key, rest);
  else await store.delete(found.key);
}

const FALLBACK_ZONE = 'America/New_York';
function dayFormatter(zone) {
  for (const z of [zone, FALLBACK_ZONE]) {
    try { return new Intl.DateTimeFormat('en-CA', { timeZone: z, year: 'numeric', month: '2-digit', day: '2-digit' }); } catch { /* not a real zone name */ }
  }
  return null;
}

const addDaysUtc = (day, n) => new Date(Date.parse(`${day}T12:00:00Z`) + n * DAY).toISOString().slice(0, 10);

// Searches everything the person has finished (view "done") or deleted (view "deleted"), newest first.
//   q        every word must appear in the title or notes
//   project  project id          kind  task | followup | appointment
//   from/to  YYYY-MM-DD, the day it was finished (or deleted), in `zone` (a time zone name; defaults to Eastern)
// Returns { items, more }: `limit` items from `offset`, and whether there are further matches. The archive is read
// newest month first and reading stops as soon as the page is full, so a plain "latest" request touches one or two blobs.
export async function searchClosed(store, username, opts = {}) {
  const view = opts.view === 'deleted' ? 'deleted' : 'done';
  const limit = Math.min(Math.max(parseInt(opts.limit, 10) || 30, 1), 100);
  const offset = Math.max(parseInt(opts.offset, 10) || 0, 0);
  const words = String(opts.q || '').toLowerCase().split(/\s+/).filter(Boolean);
  const project = String(opts.project || '');
  const kind = String(opts.kind || '');
  const from = isRealDate(opts.from) ? opts.from : '';
  const to = isRealDate(opts.to) ? opts.to : '';
  const fmt = dayFormatter(opts.zone);
  const stamp = view === 'deleted' ? 'deletedAt' : 'completedAt';
  const dayOf = (i) => (fmt && validTime(i[stamp]) ? fmt.format(new Date(i[stamp])) : '');

  const match = (i) => {
    if (project && i.project !== project) return false;
    if (kind && i.kind !== kind) return false;
    if (words.length) {
      const text = `${i.title || ''} ${i.notes || ''}`.toLowerCase();
      if (!words.every((w) => text.includes(w))) return false;
    }
    if (from || to) {
      const d = dayOf(i);
      if (!d || (from && d < from) || (to && d > to)) return false;
    }
    return true;
  };
  const newestFirst = (a, b) => String(b[stamp] || '').localeCompare(String(a[stamp] || ''));
  const page = (list) => ({ items: list.slice(offset, offset + limit), more: list.length > offset + limit });

  const live = await loadWork(store, username);
  const onList = new Set(live.map((i) => i.id)); // a copy left in the archive after being reopened is not shown twice

  if (view === 'deleted') {
    return page((await readList(store, deletedKey(username))).filter((i) => !onList.has(i.id) && match(i)).sort(newestFirst));
  }

  const need = offset + limit + 1;
  const found = live.filter((i) => isClosed(i) && match(i));
  const lowMonth = from ? addDaysUtc(from, -1).slice(0, 7) : '';
  const highMonth = to ? addDaysUtc(to, 1).slice(0, 7) : '';
  for (const key of await closedKeys(store, username)) {
    const month = key.slice(closedPrefix(username).length);
    if (highMonth && month > highMonth) continue;
    if (lowMonth && month < lowMonth) break;
    found.sort(newestFirst);
    // Everything in an older month is older than anything already collected from a later month, so once the page
    // is full and this month is earlier than the last match needed, nothing further can belong on it.
    if (found.length >= need && month < monthOf(found[need - 1].completedAt)) break;
    for (const i of await readList(store, key)) {
      if (!onList.has(i.id) && isClosed(i) && match(i)) found.push(i);
    }
  }
  found.sort(newestFirst);
  return page(found);
}
