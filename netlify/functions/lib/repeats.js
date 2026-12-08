import { addDaysIso, datesBetween, isIsoDate, parseRule, shortRule } from '../../../shared/repeats.js';
import { findProject, loadWork, saveWork } from './work.js';

// Repeating tasks. A person can have a task that comes back on the same day every month ("the 10th") or the
// same weekday every week ("Monday"). Private to the account, like the rest of the work list.
//
// A repeating task is stored once, as a "series". There is no clock running on the server, so each day's
// task is created the first time the person's list is opened on or after that day: a fresh, separate task
// for every scheduled day, whether or not the one before it was finished. Each task starts with a blank note.
//
// Catching up: if nobody opens the list for a while, the days that were missed are created too, but only
// as far back as CATCH_UP_DAYS, so a long vacation does not bury the list.

export const MAX_SERIES = 50;
export const CATCH_UP_DAYS = 35;
const DAY = 24 * 60 * 60 * 1000;

export const repeatsKey = (username) => `repeats:${String(username).toLowerCase()}`;

export async function loadRepeats(store, username) {
  const list = await store.get(repeatsKey(username), { type: 'json' });
  return Array.isArray(list) ? list : [];
}

const saveRepeats = (store, username, list) => store.setJSON(repeatsKey(username), list);

// The server has no way to know the person's local date, so the page sends it. A date more than a couple of days
// from the server's own clock is not believed, so a bad or forged value cannot create tasks far in the future.
export function plausibleToday(str, now = Date.now()) {
  return isIsoDate(str) && Math.abs(Date.parse(`${str}T12:00:00Z`) - now) <= 2.5 * DAY;
}

const clip = (v, n) => (typeof v === 'string' ? v.trim().slice(0, n) : '');

// Starts a new repeating task. Returns { repeat } or { error }. `today` is the person's local date, which
// is the first day the series can land on (if today matches the rule, today's task is created at once).
export async function addRepeat(store, username, input, projects, today) {
  const title = clip(input.title, 200);
  if (!title) return { error: 'A title is required' };
  const { rule, error } = parseRule(input.repeat);
  if (error) return { error };
  if (!isIsoDate(today)) return { error: 'The date today is required' };
  let project = '';
  if (input.project) {
    const found = findProject(projects, input.project);
    if (!found) {
      const names = projects.filter((p) => p.status !== 'archived').map((p) => `${p.id} (${p.name})`).join('; ');
      return { error: `No active project matches "${input.project}". Active projects: ${names || 'none'}` };
    }
    project = found.id;
  }
  const list = await loadRepeats(store, username);
  if (list.length >= MAX_SERIES) return { error: `You can have up to ${MAX_SERIES} repeating tasks. Stop one first.` };
  const repeat = {
    id: crypto.randomUUID().slice(0, 8),
    title,
    project,
    rule,
    startDate: today,
    through: addDaysIso(today, -1),
    createdAt: new Date().toISOString(),
    createdBy: input.createdBy === 'assistant' ? 'assistant' : 'you',
  };
  list.push(repeat);
  await saveRepeats(store, username, list);
  return { repeat };
}

// Stops a series. Tasks it already made stay on the list as ordinary tasks.
export async function removeRepeat(store, username, id) {
  const list = await loadRepeats(store, username);
  const target = list.find((r) => r.id === id);
  if (!target) return { error: `No repeating task with id "${id}"` };
  await saveRepeats(store, username, list.filter((r) => r.id !== id));
  return { repeat: target };
}

// Creates every task that is due up to `today` and not made yet. Safe to run as often as you like: a day's
// task has a fixed id (series id + date), so running twice, or from two open tabs, never makes a copy.
export async function materialize(store, username, today) {
  const series = await loadRepeats(store, username);
  const behind = series.filter((r) => r.through < today);
  if (!behind.length) return { created: [] };

  const floor = addDaysIso(today, -(CATCH_UP_DAYS - 1));
  let items = null;
  const created = [];
  for (const r of behind) {
    const after = [r.through, addDaysIso(r.startDate, -1), addDaysIso(floor, -1)].sort().pop(); // the latest of the three
    for (const date of datesBetween(r.rule, after, today)) {
      const id = `${r.id}-${date}`;
      if (!items) items = await loadWork(store, username);
      if (items.some((i) => i.id === id)) continue;
      const now = new Date().toISOString();
      const item = {
        id, kind: 'task', title: r.title, notes: '', due: date, time: '', project: r.project || '', status: 'open',
        createdAt: now, createdBy: 'repeat', seriesId: r.id, repeatLabel: shortRule(r.rule), updatedAt: now,
      };
      items.push(item);
      created.push(item);
    }
    r.through = today;
  }
  // Tasks first, then the record that they were made. If this stops in between, the next run finds the tasks
  // already there (same ids) and simply moves the record forward.
  if (created.length) await saveWork(store, username, items);
  await saveRepeats(store, username, series);
  return { created };
}
