import { buildItem, loadWork, saveWork } from './work.js';
import { loadUsers } from './users.js';

// Giving a task to someone else.
//
// Each person's task list is one saved blob that only that person's own requests write to. If one person wrote
// straight into another's list while the owner was ticking something off, one of the two changes could be lost.
// So a task given to someone else never touches their list. It is left in a small, separate hand-off slot of its
// own, and moves onto their list the next time they open it, in a step that only they run. Every slot is its own
// saved item, so two people handing tasks to the same person at the same moment cannot overwrite each other.
//
//   assign-in:<to>:<id>    a task waiting to arrive on <to>'s list
//   assign-out:<by>:<id>   a note for the person who gave it, so they can follow it. It only points at the task;
//                          the title, date, status and notes are always read from the task itself, on the list
//                          of whoever holds it now.
//
// Only a task or a follow-up can be given away. An appointment stays on its owner's calendar.

export const ASSIGNABLE_KINDS = ['task', 'followup'];
const MAX_RECEIVE = 50;
const MAX_TRACKED = 100;
const DAY = 24 * 60 * 60 * 1000;
const TRACK_DONE_FOR = 30 * DAY; // a finished task stays in the giver's follow list this long

const lower = (s) => String(s || '').toLowerCase();
const inboxPrefix = (to) => `assign-in:${lower(to)}:`;
export const inboxKey = (to, id) => `${inboxPrefix(to)}${id}`;
const outPrefix = (by) => `assign-out:${lower(by)}:`;
export const outKey = (by, id) => `${outPrefix(by)}${id}`;

// Ids of tasks that change hands are always new, and longer than ordinary ones, so one can never collide with
// something already on the other person's list.
const mintId = () => crypto.randomUUID().replace(/-/g, '').slice(0, 12);

// ---- Who a task can go to ---------------------------------------------------------------

// Everyone with a task list: every account except view-only ones, and the main administrator.
export async function loadPeople(store) {
  const users = await loadUsers(store);
  const people = users.filter((u) => u.role !== 'viewer').map((u) => ({ username: u.username, profile: u.profile || '' }));
  const root = process.env.ADMIN_USERNAME;
  if (root && !users.some((u) => lower(u.username) === lower(root))) people.unshift({ username: root, profile: 'Administrator' });
  return people;
}

const describePeople = (people) => people.map((p) => (p.profile ? `${p.username} (${p.profile})` : p.username)).join(', ');

// Finds the person a name means: the exact username, or a start or part of it that only one person fits.
// Returns { person } or { error } (the error names the choices, so the Assistant can ask).
export function resolvePerson(people, wanted, me) {
  const w = lower(wanted).trim();
  if (!w) return { error: 'Say who to give it to.' };
  const others = people.filter((p) => lower(p.username) !== lower(me));
  const hint = others.length ? `People you can give tasks to: ${describePeople(others)}.` : 'There is nobody else with an account yet.';
  const exact = people.find((p) => lower(p.username) === w);
  const pool = exact ? [exact] : [
    people.filter((p) => lower(p.username).startsWith(w)),
    people.filter((p) => lower(p.username).includes(w)),
  ].find((m) => m.length) || [];
  if (pool.length > 1) return { error: `"${wanted}" fits more than one person: ${describePeople(pool)}. Use the full username.` };
  if (!pool.length) return { error: `No one with an account matches "${wanted}". ${hint}` };
  if (lower(pool[0].username) === lower(me)) return { error: 'That is you. Leave the assignee out to keep it on your own list.' };
  return { person: pool[0] };
}

const pointerOf = (item, to) => ({ id: item.id, to, title: item.title, due: item.due || '', time: item.time || '', assignedAt: item.assignedAt });

// ---- Giving a new task ------------------------------------------------------------------

// `me` is the signed-in username. Returns { item, person } or { error }.
export async function assignNew(store, me, input, projects) {
  const { person, error: who } = resolvePerson(await loadPeople(store), input.to, me);
  if (who) return { error: who };
  const kind = input.kind || 'task';
  if (!ASSIGNABLE_KINDS.includes(kind)) return { error: 'Only a task or a follow-up can be given to someone else. An appointment stays on your own calendar.' };
  const { item, error } = buildItem({ ...input, kind }, null, projects, []);
  if (error) return { error };
  item.id = mintId();
  item.assignedBy = me;
  item.assignedAt = new Date().toISOString();
  // The note for the giver goes first: if the second write failed, the task would be on someone's list with nobody
  // following it. A note with no task is harmless; it is dropped the first time the list is read.
  await store.setJSON(outKey(me, item.id), pointerOf(item, person.username));
  await store.setJSON(inboxKey(person.username, item.id), item);
  return { item, person };
}

// ---- Receiving ---------------------------------------------------------------------------

const arrivedItem = (e) => {
  const out = {
    id: String(e.id), kind: ASSIGNABLE_KINDS.includes(e.kind) ? e.kind : 'task', title: String(e.title).slice(0, 200),
    notes: typeof e.notes === 'string' ? e.notes.slice(0, 2000) : '', due: typeof e.due === 'string' ? e.due : '', time: typeof e.time === 'string' ? e.time : '',
    project: typeof e.project === 'string' ? e.project : '', status: 'open',
    createdAt: e.createdAt || new Date().toISOString(), createdBy: e.createdBy || 'you', updatedAt: new Date().toISOString(),
  };
  for (const k of ['assignedBy', 'assignedAt', 'passedBy', 'returnedBy', 'parentTitle']) if (typeof e[k] === 'string' && e[k]) out[k] = e[k];
  return out;
};

// Moves anything waiting in this person's hand-off slots onto their list. Called whenever the list is opened.
// Safe to run twice: a task already on the list is not added again, and the slot is cleared afterwards.
export async function receiveAssigned(store, username) {
  const { blobs } = await store.list({ prefix: inboxPrefix(username) });
  if (!blobs.length) return { received: 0 };
  const keys = blobs.slice(0, MAX_RECEIVE).map((b) => b.key);
  const arrived = [];
  for (const key of keys) {
    const e = await store.get(key, { type: 'json' }).catch(() => null);
    if (e && typeof e === 'object' && e.id && typeof e.title === 'string' && e.title.trim()) arrived.push(arrivedItem(e));
  }
  const items = await loadWork(store, username);
  const fresh = arrived.filter((e) => !items.some((i) => i.id === e.id));
  if (fresh.length) await saveWork(store, username, [...items, ...fresh]);
  await Promise.all(keys.map((k) => store.delete(k)));
  return { received: fresh.length };
}

// ---- Following what you gave away -------------------------------------------------------

// What the person who gave tasks away sees: each task they gave that is still out there, with its live status.
// Returns entries: { id, title, to, toProfile, status, due, time, project, completedAt, notes, assignedAt, passedBy, pending }.
export async function trackAssigned(store, me) {
  const { blobs } = await store.list({ prefix: outPrefix(me) });
  const people = await loadPeople(store);
  const lists = new Map();
  const listOf = (to) => {
    if (!lists.has(to)) lists.set(to, loadWork(store, to));
    return lists.get(to);
  };
  const entries = [];
  for (const b of blobs.slice(0, MAX_TRACKED)) {
    const p = await store.get(b.key, { type: 'json' }).catch(() => null);
    if (!p || !p.id || !p.to) { await store.delete(b.key); continue; }
    const toProfile = people.find((x) => lower(x.username) === lower(p.to))?.profile || '';
    const task = (await listOf(p.to)).find((i) => i.id === p.id);
    if (task) {
      const stillMine = lower(task.assignedBy) === lower(me);
      const stale = task.status === 'done' && Date.now() - Date.parse(task.completedAt || 0) > TRACK_DONE_FOR;
      if (!stillMine || stale) { await store.delete(b.key); continue; }
      entries.push({
        id: task.id, title: task.title, to: p.to, toProfile, status: task.status, due: task.due || '', time: task.time || '', project: task.project || '',
        completedAt: task.completedAt || '', notes: task.notes || '', assignedAt: task.assignedAt || p.assignedAt || '', passedBy: task.passedBy || '', pending: false,
      });
      continue;
    }
    // Not on their list yet: still waiting in their hand-off slot, or gone (deleted, or aged out).
    const waiting = await store.get(inboxKey(p.to, p.id), { type: 'json' }).catch(() => null);
    if (waiting) {
      entries.push({
        id: p.id, title: p.title, to: p.to, toProfile, status: 'open', due: p.due || '', time: p.time || '', project: typeof waiting.project === 'string' ? waiting.project : '', completedAt: '', notes: '', assignedAt: p.assignedAt || '', passedBy: '', pending: true,
      });
    } else {
      await store.delete(b.key);
    }
  }
  const open = entries.filter((e) => e.status !== 'done').sort((a, b) => (a.due || '9999-99-99').localeCompare(b.due || '9999-99-99') || String(a.assignedAt).localeCompare(String(b.assignedAt)));
  const done = entries.filter((e) => e.status === 'done').sort((a, b) => String(b.completedAt).localeCompare(String(a.completedAt)));
  return [...open, ...done];
}

// ---- Passing a task on, or sending it back -----------------------------------------------

// Moves an open task or follow-up from the signed-in person's list to someone else's. If the person you give it to is
// the one who gave it to you, it goes back to them as their own task again. Otherwise whoever first gave it
// keeps following it, now on the new person's list. Returns { person, sentBack, items } or { error }.
export async function handOff(store, me, id, wanted) {
  const items = await loadWork(store, me);
  const item = items.find((i) => i.id === id);
  if (!item) return { error: `No item with id "${id}"` };
  if (item.status === 'done') return { error: 'A finished task cannot be handed off. Reopen it first.' };
  if (!ASSIGNABLE_KINDS.includes(item.kind)) return { error: 'Only a task or a follow-up can be given to someone else.' };
  const { person, error: who } = resolvePerson(await loadPeople(store), wanted, me);
  if (who) return { error: who };

  const giver = item.assignedBy || me;
  const sentBack = !!item.assignedBy && lower(person.username) === lower(item.assignedBy);
  const now = new Date().toISOString();
  const moved = {
    id: mintId(), kind: item.kind, title: item.title, notes: item.notes || '', due: item.due || '', time: item.time || '', project: item.project || '',
    status: 'open', createdAt: item.createdAt, createdBy: item.createdBy || 'you', updatedAt: now,
  };
  if (item.parentTitle) moved.parentTitle = item.parentTitle; // the task it followed stays on the old list; its title still reads
  if (sentBack) {
    moved.returnedBy = me;
  } else {
    moved.assignedBy = giver;
    moved.assignedAt = item.assignedBy ? (item.assignedAt || now) : now;
    if (giver !== me) moved.passedBy = me;
  }
  await store.setJSON(inboxKey(person.username, moved.id), moved);
  if (!sentBack) await store.setJSON(outKey(giver, moved.id), pointerOf(moved, person.username));
  if (item.assignedBy) await store.delete(outKey(item.assignedBy, item.id));
  const rest = items.filter((i) => i.id !== id);
  await saveWork(store, me, rest);
  return { person, sentBack, item: moved, items: rest };
}
