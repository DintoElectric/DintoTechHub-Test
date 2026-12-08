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
