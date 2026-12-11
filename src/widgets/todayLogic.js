// The date rules behind the Today box on Home. Kept apart from the React code so they can be tested.
// Dates are plain YYYY-MM-DD text in the person's own local time, the same as everywhere else in the Hub.

const pad = (n) => String(n).padStart(2, '0');
export const isoOf = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
export const localToday = (now = new Date()) => isoOf(now);

// Counting from noon keeps a daylight saving change from skipping or repeating a day.
export const addDays = (iso, n) => {
  const d = new Date(`${iso}T12:00:00`);
  d.setDate(d.getDate() + n);
  return isoOf(d);
};
export const tomorrowOf = (today) => addDays(today, 1);

// Earliest date first; within a day, things with a time come first, in time order.
const bySchedule = (a, b) =>
  (a.due || '').localeCompare(b.due || '')
  || (a.time || '99:99').localeCompare(b.time || '99:99')
  || String(a.createdAt || '').localeCompare(String(b.createdAt || ''));

// Sorts a person's open items into what the Today box shows:
//   overdue  open and dated before today
//   today    open and dated today
//   undated  open tasks and follow-ups with no date (appointments always have one)
export function splitToday(items, today) {
  const open = (items || []).filter((i) => i && i.status !== 'done');
  return {
    overdue: open.filter((i) => i.due && i.due < today).sort(bySchedule),
    today: open.filter((i) => i.due === today).sort(bySchedule),
    undated: open
      .filter((i) => !i.due && i.kind !== 'appointment')
      .sort((a, b) => String(a.createdAt || '').localeCompare(String(b.createdAt || ''))),
  };
}

// Finished items from the last few days (today counts as the first), newest first, so their notes can still be
// opened. The day is the person's own local day, taken from the moment the item was ticked off.
export const RECENT_DAYS = 7;
export function splitDone(items, today, days = RECENT_DAYS) {
  const oldest = addDays(today, -(days - 1));
  return (items || [])
    .filter((i) => {
      if (!i || i.status !== 'done' || !i.completedAt) return false;
      const when = new Date(i.completedAt);
      return !Number.isNaN(when.getTime()) && isoOf(when) >= oldest;
    })
    .sort((a, b) => String(b.completedAt).localeCompare(String(a.completedAt)));
}

// A project's page: this person's open items in that project (soonest first, the ones with no date after them) and the
// ones finished in the last week. Unlike the Today box this includes everything due later too.
export function splitProject(items, projectId, today) {
  const mine = (items || []).filter((i) => i && projectId && i.project === projectId);
  const open = mine.filter((i) => i.status !== 'done');
  return {
    open: [
      ...open.filter((i) => i.due).sort(bySchedule),
      ...open.filter((i) => !i.due).sort((a, b) => String(a.createdAt || '').localeCompare(String(b.createdAt || ''))),
    ],
    done: splitDone(mine, today),
  };
}

// ---- Chains: a task that was built as the next step after an earlier one ----

const byCreated = (a, b) => String(a.createdAt || '').localeCompare(String(b.createdAt || ''));

// A task is "linked" when it follows another task or another task follows it.
export function linkedIds(items) {
  const list = (items || []).filter(Boolean);
  const out = new Set();
  for (const i of list) {
    if (i.parentId) { out.add(i.id); out.add(i.parentId); }
  }
  return new Set(list.filter((i) => out.has(i.id)).map((i) => i.id));
}

// The title of the task this one follows, from the task itself if it is still there, otherwise from the
// title saved when the link was made.
export function parentTitleOf(items, item) {
  if (!item || !item.parentId) return '';
  const parent = (items || []).find((i) => i && i.id === item.parentId);
  return (parent && parent.title) || item.parentTitle || '';
}

// Every step of the chain this task belongs to, first step first, each with how far in it sits (depth) and
// whether it is the task asked about. If the first step is gone (deleted, or finished too long ago to be
// kept) a placeholder with the saved title stands in for it. Returns null for a task that is not in a chain.
export function chainOf(items, id) {
  const list = (items || []).filter(Boolean);
  const byId = new Map(list.map((i) => [i.id, i]));
  const me = byId.get(id);
  if (!me) return null;

  const kids = new Map();
  for (const i of list) {
    if (i.parentId && byId.has(i.parentId)) {
      if (!kids.has(i.parentId)) kids.set(i.parentId, []);
      kids.get(i.parentId).push(i);
    }
  }

  let root = me;
  const seen = new Set([me.id]);
  while (root.parentId && byId.has(root.parentId) && !seen.has(root.parentId)) {
    root = byId.get(root.parentId);
    seen.add(root.id);
  }

  const steps = [];
  const gone = root.parentId && !byId.has(root.parentId);
  if (gone) steps.push({ id: `gone-${root.id}`, title: root.parentTitle || 'An earlier task', missing: true, depth: 0, current: false });
  const base = gone ? 1 : 0;
  const visited = new Set();
  const walk = (node, depth) => {
    if (visited.has(node.id)) return;
    visited.add(node.id);
    steps.push({
      id: node.id, title: node.title, status: node.status, due: node.due || '', time: node.time || '',
      completedAt: node.completedAt || '', notes: node.notes || '', depth: depth + base, current: node.id === id, missing: false,
    });
    (kids.get(node.id) || []).sort(byCreated).forEach((k) => walk(k, depth + 1));
  };
  walk(root, 0);
  return steps.length > 1 ? steps : null;
}
