// Tests for keeping every finished task: finished tasks older than a month move to a permanent archive instead of being
// deleted, the history can be searched and paged, an old task can be reopened, deleted tasks can be restored, and
// the Assistant can search it all. Run from the repo root:   node --test --test-force-exit test/hub/*.test.mjs
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { BlobsServer } from '@netlify/blobs/server';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const mod = (f) => import(pathToFileURL(path.join(root, f)).href);

process.env.SESSION_SECRET = 'test-secret-test-secret';
process.env.ADMIN_USERNAME = 'root';
const blobs = new BlobsServer({ directory: fs.mkdtempSync(path.join(os.tmpdir(), 'closed-blobs-')), token: 't', logger: () => {} });
const { port } = await blobs.start();
process.env.NETLIFY_BLOBS_CONTEXT = Buffer.from(JSON.stringify({ edgeURL: `http://localhost:${port}`, uncachedEdgeURL: `http://localhost:${port}`, token: 't', siteID: 's' })).toString('base64');
after(async () => { await blobs.stop?.(); });

const { createSessionCookie, hashPassword } = await mod('netlify/functions/lib/auth.js');
const { hubStore } = await mod('netlify/functions/lib/store.js');
const { saveUsers } = await mod('netlify/functions/lib/users.js');
const work = (await mod('netlify/functions/work.js')).default;
const history = (await mod('netlify/functions/work-history.js')).default;
const W = await mod('netlify/functions/lib/work.js');
const assistant = await mod('netlify/functions/lib/assistant.js');
const store = hubStore();
await saveUsers(store, [
  { username: 'sam', passwordHash: hashPassword('passw0rd!x'), role: 'user', profile: 'Project Manager' },
  { username: 'kim', passwordHash: hashPassword('passw0rd!x'), role: 'user', profile: 'Estimator' },
  { username: 'val', passwordHash: hashPassword('passw0rd!x'), role: 'viewer', profile: 'Viewer' },
]);
const PROJECTS = [
  { id: 'yale', name: 'Yale OML', job: '39022', gc: 'Suffolk', phase: 'Construction', status: 'active' },
  { id: 'src', name: 'Saint Raphael ED', job: '38005', gc: 'Gilbane', phase: 'Construction', status: 'active' },
];
await store.setJSON('projects', PROJECTS);
const cookie = (u, role) => createSessionCookie({ username: u, role, profile: '' }).split(';')[0];
const C = { sam: cookie('sam', 'user'), kim: cookie('kim', 'user'), val: cookie('val', 'viewer') };
const hit = (handler, url) => async (who, method = 'GET', body, query = '') => {
  const res = await handler(new Request(`http://t.local${url}${query}`, { method, headers: { ...(who ? { cookie: who } : {}), 'content-type': 'application/json', origin: 'http://t.local' }, body: body && method !== 'GET' ? JSON.stringify(body) : undefined }));
  return { status: res.status, data: await res.json() };
};
const callWork = hit(work, '/api/work');
const callHistory = hit(history, '/api/work/history');
const tool = (username, name, input) => assistant.runTool(name, input, { store, username, projects: PROJECTS });
const DAY = 24 * 60 * 60 * 1000;

const ago = (days) => new Date(Date.now() - days * DAY).toISOString();
const done = (id, title, completedAt, extra = {}) => ({ id, kind: 'task', title, notes: '', due: '', time: '', project: '', status: 'done', createdAt: completedAt, completedAt, ...extra });
const open = (id, title, extra = {}) => ({ id, kind: 'task', title, notes: '', due: '', time: '', project: '', status: 'open', createdAt: ago(200), ...extra });
const liveIds = async (u) => (await W.loadWork(store, u)).map((i) => i.id);
const titles = (r) => r.data.items.map((i) => i.title);

test('finished tasks older than a month are archived, not deleted, and nothing finished long ago is lost', async () => {
  const u = 'lib-a';
  await W.saveWork(store, u, [
    open('o1', 'Still open, made long ago'),
    done('d1', 'Finished 3 days ago', ago(3)),
    done('d2', 'Finished 45 days ago', ago(45)),
    done('d3', 'Finished 100 days ago', ago(100)),
    done('d4', 'Finished two years ago', ago(730)),
  ]);
  assert.deepEqual(await liveIds(u), ['o1', 'd1'], 'only open and recent finished tasks stay on the live list');
  const all = await W.searchClosed(store, u, { limit: 50 });
  assert.deepEqual(all.items.map((i) => i.id), ['d1', 'd2', 'd3', 'd4'], 'every finished task is in the history, newest first');
  assert.equal(all.more, false);
  assert.equal(all.items.find((i) => i.id === 'd4').title, 'Finished two years ago');
});

test('saving again never duplicates an archived task or loses an earlier one', async () => {
  const u = 'lib-b';
  const old = done('x1', 'Old one', ago(60));
  await W.saveWork(store, u, [old, open('o', 'Open')]);
  await W.saveWork(store, u, [old, open('o', 'Open'), done('x2', 'Another old one', ago(61))]);
  await W.saveWork(store, u, [old, open('o', 'Open')]);
  const all = await W.searchClosed(store, u, { limit: 50 });
  assert.deepEqual(all.items.map((i) => i.id).sort(), ['x1', 'x2']);
});

test('open tasks are never moved or dropped, however old, and a long list loses nothing', async () => {
  const u = 'lib-c';
  const list = [];
  for (let i = 0; i < 520; i++) list.push(open(`o${i}`, `Open ${i}`));
  await W.saveWork(store, u, list);
  assert.equal((await W.loadWork(store, u)).length, 520, 'no open task is dropped for length');
  const many = [...list.slice(0, 300)];
  for (let i = 0; i < 300; i++) many.push(done(`f${i}`, `Finished ${i}`, ago(2 + i / 100)));
  await W.saveWork(store, u, many);
  const live = await W.loadWork(store, u);
  assert.equal(live.length, 500, 'past 500 items the oldest finished ones move to the archive');
  assert.equal(live.filter((i) => i.status === 'open').length, 300, 'every open task stays');
  const kept = new Set(live.map((i) => i.id));
  const archived = (await W.searchClosed(store, u, { limit: 100 })).items.length;
  const moved = 300 - live.filter((i) => i.status === 'done').length;
  assert.equal(moved, 100);
  assert.ok(archived >= 100);
  for (let i = 0; i < 300; i++) {
    const id = `f${i}`;
    const there = kept.has(id) || (await W.findClosed(store, u, id));
    assert.ok(there, `${id} is still somewhere`);
  }
});

test('opening the list tidies it: old finished tasks leave the list that is sent, and the history still has them', async () => {
  await store.setJSON(W.workKey('sam'), [
    open('s-open', 'Pull box order', { project: 'yale' }),
    done('s-new', 'Sent RFI 12', ago(2), { project: 'yale' }),
    done('s-old', 'Sent cut sheets to Suffolk', ago(50), { project: 'yale', notes: 'Rev C, all five panels' }),
  ]);
  const r = await callWork(C.sam, 'GET', undefined, '?today=2026-12-30');
  assert.equal(r.status, 200);
  assert.deepEqual(r.data.items.map((i) => i.id), ['s-open', 's-new']);
  const h = await callHistory(C.sam, 'GET', undefined, '?q=cut+sheets');
  assert.deepEqual(titles(h), ['Sent cut sheets to Suffolk']);
  assert.equal(h.data.items[0].notes, 'Rev C, all five panels');
});

test('history search: words, project, kind, dates in the person’s time zone, paging, newest first, across months', async () => {
  const u = 'lib-d';
  await W.saveWork(store, u, [
    done('h1', 'Submit panel schedules', '2025-09-30T12:00:00.000Z', { project: 'yale' }),
    done('h2', 'Order feeders', '2025-10-14T15:00:00.000Z', { project: 'yale', notes: 'copper, 500 kcmil' }),
    done('h3', 'Order feeders for Saint Raphael', '2025-10-15T01:30:00.000Z', { project: 'src' }), // 9:30 pm Oct 14 in New York
    done('h4', 'Kickoff meeting', '2025-11-03T14:00:00.000Z', { project: 'yale', kind: 'appointment', due: '2025-11-03' }),
    done('h5', 'Close out punch list', '2025-12-01T14:00:00.000Z', { project: 'src' }),
  ]);
  const q = (opts) => W.searchClosed(store, u, { limit: 50, ...opts });
  assert.deepEqual((await q({})).items.map((i) => i.id), ['h5', 'h4', 'h3', 'h2', 'h1'], 'newest first across months');
  assert.deepEqual((await q({ q: 'order feeders' })).items.map((i) => i.id), ['h3', 'h2']);
  assert.deepEqual((await q({ q: 'kcmil' })).items.map((i) => i.id), ['h2'], 'notes are searched too');
  assert.deepEqual((await q({ q: 'FEEDERS saint' })).items.map((i) => i.id), ['h3'], 'every word must match, in any case');
  assert.deepEqual((await q({ project: 'src' })).items.map((i) => i.id), ['h5', 'h3']);
  assert.deepEqual((await q({ kind: 'appointment' })).items.map((i) => i.id), ['h4']);
  assert.deepEqual((await q({ from: '2025-10-01', to: '2025-10-31' })).items.map((i) => i.id), ['h3', 'h2'], 'a month');
  assert.deepEqual((await q({ from: '2025-10-14', to: '2025-10-14', zone: 'America/New_York' })).items.map((i) => i.id), ['h3', 'h2'], '9:30 pm on the 14th counts as the 14th in New York');
  assert.deepEqual((await q({ from: '2025-10-14', to: '2025-10-14', zone: 'UTC' })).items.map((i) => i.id), ['h2'], 'but it is the 15th in UTC');
  assert.deepEqual((await q({ from: '2025-10-15', to: '2025-10-15', zone: 'Not/AZone' })).items.map((i) => i.id), [], 'a bad zone name falls back to Eastern');
  assert.deepEqual((await q({ from: '2025-12-01' })).items.map((i) => i.id), ['h5']);
  const p1 = await q({ limit: 2 });
  assert.deepEqual(p1.items.map((i) => i.id), ['h5', 'h4']);
  assert.equal(p1.more, true);
  const p2 = await q({ limit: 2, offset: 2 });
  assert.deepEqual(p2.items.map((i) => i.id), ['h3', 'h2']);
  assert.equal(p2.more, true);
  const p3 = await q({ limit: 2, offset: 4 });
  assert.deepEqual(p3.items.map((i) => i.id), ['h1']);
  assert.equal(p3.more, false);
});

test('the history endpoint is private, needs a sign-in, and refuses viewers', async () => {
  const mine = await callHistory(C.sam, 'GET', undefined, '?q=cut+sheets');
  assert.equal(mine.data.items.length, 1);
  const theirs = await callHistory(C.kim, 'GET', undefined, '?q=cut+sheets');
  assert.deepEqual(theirs.data.items, [], 'another person sees nothing of it');
  assert.equal((await callHistory(null, 'GET')).status, 401);
  assert.equal((await callHistory(C.val, 'GET')).status, 403);
  assert.equal((await callHistory(C.sam, 'POST', {})).status, 405);
});

test('an old finished task can be reopened from the history, and then it is a normal open task', async () => {
  await store.setJSON(W.workKey('kim'), [done('k-old', 'Send as-builts to GC', ago(80), { project: 'src', notes: 'Waiting on Dana' })]);
  await callWork(C.kim, 'GET', undefined, '?today=2026-12-30'); // tidies it into the archive
  assert.deepEqual((await callWork(C.kim, 'GET', undefined, '?today=2026-12-30')).data.items, []);
  const edit = await callWork(C.kim, 'PUT', { id: 'k-old', notes: 'new note' });
  assert.equal(edit.status, 400, 'a finished task in the history is not edited without reopening it');
  assert.match(edit.data.error, /Set its status to open/);
  const re = await callWork(C.kim, 'PUT', { id: 'k-old', status: 'open' });
  assert.equal(re.status, 200, JSON.stringify(re.data));
  assert.equal(re.data.item.status, 'open');
  assert.equal(re.data.item.completedAt, undefined);
  assert.equal(re.data.item.notes, 'Waiting on Dana', 'it comes back with its notes and project');
  assert.equal(re.data.item.project, 'src');
  assert.deepEqual(re.data.items.map((i) => i.id), ['k-old']);
  assert.deepEqual((await callHistory(C.kim, 'GET')).data.items, [], 'no longer in the finished history');
  assert.equal(await W.findClosed(store, 'kim', 'k-old'), null, 'and not left in the archive');
  const gone = await callWork(C.kim, 'PUT', { id: 'nope', status: 'open' });
  assert.equal(gone.status, 404);
});

test('a deleted task goes to the deleted list and can be restored; the list keeps the last 200', async () => {
  const added = await callWork(C.sam, 'POST', { kind: 'task', title: 'Order lugs', due: '2026-12-31', project: 'yale', notes: 'two-hole' });
  const id = added.data.item.id;
  assert.equal((await callWork(C.sam, 'DELETE', { id })).status, 200);
  assert.ok(!(await liveIds('sam')).includes(id));
  const gone = await callHistory(C.sam, 'GET', undefined, '?view=deleted');
  assert.deepEqual(titles(gone), ['Order lugs']);
  assert.ok(gone.data.items[0].deletedAt);
  assert.deepEqual(titles(await callHistory(C.sam, 'GET', undefined, '?view=deleted&q=lugs')), ['Order lugs']);
  assert.deepEqual(titles(await callHistory(C.sam, 'GET', undefined, '?view=deleted&q=zzz')), []);
  assert.deepEqual(titles(await callHistory(C.kim, 'GET', undefined, '?view=deleted')), [], 'private to the person who deleted it');
  const back = await callWork(C.sam, 'PUT', { id, status: 'open' });
  assert.equal(back.status, 200, JSON.stringify(back.data));
  assert.equal(back.data.item.title, 'Order lugs');
  assert.equal(back.data.item.deletedAt, undefined);
  assert.equal(back.data.item.notes, 'two-hole');
  assert.deepEqual(titles(await callHistory(C.sam, 'GET', undefined, '?view=deleted')), [], 'restored, so no longer listed as deleted');

  const u = 'lib-e';
  const list = [];
  for (let i = 0; i < 230; i++) list.push(open(`t${i}`, `Task ${i}`));
  await W.saveWork(store, u, list);
  for (let i = 0; i < 230; i++) await W.removeItem(store, u, `t${i}`);
  const kept = await W.searchClosed(store, u, { view: 'deleted', limit: 100, offset: 0 });
  assert.equal(kept.items.length, 100);
  const stored = await store.get(W.deletedKey(u), { type: 'json' });
  assert.equal(stored.length, 200);
  assert.equal(stored[stored.length - 1].id, 't229');
});

test('reopening an archived appointment puts it back on the calendar', async () => {
  const u = 'lib-f';
  await W.saveWork(store, u, [done('a1', 'Walk-through with GC', ago(70), { kind: 'appointment', due: '2026-12-31', time: '09:00' })]);
  assert.deepEqual(await liveIds(u), []);
  const events = async () => (await store.get('events', { type: 'json' }) || []).filter((e) => e.itemId === 'a1' && e.owner === u);
  assert.equal((await events()).length, 0);
  const r = await W.changeItem(store, u, 'a1', { status: 'open' }, PROJECTS);
  assert.equal(r.item.status, 'open');
  assert.equal((await events()).length, 1, 'it is on the calendar again');
});

test('a task can follow one that was finished long ago and is in the archive', async () => {
  const u = 'lib-g';
  await W.saveWork(store, u, [done('p1', 'Submit shop drawings', ago(90), { project: 'yale' })]);
  const r = await W.addItem(store, u, { kind: 'task', title: 'Resubmit shop drawings', due: '', parentId: 'p1' }, PROJECTS);
  assert.ok(!r.error, r.error);
  assert.equal(r.item.parentId, 'p1');
  assert.equal(r.item.parentTitle, 'Submit shop drawings');
  assert.equal(r.item.project, 'yale', 'it starts in the same project');
  const none = await W.addItem(store, u, { kind: 'task', title: 'Nope', parentId: 'zz' }, PROJECTS);
  assert.match(none.error, /No item with id "zz"/);
});

test('if the archive cannot be written, the finished tasks stay on the live list instead of being lost', async () => {
  const u = 'lib-h';
  let failing = true;
  const flaky = new Proxy(store, {
    get(target, prop) {
      if (prop === 'setJSON') return (key, value) => (failing && key.startsWith('workdone:') ? Promise.reject(new Error('blob store is down')) : target.setJSON(key, value));
      const v = target[prop];
      return typeof v === 'function' ? v.bind(target) : v;
    },
  });
  await W.saveWork(flaky, u, [open('o', 'Open'), done('d', 'Finished 60 days ago', ago(60))]);
  assert.deepEqual(await liveIds(u), ['o', 'd'], 'kept, not dropped');
  failing = false;
  await W.saveWork(flaky, u, await W.loadWork(store, u));
  assert.deepEqual(await liveIds(u), ['o'], 'moved on the next save once the store works');
  assert.equal((await W.searchClosed(store, u, {})).items[0].id, 'd');
});

test('Assistant: search_finished_items finds old tasks by words and project, shows the finished day, and can bring one back', async () => {
  const u = 'lib-i';
  await W.saveWork(store, u, [
    open('o1', 'Pull box order'),
    done('f1', 'Sent cut sheets to Suffolk', '2025-10-14T15:00:00.000Z', { project: 'yale', notes: 'x'.repeat(500) }),
    done('f2', 'Sent cut sheets to Gilbane', '2025-10-20T15:00:00.000Z', { project: 'src' }),
    done('f3', 'Closed out RFI 7', '2025-11-02T15:00:00.000Z', { project: 'yale' }),
  ]);
  const list = JSON.parse((await tool(u, 'list_items', { status: 'all' })).content);
  assert.deepEqual(list.items.map((i) => i.id), ['o1'], 'list_items is the live list only');

  const r = await tool(u, 'search_finished_items', { query: 'cut sheets' });
  assert.equal(r.isError, false);
  const out = JSON.parse(r.content);
  assert.deepEqual(out.items.map((i) => i.id), ['f2', 'f1']);
  assert.equal(out.items[1].finished, '2025-10-14');
  assert.equal(out.items[1].project, 'Yale OML');
  assert.ok(out.items[1].notes.length <= 301, 'long notes are trimmed');
  assert.equal(out.more_available, false);

  const byProject = JSON.parse((await tool(u, 'search_finished_items', { project: 'Yale', finished_from: '2025-10-01', finished_to: '2025-10-31' })).content);
  assert.deepEqual(byProject.items.map((i) => i.id), ['f1']);
  assert.match((await tool(u, 'search_finished_items', { project: 'mars' })).content, /No project matches/);

  const bring = await tool(u, 'update_item', { id: 'f3', status: 'open' });
  assert.equal(bring.isError, false, bring.content);
  assert.ok((await liveIds(u)).includes('f3'));
  const refuse = await tool(u, 'update_item', { id: 'f1', title: 'Rename it' });
  assert.equal(refuse.isError, true);
  assert.match(refuse.content, /kept in the Task history/);

  const del = await tool(u, 'delete_item', { id: 'o1' });
  assert.equal(del.isError, false);
  const gone = JSON.parse((await tool(u, 'search_finished_items', { status: 'deleted' })).content);
  assert.deepEqual(gone.items.map((i) => i.title), ['Pull box order']);
  assert.ok(gone.items[0].deleted);
  assert.ok(assistant.TOOLS.some((t) => t.name === 'search_finished_items'));
});

test('the live list stays small: a year of daily repeating tasks ends up in 12 monthly archive blobs', async () => {
  const u = 'lib-j';
  const list = [];
  for (let d = 0; d < 365; d++) list.push(done(`r-${d}`, 'Daily log', ago(40 + d), { seriesId: 'r' }));
  await W.saveWork(store, u, list);
  assert.equal((await W.loadWork(store, u)).length, 0);
  const { blobs: shards } = await store.list({ prefix: W.closedPrefix(u) });
  assert.ok(shards.length >= 12 && shards.length <= 14, `${shards.length} monthly blobs`);
  const everything = [];
  for (let off = 0; ; off += 100) {
    const page = await W.searchClosed(store, u, { limit: 100, offset: off });
    everything.push(...page.items);
    if (!page.more) break;
  }
  assert.equal(everything.length, 365);
  assert.equal(new Set(everything.map((i) => i.id)).size, 365);
});

test('Assistant: a long search comes back as whole items with a way to read on, never cut in the middle', async () => {
  const u = 'lib-k';
  const list = [];
  for (let i = 0; i < 60; i++) list.push(done(`n${i}`, `Review submittal ${i}`, ago(40 + i), { project: 'yale', notes: `Reviewer comments ${i}: ${'y'.repeat(280)}` }));
  await W.saveWork(store, u, list);
  const first = JSON.parse((await tool(u, 'search_finished_items', { query: 'submittal', limit: 40 })).content);
  assert.ok(first.items.length > 5 && first.items.length < 40, `${first.items.length} fit in one result`);
  assert.equal(first.count, first.items.length);
  assert.equal(first.more_available, true);
  assert.equal(first.next_skip, first.items.length);
  assert.equal(first.items[0].id, 'n0', 'newest first');
  const second = JSON.parse((await tool(u, 'search_finished_items', { query: 'submittal', limit: 40, skip: first.next_skip })).content);
  assert.equal(second.items[0].id, `n${first.next_skip}`, 'reading on starts where the first result stopped');
});

test('the Task history page opens when its address is typed or reloaded: netlify.toml serves the app for /tasks/history', () => {
  const toml = fs.readFileSync(path.join(root, 'netlify.toml'), 'utf8');
  assert.match(toml, /from = "\/tasks\/history"\s+to = "\/index\.html"\s+status = 200/);
  const app = fs.readFileSync(path.join(root, 'src/App.jsx'), 'utf8');
  assert.match(app, /path="tasks\/history"/);
});
