// Activity feed: the Hub's inbox for events sent by the other Dinto apps (Spec Deep Search first).
//
// This file holds the logic only (checking what arrives, storing it, reading it back). It never
// touches Netlify itself: the store is passed in, so the tests can use an in-memory one.
// netlify/functions/feed.js is the thin entry point that connects it to Netlify Blobs and sign-in.
//
// What is stored (blob store "dinto-hub-feed"):
//   ev/<hash>            the whole event as received (checked and trimmed). Written last, so its
//                        presence means "this event is complete" and a re-send is ignored.
//   ix/<inverted-time>-<hash>   a small summary used for the list, newest first.
//   meta/status          when each app last sent something (so the Hub can show the link is alive).
// <hash> is made from the app name and the event id, so sending the same event twice (a retry, or
// "Send everything so far" run again) never creates a duplicate.
import crypto from 'node:crypto';
import { timingSafeStringEqual } from './auth.js';

export const FEED_SCHEMA = 'dinto.hub.event/1';
export const STORE_NAME = 'dinto-hub-feed';

export const LIMITS = {
  bodyChars: 1_500_000, // one request
  events: 100, // events in one request (Spec Deep Search sends 25 at most)
  dataChars: 40_000, // one event's data (a question and answer are about 5,000)
  scan: 600, // most summaries read for one list request when a filter is used
};

const FILTER_KINDS = ['ask', 'review', 'docs', 'standards'];
const APP_RE = /^[a-z0-9][a-z0-9._-]{0,48}$/;
const EVENT_RE = /^[a-z][a-z0-9_.-]{0,59}$/i;
const HASH_RE = /^[a-f0-9]{32}$/;
const MIN_KEY = 16;

// ---- small helpers -------------------------------------------------------------------------------
const isObj = (v) => v && typeof v === 'object' && !Array.isArray(v);
const text = (v, max) => (typeof v === 'string' ? v : typeof v === 'number' ? String(v) : '').slice(0, max);
const pad = (n) => String(Math.max(0, n)).padStart(13, '0');

export const hashOf = (app, id) => crypto.createHash('sha256').update(`${app}\n${id}`).digest('hex').slice(0, 32);
export const invKey = (ms, hash) => `ix/${pad(9_999_999_999_999 - ms)}-${hash}`;
export const appLabel = (app) => String(app || '').split(/[-_.]+/).filter(Boolean).map((w) => w[0].toUpperCase() + w.slice(1)).join(' ');

// ---- the key the other apps must send ------------------------------------------------------------
/** HUB_API_KEY may hold one key, or several separated by commas (one per app, easy to rotate). */
export function configuredKeys(env = process.env) {
  return String(env.HUB_API_KEY || '').split(/[\s,]+/).map((k) => k.trim()).filter(Boolean);
}

/** Returns null when the request carries a valid key, otherwise { status, error }. */
export function checkKey(headers, env = process.env) {
  const keys = configuredKeys(env);
  if (!keys.length) return { status: 503, error: 'The feed is not set up yet: add HUB_API_KEY to the Hub site settings.' };
  if (keys.some((k) => k.length < MIN_KEY)) return { status: 503, error: `Every HUB_API_KEY must be at least ${MIN_KEY} characters.` };
  const bearer = /^Bearer\s+(.+)$/i.exec(headers.get('authorization') || '');
  const given = (bearer ? bearer[1] : headers.get('x-api-key') || '').trim();
  let ok = false;
  for (const k of keys) if (timingSafeStringEqual(given, k)) ok = true; // no early exit
  return ok ? null : { status: 401, error: 'Missing or wrong API key.' };
}

// ---- who may read the feed -----------------------------------------------------------------------
/** FEED_VISIBLE_TO = "admin" (default) or "signed-in" (admins and viewers). */
export function canRead(session, env = process.env) {
  if (!session) return { ok: false, status: 401, error: 'Sign in to see the activity feed.' };
  const mode = String(env.FEED_VISIBLE_TO || 'admin').trim().toLowerCase();
  if (mode === 'signed-in' || session.role === 'admin') return { ok: true };
  return { ok: false, status: 403, error: 'The activity feed is limited to admins.' };
}

// ---- checking what arrives -----------------------------------------------------------------------
function cleanPerson(v) {
  if (!isObj(v)) return null;
  const out = { id: text(v.id, 80), username: text(v.username, 80), name: text(v.name, 120) };
  return out.id || out.username || out.name ? out : null;
}
function cleanProject(v) {
  if (!isObj(v)) return null;
  const out = { id: text(v.id, 80), name: text(v.name, 200) };
  return out.id || out.name ? out : null;
}

/** One raw event -> the record we store, or { error }. */
export function checkEvent(raw, app, sentAtMs, now) {
  if (!isObj(raw)) return { error: 'not an object' };
  const id = text(raw.id, 301);
  if (!id || id.length > 300) return { error: 'missing or too long id' };
  const event = text(raw.event, 61);
  if (!EVENT_RE.test(event)) return { error: 'bad event name' };
  let at = Date.parse(raw.occurredAt);
  if (!Number.isFinite(at) || at < Date.UTC(2000, 0, 1)) at = sentAtMs || now;
  if (at > now + 86_400_000) at = now; // a clock that runs ahead cannot pin an event to the top
  let data = isObj(raw.data) ? raw.data : null;
  let dataDropped = false;
  if (data) {
    let size = 0;
    try { size = JSON.stringify(data).length; } catch { size = Infinity; }
    if (size > LIMITS.dataChars) { data = null; dataDropped = true; }
  }
  const hash = hashOf(app, id);
  return { record: { v: 1, hash, app, id, event, occurredAt: new Date(at).toISOString(), at, actor: cleanPerson(raw.actor), project: cleanProject(raw.project), data, ...(dataDropped ? { dataDropped: true } : {}) } };
}

/** Parse and check a whole request body. Returns { app, sentAtMs, records, rejected } or { error }. */
export function checkPayload(body, now = Date.now()) {
  let p;
  try { p = JSON.parse(body); } catch { return { error: 'The request body is not valid JSON.' }; }
  if (!isObj(p) || p.schema !== FEED_SCHEMA) return { error: `Unsupported schema (expected ${FEED_SCHEMA}).` };
  const app = text(p.app, 60).trim().toLowerCase();
  if (!APP_RE.test(app)) return { error: 'The app name is missing or not valid (letters, digits, dot, dash, underscore).' };
  if (!Array.isArray(p.events) || !p.events.length) return { error: 'No events in the request.' };
  if (p.events.length > LIMITS.events) return { error: `Too many events in one request (limit ${LIMITS.events}).` };
  const sent = Date.parse(p.sentAt);
  const sentAtMs = Number.isFinite(sent) && sent <= now + 86_400_000 ? sent : now;
  const records = [];
  const rejected = [];
  p.events.forEach((raw, i) => {
    const r = checkEvent(raw, app, sentAtMs, now);
    if (r.record) records.push(r.record);
    else rejected.push({ index: i, reason: r.error });
  });
  return { app, sentAtMs, records, rejected };
}

// ---- turning an event into a line of text ---------------------------------------------------------
const DOC_LABEL = { project: 'Project spec added', other: 'Other spec added' };
const HISTORY_LABEL = { question: 'Question', submittal_review: 'Submittal pre-review', rfi: 'RFI check', conflict_scan: 'Conflict scan' };
const HISTORY_KIND = { question: 'ask', conflict_scan: 'ask', submittal_review: 'review', rfi: 'review' };
const humanize = (s) => { const t = String(s || '').replace(/[._-]+/g, ' ').trim(); return t ? t[0].toUpperCase() + t.slice(1) : 'Event'; };
const clip = (s, n) => { const t = String(s || '').replace(/\s+/g, ' ').trim(); return t.length > n ? `${t.slice(0, n - 1)}…` : t; };

/** What the list shows: { kind, label, title, note, attention }. kind is a filter group. */
export function describe(rec) {
  const d = isObj(rec.data) ? rec.data : {};
  switch (rec.event) {
    case 'history.created': {
      const t = String(d.type || '');
      return { kind: HISTORY_KIND[t] || 'ask', label: HISTORY_LABEL[t] || 'Entry', title: clip(d.title || d.question, 160), note: '', attention: false };
    }
    case 'history.updated': {
      const t = String(d.type || '');
      const outcome = [d.outcomeStatus, d.outcome].filter(Boolean).join(': ');
      return { kind: HISTORY_KIND[t] || 'ask', label: outcome ? 'Outcome recorded' : 'Entry updated', title: clip(d.title || d.question, 160), note: clip(outcome, 200), attention: false };
    }
    case 'document.created':
      return { kind: 'docs', label: DOC_LABEL[d.kind] || 'Document added', title: clip(d.title || d.filename, 160), note: d.pages ? `${d.pages} page${d.pages === 1 ? '' : 's'}${d.section ? ` · section ${d.section}` : ''}` : '', attention: false };
    case 'standard.created':
      return { kind: 'standards', label: 'Standard added', title: clip([d.name, d.publisher].filter(Boolean).join(' · '), 160), note: '', attention: false };
    case 'standard.revision_added':
      return { kind: 'standards', label: 'Revision added', title: clip(`${d.standardName || 'Standard'} · ${d.label || d.date || ''}`, 160), note: '', attention: false };
    case 'project.standard_pinned':
      return { kind: 'standards', label: 'Standard pinned', title: clip(`${d.standardName || 'Standard'} · revision ${d.revisionDate || ''}`, 160), note: d.basis ? `by ${String(d.basis).replace(/_/g, ' ')} date` : '', attention: false };
    case 'standard.update_detected':
      return { kind: 'standards', label: 'Update found', title: clip(`${d.standardName || 'Standard'}: ${d.summary || 'something changed online'}`, 200), note: '', attention: true };
    case 'standard.check_failed':
      return { kind: 'standards', label: 'Update check failed', title: clip(`${d.standardName || 'Standard'}: ${d.error || ''}`, 200), note: '', attention: false };
    case 'standard.checked':
      return { kind: 'standards', label: 'Update check', title: clip(`${d.standardName || 'Standard'}${d.changed ? ' · changes noted' : ' · nothing new'}`, 200), note: clip(d.note, 160), attention: false };
    case 'hub.test':
      return { kind: 'other', label: 'Connection test', title: clip(d.message || 'Test event', 160), note: '', attention: false };
    default:
      return { kind: 'other', label: humanize(rec.event), title: clip(d.title || d.name || d.message || d.summary || '', 160), note: '', attention: false };
  }
}

/** The small record kept for the list. */
export function summarize(rec) {
  return {
    hash: rec.hash, app: rec.app, appLabel: appLabel(rec.app), event: rec.event, occurredAt: rec.occurredAt,
    actor: rec.actor?.name || rec.actor?.username || '', project: rec.project?.name || '',
    ...describe(rec),
  };
}

// ---- storing -------------------------------------------------------------------------------------
async function inChunks(items, size, fn) {
  for (let i = 0; i < items.length; i += size) await Promise.all(items.slice(i, i + size).map(fn));
}

/** Store the events of one request. Returns { accepted, duplicates }. */
export async function ingest(store, { app, records }, now = Date.now()) {
  let accepted = 0;
  let duplicates = 0;
  const seen = new Set();
  const fresh = records.filter((r) => (seen.has(r.hash) ? false : seen.add(r.hash)));
  duplicates += records.length - fresh.length;
  await inChunks(fresh, 8, async (rec) => {
    if (await store.get(`ev/${rec.hash}`, { type: 'json' })) { duplicates += 1; return; }
    const full = { ...rec, receivedAt: new Date(now).toISOString() };
    await store.setJSON(invKey(rec.at, rec.hash), summarize(rec)); // list entry first ...
    await store.setJSON(`ev/${rec.hash}`, full); // ... the event itself last: it is the "complete" marker
    accepted += 1;
  });
  try {
    const cur = (await store.get('meta/status', { type: 'json' })) || { apps: {} };
    cur.apps = cur.apps || {};
    cur.lastReceivedAt = new Date(now).toISOString();
    cur.apps[app] = { lastReceivedAt: new Date(now).toISOString(), lastEventAt: fresh.length ? new Date(Math.max(...fresh.map((r) => r.at))).toISOString() : cur.apps[app]?.lastEventAt || '' };
    await store.setJSON('meta/status', cur);
  } catch { /* the status line is a convenience */ }
  return { accepted, duplicates };
}

// ---- reading -------------------------------------------------------------------------------------
async function* indexKeys(store, after) {
  for await (const page of store.list({ prefix: 'ix/', paginate: true })) {
    const keys = (page.blobs || []).map((b) => b.key).sort();
    for (const k of keys) if (!after || k > after) yield k;
  }
}

const matches = (s, kind, q) => {
  if (kind && s.kind !== kind) return false;
  if (!q) return true;
  const hay = `${s.title} ${s.note} ${s.label} ${s.actor} ${s.project} ${s.appLabel}`.toLowerCase();
  return q.split(/\s+/).every((w) => hay.includes(w));
};

/** One page of the list, newest first. cursor is the key of the last item already shown. */
export async function listFeed(store, { limit = 20, cursor = '', kind = '', q = '' } = {}) {
  limit = Math.min(100, Math.max(1, Number(limit) || 20));
  kind = FILTER_KINDS.includes(kind) ? kind : '';
  q = String(q || '').toLowerCase().trim().slice(0, 80);
  const filtered = !!(kind || q);
  const items = [];
  const seen = new Set();
  let scanned = 0;
  let last = '';
  let more = false;
  const batch = [];
  const flush = async () => {
    const got = await Promise.all(batch.map((k) => store.get(k, { type: 'json' }).catch(() => null)));
    got.forEach((s, i) => {
      if (!s || seen.has(s.hash)) return;
      seen.add(s.hash);
      if (matches(s, kind, q)) items.push({ ...s, cursor: batch[i] });
    });
    batch.length = 0;
  };
  for await (const key of indexKeys(store, cursor)) {
    if (items.length >= limit) { more = true; break; }
    if (scanned >= (filtered ? LIMITS.scan : limit)) { more = true; break; }
    batch.push(key);
    scanned += 1;
    last = key;
    if (batch.length >= 10) await flush();
  }
  if (batch.length) await flush();
  if (items.length > limit) { items.length = limit; more = true; }
  const nextCursor = more ? (items.length >= limit ? items[items.length - 1].cursor : last) : '';
  return { items: items.map(({ cursor: c, ...s }) => s), nextCursor };
}

export async function getEvent(store, hash) {
  if (!HASH_RE.test(String(hash || ''))) return null;
  return store.get(`ev/${hash}`, { type: 'json' });
}

export async function getStatus(store) {
  const s = (await store.get('meta/status', { type: 'json' })) || {};
  return {
    lastReceivedAt: s.lastReceivedAt || '',
    apps: Object.entries(s.apps || {}).map(([app, v]) => ({ app, appLabel: appLabel(app), lastReceivedAt: v.lastReceivedAt || '', lastEventAt: v.lastEventAt || '' })),
  };
}
