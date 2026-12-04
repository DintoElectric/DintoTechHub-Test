// Tests for the Hub's activity feed.  Run with:  node --test test/
import test from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import { mkdtempSync, rmSync } from 'node:fs';
import {
  FEED_SCHEMA, LIMITS, canRead, checkKey, checkPayload, describe, getEvent, getStatus, hashOf, ingest, listFeed,
} from '../netlify/functions/lib/feed-core.js';

// ---- an in-memory store that pages its list like the real one ----------------------------------
function memoryStore(pageSize = 3) {
  const m = new Map();
  return {
    m,
    async get(key) { return m.has(key) ? structuredClone(m.get(key)) : null; },
    async setJSON(key, v) { m.set(key, structuredClone(v)); },
    list({ prefix = '' } = {}) {
      const keys = [...m.keys()].filter((k) => k.startsWith(prefix)).sort();
      return (async function* () {
        for (let i = 0; i < keys.length; i += pageSize) yield { blobs: keys.slice(i, i + pageSize).map((key) => ({ key, etag: 'x' })), directories: [] };
      })();
    },
  };
}
const headers = (o) => new Headers(o);
const KEY = 'a-long-random-key-1234567890';
const env = { HUB_API_KEY: KEY };
const ev = (id, event, data, over = {}) => ({ id, event, occurredAt: '2026-12-01T12:00:00.000Z', actor: { id: 'u1', username: 'john', name: 'John' }, project: { id: 'p1', name: 'Osborn Labs' }, data, ...over });
const body = (events, over = {}) => JSON.stringify({ schema: FEED_SCHEMA, app: 'spec-deep-search', sentAt: '2026-12-04T15:00:00.000Z', events, ...over });
const go = async (store, events, over) => { const p = checkPayload(body(events, over), Date.parse('2026-12-04T16:00:00Z')); assert.ok(!p.error, p.error); return ingest(store, p); };

test('the API key: missing setup, weak key, wrong key, Bearer, x-api-key, several keys', () => {
  assert.equal(checkKey(headers({ authorization: `Bearer ${KEY}` }), {}).status, 503);
  assert.equal(checkKey(headers({ authorization: 'Bearer short' }), { HUB_API_KEY: 'short' }).status, 503);
  assert.equal(checkKey(headers({ authorization: 'Bearer nope-nope-nope-nope-nope' }), env).status, 401);
  assert.equal(checkKey(headers({}), env).status, 401);
  assert.equal(checkKey(headers({ authorization: `Bearer ${KEY}` }), env), null);
  assert.equal(checkKey(headers({ authorization: `bearer ${KEY}` }), env), null);
  assert.equal(checkKey(headers({ 'x-api-key': KEY }), env), null);
  const two = { HUB_API_KEY: ` ${KEY}, second-key-for-another-app-99 ` };
  assert.equal(checkKey(headers({ 'x-api-key': 'second-key-for-another-app-99' }), two), null);
  assert.equal(checkKey(headers({ 'x-api-key': KEY }), two), null);
  assert.equal(checkKey(headers({ 'x-api-key': `${KEY}x` }), two).status, 401);
});

test('who may read: nobody signed out, admins always, viewers only when allowed', () => {
  assert.equal(canRead(null, {}).status, 401);
  assert.equal(canRead({ role: 'viewer' }, {}).status, 403);
  assert.equal(canRead({ role: 'admin' }, {}).ok, true);
  assert.equal(canRead({ role: 'viewer' }, { FEED_VISIBLE_TO: 'signed-in' }).ok, true);
  assert.equal(canRead({ role: 'viewer' }, { FEED_VISIBLE_TO: 'ADMIN' }).ok, false);
});

test('the payload is checked: JSON, schema, app, events, limits, clock, size', () => {
  const now = Date.parse('2026-12-04T16:00:00Z');
  assert.match(checkPayload('{nope', now).error, /valid JSON/);
  assert.match(checkPayload(body([ev('1', 'hub.test', {})], { schema: 'other/1' }), now).error, /schema/);
  assert.match(checkPayload(body([ev('1', 'hub.test', {})], { app: 'Bad App!' }), now).error, /app name/);
  assert.match(checkPayload(body([]), now).error, /No events/);
  assert.match(checkPayload(body(Array.from({ length: LIMITS.events + 1 }, (_, i) => ev(String(i), 'hub.test', {}))), now).error, /Too many/);

  const p = checkPayload(body([
    ev('ok-1', 'history.created', { title: 'T' }),
    { event: 'no-id' },
    ev('bad name', 'has space', {}),
    'string',
    ev('future', 'hub.test', {}, { occurredAt: '2031-01-01T00:00:00Z' }),
    ev('nodate', 'hub.test', {}, { occurredAt: 'whenever' }),
    ev('big', 'history.created', { answer: 'x'.repeat(LIMITS.dataChars + 10) }),
    ev('long-id-'.padEnd(305, 'x'), 'hub.test', {}),
  ]), now);
  assert.equal(p.records.length, 4);
  assert.equal(p.rejected.length, 4);
  const byId = Object.fromEntries(p.records.map((r) => [r.id, r]));
  assert.equal(byId.future.occurredAt, new Date(now).toISOString(), 'a clock that runs ahead is clamped to now');
  assert.equal(byId.nodate.occurredAt, '2026-12-04T15:00:00.000Z', 'a missing date falls back to the time it was sent');
  assert.equal(byId.big.data, null);
  assert.equal(byId.big.dataDropped, true);
  assert.equal(p.app, 'spec-deep-search');
});

test('storing: newest first by when it happened, never duplicated, apps kept apart', async () => {
  const store = memoryStore();
  const r1 = await go(store, [
    ev('a', 'history.created', { type: 'question', title: 'Old question' }, { occurredAt: '2026-11-01T10:00:00Z' }),
    ev('b', 'history.created', { type: 'rfi', title: 'New RFI' }, { occurredAt: '2026-12-03T10:00:00Z' }),
    ev('c', 'document.created', { kind: 'project', title: '26 05 33 Raceway', pages: 12 }, { occurredAt: '2026-11-20T10:00:00Z' }),
    ev('c', 'document.created', { kind: 'project', title: 'again in the same request' }, { occurredAt: '2026-11-20T10:00:00Z' }),
  ]);
  assert.deepEqual(r1, { accepted: 3, duplicates: 1 });

  const r2 = await go(store, [ev('a', 'history.created', { title: 'Old question' }, { occurredAt: '2026-11-01T10:00:05Z' })]);
  assert.deepEqual(r2, { accepted: 0, duplicates: 1 }, 'the same event again (even with a different timestamp) is ignored');

  const r3 = await go(store, [ev('a', 'history.created', { title: 'Same id, other app' })], { app: 'tally' });
  assert.equal(r3.accepted, 1);

  const all = await listFeed(store, { limit: 50 });
  assert.deepEqual(all.items.map((i) => i.title), ['New RFI', 'Same id, other app', '26 05 33 Raceway', 'Old question']);
  assert.equal(all.items[1].appLabel, 'Tally');
  assert.equal(all.nextCursor, '');
  assert.equal(all.items[0].label, 'RFI check');
  assert.equal(all.items[0].actor, 'John');
  assert.equal(all.items[0].project, 'Osborn Labs');
});

test('paging: a cursor walks the whole list once, in order, in pages smaller and larger than the store pages', async () => {
  const store = memoryStore(4);
  const events = Array.from({ length: 23 }, (_, i) => ev(`e${i}`, 'history.created', { type: 'question', title: `Q ${i}` }, { occurredAt: new Date(Date.UTC(2026, 10, 1, 0, i)).toISOString() }));
  await go(store, events);
  for (const size of [1, 5, 10, 23, 50]) {
    const seen = [];
    let cursor = '';
    for (let guard = 0; guard < 60; guard++) {
      const page = await listFeed(store, { limit: size, cursor });
      seen.push(...page.items.map((i) => i.title));
      if (!page.nextCursor) break;
      cursor = page.nextCursor;
    }
    assert.deepEqual(seen, events.map((_, i) => `Q ${22 - i}`), `page size ${size}`);
  }
});

test('filters and search run on the server and still page', async () => {
  const store = memoryStore(5);
  const events = [];
  for (let i = 0; i < 30; i++) {
    const at = new Date(Date.UTC(2026, 10, 1, 0, i)).toISOString();
    if (i % 3 === 0) events.push(ev(`d${i}`, 'document.created', { kind: 'other', title: `Yale spec ${i}`, pages: 4 }, { occurredAt: at }));
    else if (i % 3 === 1) events.push(ev(`r${i}`, 'history.created', { type: 'rfi', title: `Conduit RFI ${i}` }, { occurredAt: at }));
    else events.push(ev(`q${i}`, 'history.created', { type: 'question', title: `Conduit question ${i}` }, { occurredAt: at }));
  }
  await go(store, events);
  const docs = await listFeed(store, { kind: 'docs', limit: 4 });
  assert.equal(docs.items.length, 4);
  assert.ok(docs.items.every((i) => i.kind === 'docs'));
  assert.ok(docs.nextCursor);
  let n = docs.items.length;
  let cursor = docs.nextCursor;
  while (cursor) { const p = await listFeed(store, { kind: 'docs', limit: 4, cursor }); n += p.items.length; cursor = p.nextCursor; }
  assert.equal(n, 10);
  const rfi = await listFeed(store, { kind: 'review', limit: 50 });
  assert.equal(rfi.items.length, 10);
  const q = await listFeed(store, { q: 'conduit 28', limit: 50 });
  assert.deepEqual(q.items.map((i) => i.title), ['Conduit RFI 28']);
  assert.equal((await listFeed(store, { kind: 'nonsense', limit: 50 })).items.length, 30, 'an unknown filter is ignored');
});

test('one event can be opened in full; the hash must look like a hash', async () => {
  const store = memoryStore();
  await go(store, [ev('x1', 'history.created', { type: 'question', title: 'Q', question: 'What gauge?', answer: 'Twelve gauge.' })]);
  const rec = await getEvent(store, hashOf('spec-deep-search', 'x1'));
  assert.equal(rec.data.answer, 'Twelve gauge.');
  assert.ok(rec.receivedAt);
  assert.equal(await getEvent(store, '../../etc/passwd'), null);
  assert.equal(await getEvent(store, 'f'.repeat(32)), null);
  const st = await getStatus(store);
  assert.equal(st.apps[0].app, 'spec-deep-search');
  assert.equal(st.apps[0].appLabel, 'Spec Deep Search');
  assert.ok(st.lastReceivedAt);
});

test('every event Spec Deep Search sends gets a readable line', () => {
  const d = (event, data, extra = {}) => describe({ event, data, ...extra });
  assert.deepEqual(
    [d('history.created', { type: 'submittal_review', title: 'OML camera' }), d('history.created', { type: 'conflict_scan', title: 'Scan' })].map((x) => [x.kind, x.label]),
    [['review', 'Submittal pre-review'], ['ask', 'Conflict scan']],
  );
  assert.match(d('history.updated', { type: 'rfi', title: 'T', outcomeStatus: 'accepted', outcome: 'Architect confirmed' }).note, /accepted: Architect confirmed/);
  assert.equal(d('history.updated', { type: 'rfi', title: 'T' }).label, 'Entry updated');
  assert.deepEqual(d('document.created', { kind: 'other', title: 'Yale', pages: 1 }), { kind: 'docs', label: 'Other spec added', title: 'Yale', note: '1 page', attention: false });
  assert.equal(d('document.created', { kind: 'project', filename: 'a.pdf', pages: 3, section: '26 05 33' }).note, '3 pages · section 26 05 33');
  assert.equal(d('standard.created', { name: 'Yale Design Standards', publisher: 'Yale' }).title, 'Yale Design Standards · Yale');
  assert.equal(d('standard.revision_added', { standardName: 'Yale', label: 'Revision 09/01/2025' }).title, 'Yale · Revision 09/01/2025');
  assert.match(d('project.standard_pinned', { standardName: 'Yale', revisionDate: '2025-09-01', basis: 'award' }).note, /award date/);
  const upd = d('standard.update_detected', { standardName: 'Yale', summary: '2 newer files online' });
  assert.equal(upd.attention, true);
  assert.equal(d('standard.check_failed', { standardName: 'Yale', error: 'timeout' }).label, 'Update check failed');
  assert.match(d('standard.checked', { standardName: 'Yale', changed: false }).title, /nothing new/);
  assert.equal(d('hub.test', { message: 'Test event from Spec Deep Search' }).label, 'Connection test');
  assert.deepEqual([d('tally.count_saved', { title: 'Level 2' }).label, d('tally.count_saved', { title: 'Level 2' }).title], ['Tally count saved', 'Level 2']);
  assert.equal(d('anything', null).title, '');
});

// ---- the real function against the real Blobs API (a local Blobs server) -------------------------
test('POST and GET through feed.js with real sign-in cookies and the Netlify Blobs API', async (t) => {
  const { BlobsServer } = await import('@netlify/blobs/server');
  const dir = mkdtempSync(path.join(os.tmpdir(), 'hub-feed-'));
  const server = new BlobsServer({ directory: dir, token: 't0ken', port: 0 });
  const { port } = await server.start();
  const saved = { ...process.env };
  Object.assign(process.env, {
    NETLIFY_BLOBS_CONTEXT: Buffer.from(JSON.stringify({ edgeURL: `http://127.0.0.1:${port}`, uncachedEdgeURL: `http://127.0.0.1:${port}`, token: 't0ken', siteID: 'hub-test' })).toString('base64'),
    SESSION_SECRET: 'x'.repeat(40), HUB_API_KEY: KEY,
  });
  delete process.env.FEED_VISIBLE_TO;
  t.after(async () => { await server.stop(); rmSync(dir, { recursive: true, force: true }); process.env = saved; });

  const { default: feed } = await import('../netlify/functions/feed.js');
  const { createSessionCookie } = await import('../netlify/functions/lib/auth.js');
  const cookie = (role) => createSessionCookie({ username: role === 'admin' ? 'boss' : 'val', role }).split(';')[0];
  const post = (b, h = {}) => feed(new Request('https://hub.test/api/feed', { method: 'POST', headers: { 'content-type': 'application/json', ...h }, body: b }));
  const get = (qs = '', c) => feed(new Request(`https://hub.test/api/feed${qs}`, { headers: c ? { cookie: c } : {} }));
  const auth = { authorization: `Bearer ${KEY}` };

  // sending
  assert.equal((await post(body([ev('1', 'hub.test', { message: 'hi' })]))).status, 401);
  assert.equal((await post(body([ev('1', 'hub.test', { message: 'hi' })]), { 'x-api-key': 'wrong-wrong-wrong-wrong' })).status, 401);
  assert.equal((await post('not json', auth)).status, 400);
  assert.equal((await post(body([{ nope: 1 }]), auth)).status, 400);
  const ok = await post(body([ev('1', 'hub.test', { message: 'hi' }), ev('2', 'history.created', { type: 'question', title: 'What gauge?', question: 'What gauge?', answer: 'Twelve.' })]), auth);
  assert.equal(ok.status, 200);
  assert.deepEqual(await ok.json(), { ok: true, accepted: 2, duplicates: 0, rejected: 0 });
  assert.deepEqual(await (await post(body([ev('1', 'hub.test', { message: 'hi' })]), auth)).json(), { ok: true, accepted: 0, duplicates: 1, rejected: 0 });
  assert.equal((await feed(new Request('https://hub.test/api/feed', { method: 'POST', headers: { ...auth, 'content-length': String(LIMITS.bodyChars + 1) }, body: '{}' }))).status, 413);

  // reading
  assert.equal((await get()).status, 401, 'signed out');
  assert.equal((await get('', cookie('viewer'))).status, 403, 'a viewer, by default');
  const adminList = await (await get('?limit=10', cookie('admin'))).json();
  assert.deepEqual(adminList.items.map((i) => i.label).sort(), ['Connection test', 'Question']);
  assert.equal(adminList.status.apps[0].appLabel, 'Spec Deep Search');
  const detail = await (await get(`?hash=${adminList.items.find((i) => i.event === 'history.created').hash}`, cookie('admin'))).json();
  assert.equal(detail.event.data.answer, 'Twelve.');
  assert.equal((await get(`?hash=${'0'.repeat(32)}`, cookie('admin'))).status, 404);

  process.env.FEED_VISIBLE_TO = 'signed-in';
  assert.equal((await get('', cookie('viewer'))).status, 200, 'viewers can read once FEED_VISIBLE_TO=signed-in');
  assert.equal((await feed(new Request('https://hub.test/api/feed', { method: 'DELETE' }))).status, 405);

  // a backfill-sized request and paging against the real list call
  const many = Array.from({ length: 60 }, (_, i) => ev(`m${i}`, 'document.created', { kind: 'project', title: `Doc ${i}`, pages: i + 1 }, { occurredAt: new Date(Date.UTC(2026, 9, 1, 0, i)).toISOString() }));
  assert.equal((await (await post(body(many), auth)).json()).accepted, 60);
  const titles = [];
  let cursor = '';
  for (let g = 0; g < 20; g++) {
    const page = await (await get(`?limit=25${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}`, cookie('admin'))).json();
    titles.push(...page.items.map((i) => i.title));
    if (!page.nextCursor) break;
    cursor = page.nextCursor;
  }
  assert.equal(titles.length, 62);
  assert.equal(new Set(titles).size, 62);
  assert.equal(titles.at(-1), 'Doc 0');
});
