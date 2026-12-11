// Tests for putting tasks in projects: adding, changing and clearing a task's project, giving or repeating a task
// in a project, how the project's own page lists tasks, and that nobody else's tasks are shown.
// Run from the repo root:   node --test --test-force-exit test/hub/*.test.mjs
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
const blobs = new BlobsServer({ directory: fs.mkdtempSync(path.join(os.tmpdir(), 'ptask-blobs-')), token: 't', logger: () => {} });
const { port } = await blobs.start();
process.env.NETLIFY_BLOBS_CONTEXT = Buffer.from(JSON.stringify({ edgeURL: `http://localhost:${port}`, uncachedEdgeURL: `http://localhost:${port}`, token: 't', siteID: 's' })).toString('base64');
after(async () => { await blobs.stop?.(); });

const { createSessionCookie, hashPassword } = await mod('netlify/functions/lib/auth.js');
const { hubStore } = await mod('netlify/functions/lib/store.js');
const { saveUsers } = await mod('netlify/functions/lib/users.js');
const work = (await mod('netlify/functions/work.js')).default;
const assignApi = (await mod('netlify/functions/work-assign.js')).default;
const repeatApi = (await mod('netlify/functions/work-repeats.js')).default;
const { splitProject, addDays, localToday } = await mod('src/widgets/todayLogic.js');
const store = hubStore();
await saveUsers(store, [
  { username: 'sam', passwordHash: hashPassword('passw0rd!x'), role: 'user', profile: 'Project Manager' },
  { username: 'pat', passwordHash: hashPassword('passw0rd!x'), role: 'user', profile: 'Office' },
  { username: 'kim', passwordHash: hashPassword('passw0rd!x'), role: 'user', profile: 'Estimator' },
]);
await store.setJSON('projects', [
  { id: 'yale', name: 'Yale OML', job: '39022', gc: 'Suffolk', phase: 'Construction', status: 'active' },
  { id: 'src', name: 'Saint Raphael ED', job: '38005', gc: 'Gilbane', phase: 'Construction', status: 'active' },
  { id: 'old', name: 'Old Warehouse', job: '11111', gc: 'X', phase: 'Closeout', status: 'archived' },
]);
const cookie = (u, role) => createSessionCookie({ username: u, role, profile: '' }).split(';')[0];
const C = { sam: cookie('sam', 'user'), pat: cookie('pat', 'user'), kim: cookie('kim', 'user') };
const hit = (handler, url) => async (who, method, body) => {
  const res = await handler(new Request(`http://t.local${url}`, { method, headers: { cookie: who, 'content-type': 'application/json', origin: 'http://t.local' }, body: body && method !== 'GET' ? JSON.stringify(body) : undefined }));
  return { status: res.status, data: await res.json() };
};
const callWork = hit(work, '/api/work');
const callAssign = hit(assignApi, '/api/work/assign');
const callRepeat = hit(repeatApi, '/api/work/repeats');
const TODAY = localToday();

test('a task can be added to a project, and the project shows on it', async () => {
  const r = await callWork(C.sam, 'POST', { kind: 'task', title: 'Order pull boxes', due: TODAY, project: 'yale' });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.equal(r.data.item.project, 'yale');
  const plain = await callWork(C.sam, 'POST', { kind: 'task', title: 'Call the supplier', due: TODAY, project: '' });
  assert.equal(plain.data.item.project, '');
});

test('a project can be given by name or job number too, and an unknown or archived one is refused with the choices', async () => {
  const byName = await callWork(C.sam, 'POST', { kind: 'task', title: 'By name', due: TODAY, project: 'Saint Raphael ED' });
  assert.equal(byName.data.item.project, 'src');
  const byJob = await callWork(C.sam, 'POST', { kind: 'task', title: 'By job', due: TODAY, project: '39022' });
  assert.equal(byJob.data.item.project, 'yale');
  const nope = await callWork(C.sam, 'POST', { kind: 'task', title: 'Nowhere', due: TODAY, project: 'mars' });
  assert.equal(nope.status, 400);
  assert.match(nope.data.error, /No active project matches "mars"/);
  assert.match(nope.data.error, /yale \(Yale OML\)/);
  const arch = await callWork(C.sam, 'POST', { kind: 'task', title: 'Into the archive', due: TODAY, project: 'old' });
  assert.equal(arch.status, 400);
  assert.ok(!/Old Warehouse/.test(arch.data.error), 'archived projects are not offered');
});

test('a task can be moved to another project, and taken out of one', async () => {
  const added = (await callWork(C.sam, 'POST', { kind: 'task', title: 'Move me', due: TODAY, project: 'yale' })).data.item;
  const moved = await callWork(C.sam, 'PUT', { id: added.id, project: 'src' });
  assert.equal(moved.data.item.project, 'src');
  const cleared = await callWork(C.sam, 'PUT', { id: added.id, project: '' });
  assert.equal(cleared.data.item.project, '');
  const back = await callWork(C.sam, 'PUT', { id: added.id, project: 'yale' });
  assert.equal(back.data.item.project, 'yale');
  const bad = await callWork(C.sam, 'PUT', { id: added.id, project: 'mars' });
  assert.equal(bad.status, 400);
  assert.equal((await callWork(C.sam, 'GET')).data.items.find((i) => i.id === added.id).project, 'yale', 'a refused change leaves it where it was');
});

test('changing the project does not disturb the title, date, notes or finished state', async () => {
  const t = (await callWork(C.sam, 'POST', { kind: 'task', title: 'Keep everything', due: addDays(TODAY, 3), notes: 'Spoke to Dave', project: 'yale' })).data.item;
  await callWork(C.sam, 'PUT', { id: t.id, status: 'done' });
  const after = (await callWork(C.sam, 'PUT', { id: t.id, project: 'src' })).data.item;
  assert.deepEqual([after.title, after.due, after.notes, after.status, after.project], ['Keep everything', addDays(TODAY, 3), 'Spoke to Dave', 'done', 'src']);
  assert.ok(after.completedAt);
});

test('a task given to someone keeps its project, and the giver sees the project while following it', async () => {
  const g = await callAssign(C.sam, 'POST', { to: 'pat', title: 'Check the lighting submittal', due: TODAY, project: 'yale' });
  assert.equal(g.status, 200, JSON.stringify(g.data));
  const waiting = g.data.assigned.find((a) => a.title === 'Check the lighting submittal');
  assert.equal(waiting.project, 'yale', 'shown while Pat has not opened the Hub yet');
  const pats = (await callWork(C.pat, 'GET')).data.items.find((i) => i.title === 'Check the lighting submittal');
  assert.equal(pats.project, 'yale');
  assert.equal(pats.assignedBy, 'sam');
  const followed = (await callAssign(C.sam, 'GET')).data.assigned.find((a) => a.title === 'Check the lighting submittal');
  assert.equal(followed.project, 'yale');
  // Pat moves it to another project; Sam sees that too
  await callWork(C.pat, 'PUT', { id: pats.id, project: 'src' });
  assert.equal((await callAssign(C.sam, 'GET')).data.assigned.find((a) => a.title === 'Check the lighting submittal').project, 'src');
  const bad = await callAssign(C.sam, 'POST', { to: 'pat', title: 'Nowhere', project: 'mars' });
  assert.equal(bad.status, 400);
});

test('a repeating task can belong to a project, and each task it makes is in that project', async () => {
  const r = await callRepeat(C.sam, 'POST', { title: 'Weekly OAC meeting', repeat: { type: 'weekly', day: new Date(`${TODAY}T12:00:00`).getDay() }, project: 'src', today: TODAY });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.equal(r.data.repeats.find((x) => x.title === 'Weekly OAC meeting').project, 'src');
  const made = (await callWork(C.sam, 'GET')).data.items.filter((i) => i.title === 'Weekly OAC meeting');
  assert.ok(made.length >= 1 && made.every((i) => i.project === 'src'));
});

test('a project page lists only that project, soonest first, with later and undated tasks, and the recently finished', async () => {
  const mk = async (title, due, project, extra = {}) => (await callWork(C.kim, 'POST', { kind: 'task', title, due, project, ...extra })).data.item;
  const late = await mk('Late one', addDays(TODAY, -2), 'yale');
  const soon = await mk('Soon one', addDays(TODAY, 1), 'yale');
  const later = await mk('Much later', addDays(TODAY, 30), 'yale');
  const nodate = await mk('Whenever', '', 'yale');
  const other = await mk('Other project', TODAY, 'src');
  const loose = await mk('No project', TODAY, '');
  const fin = await mk('Finished one', TODAY, 'yale');
  await callWork(C.kim, 'PUT', { id: fin.id, status: 'done' });
  const items = (await callWork(C.kim, 'GET')).data.items;
  const p = splitProject(items, 'yale', TODAY);
  assert.deepEqual(p.open.map((i) => i.title), ['Late one', 'Soon one', 'Much later', 'Whenever']);
  assert.deepEqual(p.done.map((i) => i.title), ['Finished one']);
  assert.ok(!p.open.some((i) => [other.id, loose.id].includes(i.id)));
  assert.deepEqual(splitProject(items, 'srcx', TODAY), { open: [], done: [] });
  assert.deepEqual(splitProject(items, '', TODAY), { open: [], done: [] }, 'no project id lists nothing, not every task with no project');
  assert.deepEqual(splitProject(null, 'yale', TODAY), { open: [], done: [] });
  assert.ok([late, soon, later, nodate].every((t) => t.project === 'yale'));
});

test('tasks are per person: another person\'s tasks in the same project are not in your list', async () => {
  await callWork(C.sam, 'POST', { kind: 'task', title: 'Sam private yale task', due: TODAY, project: 'yale' });
  const others = (await callWork(C.kim, 'GET')).data.items;
  assert.ok(!others.some((i) => i.title === 'Sam private yale task'));
  assert.ok(!splitProject(others, 'yale', TODAY).open.some((i) => i.title === 'Sam private yale task'));
});

test('project ordering: items on the same day go by time, then by when they were made', () => {
  const items = [
    { id: 'a', title: 'B late time', due: '2026-12-10', time: '15:00', project: 'p', status: 'open', createdAt: '2026-12-01T00:00:00Z' },
    { id: 'b', title: 'A early time', due: '2026-12-10', time: '09:00', project: 'p', status: 'open', createdAt: '2026-12-02T00:00:00Z' },
    { id: 'c', title: 'No time', due: '2026-12-10', time: '', project: 'p', status: 'open', createdAt: '2026-12-03T00:00:00Z' },
    { id: 'd', title: 'Undated old', due: '', project: 'p', status: 'open', createdAt: '2026-11-01T00:00:00Z' },
    { id: 'e', title: 'Undated new', due: '', project: 'p', status: 'open', createdAt: '2026-11-05T00:00:00Z' },
  ];
  assert.deepEqual(splitProject(items, 'p', '2026-12-08').open.map((i) => i.title), ['A early time', 'B late time', 'No time', 'Undated old', 'Undated new']);
});
