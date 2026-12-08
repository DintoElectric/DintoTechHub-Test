// How repeating tasks work, shared by the server (which creates each day's task), the Assistant (which
// accepts "every month on the 10th") and the pages (which describe a rule in words).
//
// A rule is one of:
//   { type: 'monthly', day: 1-31 }   the same day number every month. In a month that is too short
//                                    (day 31 in April, day 30 in February) it falls on the last day.
//   { type: 'weekly',  day: 0-6 }    the same weekday every week, 0 = Sunday.
//
// Dates are plain YYYY-MM-DD text in the person's own local time, the same as everywhere else in the Hub.

export const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

const pad = (n) => String(n).padStart(2, '0');
const isoOf = (d) => `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
const parts = (iso) => iso.split('-').map(Number);
// Everything here works on the calendar date alone (noon UTC), so time zones and daylight saving cannot move a day.
const at = (iso) => new Date(`${iso}T12:00:00Z`);

export const isIsoDate = (s) => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s) && isoOf(at(s)) === s;
export const addDaysIso = (iso, n) => { const d = at(iso); d.setUTCDate(d.getUTCDate() + n); return isoOf(d); };
export const daysInMonth = (year, month) => new Date(Date.UTC(year, month, 0)).getUTCDate(); // month is 1-12
export const weekdayIndex = (iso) => at(iso).getUTCDay();

export function ordinal(n) {
  const v = n % 100;
  if (v >= 11 && v <= 13) return `${n}th`;
  return `${n}${({ 1: 'st', 2: 'nd', 3: 'rd' })[n % 10] || 'th'}`;
}

// Accepts what a form or the Assistant might send and returns { rule } or { error }.
// Weekdays can be a number (0-6) or a name ("monday", "Mon"); a month day can be a number or text like "10th".
export function parseRule(input) {
  if (!input || typeof input !== 'object') return { error: 'A repeat needs a type (monthly or weekly) and a day' };
  const type = String(input.type ?? input.frequency ?? '').trim().toLowerCase();
  const raw = input.day;
  if (type === 'monthly' || type === 'month') {
    const n = typeof raw === 'number' ? raw : Number(String(raw ?? '').trim().replace(/(st|nd|rd|th)$/i, ''));
    if (!Number.isInteger(n) || n < 1 || n > 31) return { error: 'A monthly repeat needs a day of the month from 1 to 31' };
    return { rule: { type: 'monthly', day: n } };
  }
  if (type === 'weekly' || type === 'week') {
    let n = -1;
    if (typeof raw === 'number' || /^\d$/.test(String(raw ?? '').trim())) n = Number(raw);
    else {
      const w = String(raw ?? '').trim().toLowerCase();
      if (w.length >= 3) n = WEEKDAYS.findIndex((name) => name.toLowerCase().startsWith(w));
    }
    if (!Number.isInteger(n) || n < 0 || n > 6) return { error: 'A weekly repeat needs a day of the week, like Monday' };
    return { rule: { type: 'weekly', day: n } };
  }
  return { error: 'A repeat must be monthly (a day of the month) or weekly (a day of the week)' };
}

export function occursOn(rule, iso) {
  if (!rule || !isIsoDate(iso)) return false;
  if (rule.type === 'weekly') return weekdayIndex(iso) === rule.day;
  if (rule.type === 'monthly') {
    const [y, m, d] = parts(iso);
    return d === Math.min(rule.day, daysInMonth(y, m));
  }
  return false;
}

// The first date on or after `fromIso` that the rule lands on.
export function nextOn(rule, fromIso) {
  if (!rule || !isIsoDate(fromIso)) return '';
  let d = fromIso;
  for (let i = 0; i < 400; i += 1) {
    if (occursOn(rule, d)) return d;
    d = addDaysIso(d, 1);
  }
  return '';
}

// Every date after `afterIso` up to and including `throughIso` that the rule lands on, oldest first.
export function datesBetween(rule, afterIso, throughIso) {
  const out = [];
  if (!isIsoDate(afterIso) || !isIsoDate(throughIso)) return out;
  let d = addDaysIso(afterIso, 1);
  for (let i = 0; i < 800 && d <= throughIso; i += 1) {
    if (occursOn(rule, d)) out.push(d);
    d = addDaysIso(d, 1);
  }
  return out;
}

export function describeRule(rule) {
  if (!rule) return '';
  if (rule.type === 'weekly') return `Every ${WEEKDAYS[rule.day]}`;
  if (rule.type === 'monthly') return rule.day >= 29 ? `Monthly on the ${ordinal(rule.day)} (or the last day of a shorter month)` : `Monthly on the ${ordinal(rule.day)}`;
  return '';
}

// A shorter form for a small label on a task row.
export function shortRule(rule) {
  if (!rule) return '';
  if (rule.type === 'weekly') return `Weekly, ${WEEKDAYS[rule.day]}`;
  if (rule.type === 'monthly') return `Monthly, ${ordinal(rule.day)}`;
  return '';
}
