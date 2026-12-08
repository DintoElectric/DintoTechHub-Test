// Tests for giving tasks to other people: assigning, arriving on the other list, following progress, passing a task on,
// sending it back, and the Assistant's part. Run from the repo root:   node --test --test-force-exit test/hub/*.test.mjs
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { BlobsServer } from '@netlify/blobs/server';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const mod = (f) => import(pathToFileURL(path.join(root, f)).href);

// Everything the tests need is set up before the first test, so nothing is still loading when they start.
process.env.SESSION_SECRET = 'test-secret-test-secret';
process.env.ADMIN_USERNAME = 'root';
const blobs = new BlobsServer({ directory: fs.mkdtempSync(path.join(os.tmpdir(), 'assign-blobs-')), token: 't', logger: () => {} });
const { port } = await blobs.start();
process.env.NETLIFY_BLOBS_CONTEXT = Buffer.from(JSON.stringify({ edgeURL: `http://localhost:${port}`, uncachedEdgeURL: `http://localhost:${port}`, token: 't', siteID: 's' })).toString('base64');
after(async () => { await blobs.stop?.(); });

const { createSessionCookie, hashPassword } = await mod('netlify/functions/lib/auth.js');
const { hubStore } = await mod('netlify/functions/lib/store.js');
const { saveUsers } = await mod('netlify/functions/lib/users.js');
const work = (await mod('netlify/functions/work.js')).default;
const assignApi = (await mod('netlify/functions/work-assign.js')).default;
const A = await mod('netlify/functions/lib/assign.js');
const workLib = await mod('netlify/functions/lib/work.js');
const assistant = await mod('netlify/functions/lib/assistant.js');
const store = hubStore();
await saveUsers(store, [
  { username: 'sam', passwordHash: hashPassword('passw0rd!x'), role: 'user', profile: 'Project Manager' },
  { username: 'pat', passwordHash: hashPassword('passw0rd!x'), role: 'user', profile: 'Office' },
  { username: 'lee', passwordHash: hashPassword('passw0rd!x'), role: 'user', profile: 'Foreman' },
  { username: 'dana', passwordHash: hashPassword('passw0rd!x'), role: 'user', profile: 'Estimator' },
  { username: 'danny', passwordHash: hashPassword('passw0rd!x'), role: 'user', profile: 'Prefab' },
  { username: 'val', passwordHash: hashPassword('passw0rd!x'), role: 'viewer', profile: 'Viewer' },
]);
const cookie = (u, role) => createSessionCookie({ username: u, role, profile: '' }).split(';')[0];
const C = { sam: cookie('sam', 'user'), pat: cookie('pat', 'user'), lee: cookie('lee', 'user'), dana: cookie('dana', 'user'), val: cookie('val', 'viewer'), root: cookie('root', 'admin') };

const hit = (handler, url) => async (who, method, body) => {
  const res = await handler(new Request(`http://t.local${url}`, { method, headers: { cookie: who, 'content-type': 'application/json', origin: 'http://t.local' }, body: body && method !== 'GET' ? JSON.stringify(body) : undefined }));
  return { status: res.status, data: await res.json() };
};
const callWork = hit(work, '/api/work');
const callAssign = hit(assignApi, '/api/work/assign');
const listOf = async (who) => (await callWork(C[who], 'GET')).data.items;
const give = (from, body) => callAssign(C[from], 'POST', body);
const tracked = async (who) => (await callAssign(C[who], 'GET')).data.assigned;
const tool = (username, name, input) => assistant.runTool(name, input, { store, username, projects: [{ id: 'yale', name: 'Yale OML (Main)', job: '39022', status: 'active' }] });

const now = new Date();
const pad = (n) => String(n).padStart(2, '0');
const TODAY = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;

// ---- Who a task can go to ----

test('the list of people leaves out yourself and view-only accounts, and includes the main administrator', async () => {
  const { status, data } = await callAssign(C.sam, 'GET');
  assert.equal(status, 200);
  const names = data.people.map((p) => p.username).sort();
  assert.deepEqual(names, ['dana', 'danny', 'lee', 'pat', 'root']);
  assert.equal(data.people.find((p) => p.username === 'pat').profile, 'Office');
  assert.equal(data.people.find((p) => p.username === 'root').profile, 'Administrator');
  const asRoot = (await callAssign(C.root, 'GET')).data.people.map((p) => p.username).sort();
  assert.deepEqual(asRoot, ['dana', 'danny', 'lee', 'pat', 'sam']);
});

test('viewers and signed-out visitors cannot use it', async () => {
  assert.equal((await callAssign(C.val, 'GET')).status, 403);
  assert.equal((await callAssign(C.val, 'POST', { to: 'pat', title: 'x' })).status, 403);
  assert.equal((await callAssign('', 'GET')).status, 401);
  assert.equal((await callAssign('', 'POST', { to: 'pat', title: 'x' })).status, 401);
});

test('a name is matched on the username, exactly or by a start or part that only one person fits', () => {
  const people = [{ username: 'sam', profile: 'PM' }, { username: 'Dana', profile: 'Estimator' }, { username: 'danny', profile: '' }, { username: 'lee', profile: '' }];
  assert.equal(A.resolvePerson(people, 'lee', 'sam').person.username, 'lee');
  assert.equal(A.resolvePerson(people, 'LEE', 'sam').person.username, 'lee');
  assert.equal(A.resolvePerson(people, 'dana', 'sam').person.username, 'Dana');
  assert.equal(A.resolvePerson(people, 'le', 'sam').person.username, 'lee');
  assert.equal(A.resolvePerson(people, 'anny', 'sam').person.username, 'danny');
  const two = A.resolvePerson(people, 'dan', 'sam');
  assert.match(two.error, /more than one person: Dana \(Estimator\), danny/);
  assert.match(A.resolvePerson(people, 'sam', 'sam').error, /That is you/);
  assert.match(A.resolvePerson(people, 'sa', 'sam').error, /That is you/);
  const none = A.resolvePerson(people, 'zed', 'sam');
  assert.match(none.error, /No one with an account matches "zed"/);
  assert.match(none.error, /Dana \(Estimator\)/);
  assert.doesNotMatch(none.error, /sam/, 'the list of choices leaves out the person asking');
  assert.match(A.resolvePerson(people, '  ', 'sam').error, /who to give it to/i);
});

// ---- Giving a task ----

test('a task given to someone does not go on the giver\'s list, and arrives on the other person\'s when they open it', async () => {
  const r = await give('sam', { to: 'pat', title: 'Submit cut sheets to Windy City', due: TODAY, notes: 'Use the fire alarm cable from Max.' });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.equal(r.data.person.username, 'pat');
  assert.equal(r.data.item.title, 'Submit cut sheets to Windy City');
  assert.equal(r.data.assigned.length, 1);
  assert.equal(r.data.assigned[0].pending, true, 'not on their list until they open it');
  assert.equal(r.data.assigned[0].status, 'open');
  assert.equal(r.data.assigned[0].to, 'pat');
  assert.equal(r.data.assigned[0].toProfile, 'Office');
  assert.equal((await workLib.loadWork(store, 'pat')).length, 0, 'giving a task never writes into the other person\'s list');
  assert.equal((await listOf('sam')).length, 0, 'and it is not on the giver\'s own list');

  const theirs = await listOf('pat');
  assert.equal(theirs.length, 1);
  const t = theirs[0];
  assert.equal(t.title, 'Submit cut sheets to Windy City');
  assert.equal(t.assignedBy, 'sam');
  assert.equal(t.status, 'open');
  assert.equal(t.due, TODAY);
  assert.equal(t.notes, 'Use the fire alarm cable from Max.');
  assert.equal(t.kind, 'task');
  assert.equal(t.id.length, 12);
  assert.ok(t.assignedAt);
  assert.equal((await tracked('sam'))[0].pending, false, 'once it has arrived it is followed on their real list');
});

test('opening the list again does not add the task twice, and a leftover slot for a task already there is ignored', async () => {
  assert.equal((await listOf('pat')).length, 1);
  assert.equal((await listOf('pat')).length, 1);
  const t = (await listOf('pat'))[0];
  await store.setJSON(A.inboxKey('pat', t.id), { ...t, title: 'Same task again' });
  const again = await listOf('pat');
  assert.equal(again.length, 1);
  assert.equal(again[0].title, 'Submit cut sheets to Windy City', 'the copy already on the list wins');
  const left = await store.list({ prefix: 'assign-in:pat:' });
  assert.equal(left.blobs.length, 0, 'the slot is cleared');
});

test('the giver follows it: open, then done with the notes the other person wrote, then open again if reopened', async () => {
  const id = (await listOf('pat'))[0].id;
  let e = (await tracked('sam'))[0];
  assert.equal(e.status, 'open');
  assert.equal(e.due, TODAY);
  await callWork(C.pat, 'PUT', { id, notes: 'Sent 1:15 PM, ref pkg 07.' });
  e = (await tracked('sam'))[0];
  assert.equal(e.notes, 'Sent 1:15 PM, ref pkg 07.', 'the giver can read the notes on a task they gave');
  await callWork(C.pat, 'PUT', { id, status: 'done' });
  e = (await tracked('sam'))[0];
  assert.equal(e.status, 'done');
  assert.ok(e.completedAt);
  assert.equal(e.title, 'Submit cut sheets to Windy City');
  await callWork(C.pat, 'PUT', { id, title: 'Submit cut sheets (revised) to Windy City', status: 'open' });
  e = (await tracked('sam'))[0];
  assert.equal(e.status, 'open');
  assert.equal(e.title, 'Submit cut sheets (revised) to Windy City', 'the title is always the live one');
});

test('open tasks come first in the follow list, soonest due first, then finished ones, newest first', async () => {
  const a = await give('sam', { to: 'lee', title: 'Later one', due: '2026-12-30' });
  const b = await give('sam', { to: 'lee', title: 'Sooner one', due: '2026-12-02' });
  const c = await give('sam', { to: 'lee', title: 'Undated one' });
  assert.ok(a.status === 200 && b.status === 200 && c.status === 200);
  const mine = await listOf('lee');
  await callWork(C.lee, 'PUT', { id: mine.find((i) => i.title === 'Undated one').id, status: 'done' });
  const titles = (await tracked('sam')).map((e) => e.title);
  assert.deepEqual(titles.slice(0, 3), ['Submit cut sheets (revised) to Windy City', 'Sooner one', 'Later one'].sort((x, y) => {
    const due = { 'Submit cut sheets (revised) to Windy City': TODAY, 'Sooner one': '2026-12-02', 'Later one': '2026-12-30' };
    return due[x].localeCompare(due[y]);
  }));
  assert.equal(titles[3], 'Undated one');
});

test('the person it was given to cannot change who gave it, and nobody can forge a giver on their own task', async () => {
  const id = (await listOf('pat'))[0].id;
  const before = (await listOf('pat')).find((i) => i.id === id);
  await callWork(C.pat, 'PUT', { id, assignedBy: 'lee', notes: 'x' });
  assert.equal((await listOf('pat')).find((i) => i.id === id).assignedBy, before.assignedBy);
  const made = await callWork(C.pat, 'POST', { kind: 'task', title: 'My own', assignedBy: 'sam', passedBy: 'lee' });
  assert.equal(made.status, 200);
  assert.equal(made.data.item.assignedBy, undefined);
  assert.equal(made.data.item.passedBy, undefined);
  assert.equal((await tracked('sam')).some((e) => e.title === 'My own'), false);
});

test('what can be given, and to whom', async () => {
  const bad = async (body, re) => {
    const r = await give('sam', body);
    assert.equal(r.status, 400, JSON.stringify(body));
    assert.match(r.data.error, re);
  };
  await bad({ to: 'sam', title: 'x' }, /That is you/);
  await bad({ to: 'val', title: 'x' }, /No one with an account matches/);
  await bad({ to: 'nobody', title: 'x' }, /No one with an account matches/);
  await bad({ to: '', title: 'x' }, /who to give it to/i);
  await bad({ title: 'x' }, /who to give it to/i);
  await bad({ to: 'pat', title: '   ' }, /title is required/i);
  await bad({ to: 'pat', title: 'x', due: '12/08' }, /Dates must look like/);
  await bad({ to: 'pat', title: 'x', kind: 'appointment', due: TODAY }, /appointment stays on your own calendar/);
  await bad({ to: 'dan', title: 'x' }, /more than one person/);
  const ok = await give('sam', { to: 'pat', title: 'A follow-up', kind: 'followup', project: 'yale', time: '2:30 PM' });
  assert.equal(ok.status, 200, JSON.stringify(ok.data));
  const mine = (await listOf('pat')).find((i) => i.title === 'A follow-up');
  assert.equal(mine.kind, 'followup');
  assert.equal(mine.time, '14:30');
});

test('the main administrator can give and receive tasks like anyone', async () => {
  const r = await give('root', { to: 'sam', title: 'From the boss' });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  const t = (await listOf('sam')).find((i) => i.title === 'From the boss');
  assert.equal(t.assignedBy, 'root');
  const back = await give('sam', { to: 'root', title: 'To the boss' });
  assert.equal(back.status, 200);
  assert.equal((await listOf('root')).find((i) => i.title === 'To the boss').assignedBy, 'sam');
});

test('many people giving to the same person at the same moment all arrive', async () => {
  const sends = [];
  for (let n = 0; n < 4; n += 1) { sends.push(give('sam', { to: 'dana', title: `From sam ${n}` })); sends.push(give('pat', { to: 'dana', title: `From pat ${n}` })); sends.push(give('lee', { to: 'dana', title: `From lee ${n}` })); }
  const results = await Promise.all(sends);
  assert.ok(results.every((r) => r.status === 200), JSON.stringify(results.map((r) => r.data)));
  const theirs = (await listOf('dana')).map((i) => i.title).sort();
  assert.equal(theirs.length, 12);
  assert.equal(new Set(theirs).size, 12);
});

test('someone ticking tasks off while others give them tasks loses nothing', async () => {
  const first = await Promise.all([give('sam', { to: 'dana', title: 'Race one' }), give('pat', { to: 'dana', title: 'Race two' })]);
  assert.ok(first.every((r) => r.status === 200));
  const mine = await listOf('dana');
  const target = mine.find((i) => i.title === 'Race one');
  // she ticks one off while two more are handed to her
  const during = await Promise.all([
    callWork(C.dana, 'PUT', { id: target.id, status: 'done' }),
    give('sam', { to: 'dana', title: 'Race three' }),
    give('lee', { to: 'dana', title: 'Race four' }),
  ]);
  assert.ok(during.every((r) => r.status === 200), JSON.stringify(during.map((r) => r.data)));
  const after = await listOf('dana');
  assert.equal(after.find((i) => i.id === target.id).status, 'done');
  for (const t of ['Race three', 'Race four']) assert.ok(after.some((i) => i.title === t), `${t} arrived`);
  assert.equal(after.filter((i) => i.title.startsWith('Race')).length, 4);
});

// ---- Passing a task on, or sending it back ----

test('passing a task on: it leaves your list, lands on the next person\'s, and the first giver follows it there', async () => {
  const g = await give('sam', { to: 'pat', title: 'Order the panelboards', due: TODAY, notes: 'Check lead time first.' });
  assert.equal(g.status, 200);
  const mine = (await listOf('pat')).find((i) => i.title === 'Order the panelboards');
  const r = await callAssign(C.pat, 'PUT', { id: mine.id, to: 'lee' });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.equal(r.data.person.username, 'lee');
  assert.equal(r.data.sentBack, false);
  assert.equal(r.data.items.some((i) => i.id === mine.id), false, 'it has left pat\'s list');
  assert.equal((await listOf('pat')).some((i) => i.title === 'Order the panelboards'), false);

  const onLee = (await listOf('lee')).find((i) => i.title === 'Order the panelboards');
  assert.ok(onLee, 'it is on lee\'s list');
  assert.equal(onLee.assignedBy, 'sam', 'the person who first gave it is still the giver');
  assert.equal(onLee.passedBy, 'pat');
  assert.equal(onLee.notes, 'Check lead time first.');
  assert.equal(onLee.due, TODAY);
  assert.notEqual(onLee.id, mine.id);

  const e = (await tracked('sam')).filter((x) => x.title === 'Order the panelboards');
  assert.equal(e.length, 1, 'followed once, not twice');
  assert.equal(e[0].to, 'lee');
  assert.equal(e[0].passedBy, 'pat');
  assert.equal((await tracked('pat')).some((x) => x.title === 'Order the panelboards'), false, 'the one who passed it on does not follow it');
});

test('sending a task back to the person who gave it makes it their own task again', async () => {
  const onLee = (await listOf('lee')).find((i) => i.title === 'Order the panelboards');
  const r = await callAssign(C.lee, 'PUT', { id: onLee.id, to: 'sam' });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.equal(r.data.sentBack, true);
  assert.equal((await listOf('lee')).some((i) => i.title === 'Order the panelboards'), false);
  const back = (await listOf('sam')).find((i) => i.title === 'Order the panelboards');
  assert.ok(back);
  assert.equal(back.assignedBy, undefined, 'it is sam\'s own task again');
  assert.equal(back.passedBy, undefined);
  assert.equal(back.returnedBy, 'lee');
  assert.equal(back.notes, 'Check lead time first.');
  assert.equal((await tracked('sam')).some((x) => x.title === 'Order the panelboards'), false, 'no longer followed as something given away');
  const slots = await store.list({ prefix: 'assign-out:sam:' });
  for (const b of slots.blobs) { const p = await store.get(b.key, { type: 'json' }); assert.notEqual(p.title, 'Order the panelboards', 'no stale note left behind'); }
});

test('giving away a task that was already on your own list', async () => {
  const own = await callWork(C.sam, 'POST', { kind: 'task', title: 'Pull permit for L2', due: TODAY, notes: 'Fee is on the PO.', project: 'yale' });
  const parent = await callWork(C.sam, 'POST', { kind: 'task', title: 'Parent task', due: TODAY });
  const child = await callWork(C.sam, 'POST', { kind: 'task', title: 'Step after parent', due: TODAY, parentId: parent.data.item.id });
  assert.equal(child.data.item.parentId, parent.data.item.id);
  const r = await callAssign(C.sam, 'PUT', { id: child.data.item.id, to: 'pat' });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  const arrived = (await listOf('pat')).find((i) => i.title === 'Step after parent');
  assert.equal(arrived.assignedBy, 'sam');
  assert.equal(arrived.passedBy, undefined, 'sam gave it directly, nobody passed it on');
  assert.equal(arrived.parentId, undefined, 'a link to a task on another list cannot be followed');
  assert.equal(arrived.parentTitle, 'Parent task', 'but the title it followed still reads');
  const r2 = await callAssign(C.sam, 'PUT', { id: own.data.item.id, to: 'lee' });
  assert.equal(r2.status, 200);
  const onLee = (await listOf('lee')).find((i) => i.title === 'Pull permit for L2');
  assert.equal(onLee.notes, 'Fee is on the PO.');
  assert.equal(onLee.project, own.data.item.project, 'the project goes with it');
  assert.ok(onLee.project, 'and it has one');
  assert.equal(onLee.assignedBy, 'sam');
  const mineNow = await listOf('sam');
  assert.equal(mineNow.some((i) => i.title === 'Pull permit for L2'), false);
  assert.ok(mineNow.some((i) => i.title === 'Parent task'), 'the rest of the list is untouched');
  assert.equal((await tracked('sam')).filter((e) => ['Pull permit for L2', 'Step after parent'].includes(e.title)).length, 2);
});

test('a task from a repeating series can be handed on, and it stops being part of that series', async () => {
  const id = 'abcd1234-2026-12-08';
  const items = await workLib.loadWork(store, 'sam');
  items.push({ id, kind: 'task', title: 'Check truck stickers', notes: '', due: TODAY, time: '', project: '', status: 'open', createdAt: new Date().toISOString(), createdBy: 'repeat', seriesId: 'abcd1234', repeatLabel: 'Monthly, 8th' });
  await workLib.saveWork(store, 'sam', items);
  const r = await callAssign(C.sam, 'PUT', { id, to: 'pat' });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  const arrived = (await listOf('pat')).find((i) => i.title === 'Check truck stickers');
  assert.equal(arrived.seriesId, undefined);
  assert.equal(arrived.repeatLabel, undefined);
});

test('what cannot be handed on', async () => {
  const own = (await callWork(C.sam, 'POST', { kind: 'task', title: 'Finished thing', due: TODAY })).data.item;
  await callWork(C.sam, 'PUT', { id: own.id, status: 'done' });
  assert.match((await callAssign(C.sam, 'PUT', { id: own.id, to: 'pat' })).data.error, /Reopen it first/);
  const appt = (await callWork(C.sam, 'POST', { kind: 'appointment', title: 'Site walk', due: TODAY })).data.item;
  assert.match((await callAssign(C.sam, 'PUT', { id: appt.id, to: 'pat' })).data.error, /Only a task or a follow-up/);
  const open = (await callWork(C.sam, 'POST', { kind: 'task', title: 'Open thing', due: TODAY })).data.item;
  assert.equal((await callAssign(C.sam, 'PUT', { id: 'nope', to: 'pat' })).status, 404);
  assert.equal((await callAssign(C.sam, 'PUT', { to: 'pat' })).status, 400);
  assert.match((await callAssign(C.sam, 'PUT', { id: open.id, to: 'sam' })).data.error, /That is you/);
  assert.match((await callAssign(C.sam, 'PUT', { id: open.id, to: 'ghost' })).data.error, /No one with an account/);
  assert.match((await callAssign(C.sam, 'PUT', { id: open.id, to: 'val' })).data.error, /No one with an account/);
  assert.ok((await listOf('sam')).some((i) => i.id === open.id), 'a refused hand-off leaves the task where it was');
  assert.equal((await callAssign(C.pat, 'PUT', { id: open.id, to: 'lee' })).status, 404, 'you cannot hand off someone else\'s task');
});

// ---- Privacy and tidiness ----

test('you only ever see tasks you gave, and a forged note cannot expose someone else\'s task', async () => {
  const lee = await tracked('lee');
  assert.ok(lee.every((e) => e.title !== 'Race one'), 'lee gave nothing to dana');
  const sams = (await listOf('sam')).find((i) => i.title === 'Parent task');
  await store.setJSON('assign-out:lee:forged', { id: sams.id, to: 'sam', title: 'Parent task', assignedAt: new Date().toISOString() });
  assert.equal((await tracked('lee')).some((e) => e.id === sams.id), false, 'it points at a task lee did not give');
  const left = await store.list({ prefix: 'assign-out:lee:' });
  assert.equal(left.blobs.some((b) => b.key.endsWith(':forged')), false, 'and the bad note is cleared');
});

test('a task that is deleted, or finished long ago, drops out of the follow list', async () => {
  const g = await give('sam', { to: 'pat', title: 'Will be deleted' });
  assert.equal(g.status, 200);
  const t = (await listOf('pat')).find((i) => i.title === 'Will be deleted');
  assert.ok((await tracked('sam')).some((e) => e.title === 'Will be deleted'));
  await callWork(C.pat, 'DELETE', { id: t.id });
  assert.equal((await tracked('sam')).some((e) => e.title === 'Will be deleted'), false);
  const g2 = await give('sam', { to: 'pat', title: 'Done ages ago' });
  assert.equal(g2.status, 200);
  const t2 = (await listOf('pat')).find((i) => i.title === 'Done ages ago');
  const items = await workLib.loadWork(store, 'pat');
  const idx = items.findIndex((i) => i.id === t2.id);
  items[idx] = { ...items[idx], status: 'done', completedAt: new Date(Date.now() - 45 * 86400000).toISOString() };
  await store.setJSON(workLib.workKey('pat'), items);
  assert.equal((await tracked('sam')).some((e) => e.title === 'Done ages ago'), false, 'finished more than 30 days ago');
  const g3 = await give('sam', { to: 'pat', title: 'Done last week' });
  const t3 = (await listOf('pat')).find((i) => i.title === 'Done last week');
  await callWork(C.pat, 'PUT', { id: t3.id, status: 'done' });
  assert.ok((await tracked('sam')).some((e) => e.title === 'Done last week' && e.status === 'done'));
  assert.equal(g3.status, 200);
});

test('a slot with unreadable content is cleared and does not break the list', async () => {
  await store.set('assign-in:lee:junk1', 'not json at all');
  await store.setJSON('assign-in:lee:junk2', { id: 'zzzzzzzzzzzz' });
  await store.setJSON('assign-in:lee:junk3', null);
  const items = await listOf('lee');
  assert.ok(Array.isArray(items));
  const left = await store.list({ prefix: 'assign-in:lee:' });
  assert.equal(left.blobs.length, 0);
});

// ---- The Assistant ----

test('the Assistant gives a task to a person by name, and the person finds it on their list', async () => {
  const r = await tool('sam', 'add_item', { kind: 'task', title: 'Order wire for L3', due_date: TODAY, assign_to: 'Pat', notes: 'THHN, 500 ft.', project: 'yale' });
  assert.equal(r.isError, false, r.content);
  assert.equal(r.changed, true);
  assert.match(r.label, new RegExp(`^Gave to pat: Order wire for L3 · ${TODAY}$`));
  const saved = JSON.parse(r.content).saved;
  assert.equal(saved.assigned_to, 'pat');
  assert.equal(saved.assigned_by, 'sam');
  assert.match(saved.note, /next time they open/);
  assert.equal((await workLib.loadWork(store, 'sam')).some((i) => i.title === 'Order wire for L3'), false);
  const list = JSON.parse((await tool('pat', 'list_items', { status: 'all' })).content);
  const mine = list.items.find((i) => i.title === 'Order wire for L3');
  assert.ok(mine, 'it is there as soon as pat\'s list is read');
  assert.equal(mine.assigned_by, 'sam');
  assert.equal(mine.project, 'Yale OML (Main)');
});

test('the Assistant refuses unclear names and combinations that cannot work, and says why', async () => {
  const bad = async (input, re) => {
    const r = await tool('sam', 'add_item', input);
    assert.equal(r.isError, true, JSON.stringify(input));
    assert.match(JSON.parse(r.content).error, re);
  };
  await bad({ kind: 'task', title: 'x', assign_to: 'dan' }, /more than one person: danny \(Prefab\), Dana|more than one person: dana \(Estimator\), danny/);
  await bad({ kind: 'task', title: 'x', assign_to: 'zed' }, /No one with an account matches "zed".*pat \(Office\)/);
  await bad({ kind: 'task', title: 'x', assign_to: 'sam' }, /That is you/);
  await bad({ kind: 'appointment', title: 'x', due_date: TODAY, assign_to: 'pat' }, /appointment stays on your own calendar/);
  await bad({ kind: 'task', title: 'x', assign_to: 'pat', repeat: { frequency: 'monthly', day: '3' } }, /cannot repeat/);
  await bad({ kind: 'task', title: 'x', assign_to: 'pat', follows: 'abc' }, /cannot follow/);
});

test('the Assistant can pass a task on and send one back', async () => {
  const mine = (await tool('pat', 'list_items', {}));
  const item = JSON.parse(mine.content).items.find((i) => i.title === 'Order wire for L3');
  const pass = await tool('pat', 'hand_off_item', { id: item.id, to: 'lee' });
  assert.equal(pass.isError, false, pass.content);
  assert.match(pass.label, /^Gave to lee: Order wire for L3$/);
  assert.equal(JSON.parse(pass.content).handed_off.sent_back, false);
  const onLee = JSON.parse((await tool('lee', 'list_items', {})).content).items.find((i) => i.title === 'Order wire for L3');
  assert.equal(onLee.assigned_by, 'sam');
  const back = await tool('lee', 'hand_off_item', { id: onLee.id, to: 'sam' });
  assert.equal(back.isError, false, back.content);
  assert.match(back.label, /^Sent back to sam: Order wire for L3$/);
  assert.equal(JSON.parse(back.content).handed_off.sent_back, true);
  const home = JSON.parse((await tool('sam', 'list_items', {})).content).items.find((i) => i.title === 'Order wire for L3');
  assert.equal(home.sent_back_by, 'lee');
  assert.equal(home.assigned_by, undefined);
  assert.equal((await tool('lee', 'hand_off_item', { id: 'nope', to: 'sam' })).isError, true);
  assert.equal((await tool('lee', 'hand_off_item', { to: 'sam' })).isError, true);
});

test('the Assistant can report how the tasks you gave are going', async () => {
  await tool('sam', 'add_item', { kind: 'task', title: 'Track me', due_date: TODAY, assign_to: 'dana' });
  const t = JSON.parse((await tool('dana', 'list_items', {})).content).items.find((i) => i.title === 'Track me');
  await tool('dana', 'update_item', { id: t.id, notes: 'Started.' });
  let r = await tool('sam', 'list_assigned', {});
  assert.equal(r.isError, false);
  assert.equal(r.changed, false);
  let row = JSON.parse(r.content).items.find((i) => i.title === 'Track me');
  assert.equal(row.assigned_to, 'dana');
  assert.equal(row.status, 'open');
  assert.equal(row.notes, 'Started.');
  await tool('dana', 'update_item', { id: t.id, status: 'done' });
  r = await tool('sam', 'list_assigned', {});
  row = JSON.parse(r.content).items.find((i) => i.title === 'Track me');
  assert.equal(row.status, 'done');
  assert.ok(row.done_on);
  await tool('sam', 'add_item', { kind: 'task', title: 'Not opened', assign_to: 'lee' });
  row = JSON.parse((await tool('sam', 'list_assigned', {})).content).items.find((i) => i.title === 'Not opened');
  assert.equal(row.status, 'not opened yet');
});

test('the Assistant is told who it can give tasks to, and how', async () => {
  const add = assistant.TOOLS.find((t) => t.name === 'add_item');
  assert.ok(add.input_schema.properties.assign_to);
  assert.ok(assistant.TOOLS.some((t) => t.name === 'hand_off_item'));
  assert.ok(assistant.TOOLS.some((t) => t.name === 'list_assigned'));
  const config = await assistant.loadAssistantConfig(store);
  const prompt = await assistant.buildSystemPrompt({ store, session: { username: 'sam', profile: 'Project Manager', role: 'user' }, config, today: TODAY });
  assert.match(prompt, /People this person can give tasks to/);
  assert.match(prompt, /- pat, Office/);
  assert.match(prompt, /- root, Administrator/);
  assert.doesNotMatch(prompt, /- sam, Project Manager/, 'the roster leaves out the person asking');
  assert.doesNotMatch(prompt, /- val/, 'and view-only accounts');
  assert.match(prompt, /assign_to/);
  assert.match(prompt, /hand_off_item/);
  assert.match(prompt, /list_assigned/);
});
