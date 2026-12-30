// Tests for repeating tasks (a day each month, a weekday each week) and chained tasks (a next step built on an earlier one).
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
const R = await mod('shared/repeats.js');
const logic = await mod('src/widgets/todayLogic.js');

// Everything the tests need is set up before the first test, so nothing is still loading when they start.
process.env.SESSION_SECRET = 'test-secret-test-secret';
process.env.ADMIN_USERNAME = 'root';
const blobs = new BlobsServer({ directory: fs.mkdtempSync(path.join(os.tmpdir(), 'repeats-blobs-')), token: 't', logger: () => {} });
const { port } = await blobs.start();
process.env.NETLIFY_BLOBS_CONTEXT = Buffer.from(JSON.stringify({ edgeURL: `http://localhost:${port}`, uncachedEdgeURL: `http://localhost:${port}`, token: 't', siteID: 's' })).toString('base64');
after(async () => { await blobs.stop?.(); });

const { createSessionCookie, hashPassword } = await mod('netlify/functions/lib/auth.js');
const { hubStore } = await mod('netlify/functions/lib/store.js');
const { saveUsers } = await mod('netlify/functions/lib/users.js');
const work = (await mod('netlify/functions/work.js')).default;
const repeatsApi = (await mod('netlify/functions/work-repeats.js')).default;
const lib = await mod('netlify/functions/lib/repeats.js');
const workLib = await mod('netlify/functions/lib/work.js');
const store = hubStore();
await saveUsers(store, [
  { username: 'sam', passwordHash: hashPassword('passw0rd!x'), role: 'user', profile: 'Project Manager' },
  { username: 'pat', passwordHash: hashPassword('passw0rd!x'), role: 'user', profile: 'Office' },
  { username: 'lee', passwordHash: hashPassword('passw0rd!x'), role: 'user', profile: 'Office' },
  { username: 'val', passwordHash: hashPassword('passw0rd!x'), role: 'viewer', profile: 'Viewer' },
]);
const cookie = (u, role) => createSessionCookie({ username: u, role, profile: '' }).split(';')[0];
const SAM = cookie('sam', 'user'); const PAT = cookie('pat', 'user'); const VAL = cookie('val', 'viewer');

const hit = (handler, url) => async (who, method, body) => {
  const res = await handler(new Request(`http://t.local${url}`, { method, headers: { cookie: who, 'content-type': 'application/json', origin: 'http://t.local' }, body: body && method !== 'GET' ? JSON.stringify(body) : undefined }));
  return { status: res.status, data: await res.json() };
};
const callWork = (who, method, body, query = '') => hit(work, `/api/work${query}`)(who, method, body);
const callRepeats = hit(repeatsApi, '/api/work/repeats');

// "today" for the API tests is the real date, because the server only believes a date close to its own clock.
const now = new Date();
const pad = (n) => String(n).padStart(2, '0');
const TODAY = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
const dayOf = (iso) => Number(iso.slice(8));

// ---- The rules ----

test('a repeat is read from a form or from the Assistant in any reasonable wording', () => {
  assert.deepEqual(R.parseRule({ type: 'monthly', day: 10 }).rule, { type: 'monthly', day: 10 });
  assert.deepEqual(R.parseRule({ type: 'monthly', day: '10th' }).rule, { type: 'monthly', day: 10 });
  assert.deepEqual(R.parseRule({ frequency: 'Monthly', day: '1' }).rule, { type: 'monthly', day: 1 });
  assert.deepEqual(R.parseRule({ type: 'weekly', day: 'monday' }).rule, { type: 'weekly', day: 1 });
  assert.deepEqual(R.parseRule({ type: 'weekly', day: 'Fri' }).rule, { type: 'weekly', day: 5 });
  assert.deepEqual(R.parseRule({ type: 'weekly', day: 0 }).rule, { type: 'weekly', day: 0 });
  assert.deepEqual(R.parseRule({ type: 'weekly', day: '6' }).rule, { type: 'weekly', day: 6 });
  for (const bad of [null, {}, { type: 'daily', day: 1 }, { type: 'monthly', day: 0 }, { type: 'monthly', day: 32 }, { type: 'monthly', day: 'tenth' },
    { type: 'monthly', day: 1.5 }, { type: 'weekly', day: 'someday' }, { type: 'weekly', day: 7 }, { type: 'weekly', day: 'm' }, { type: 'weekly' }]) {
    assert.ok(R.parseRule(bad).error, `should refuse ${JSON.stringify(bad)}`);
  }
});

test('a day of the month that a short month does not have lands on its last day', () => {
  const on = (day, iso) => R.occursOn({ type: 'monthly', day }, iso);
  assert.ok(on(10, '2026-12-10') && !on(10, '2026-12-11') && !on(10, '2026-12-09'));
  assert.ok(on(31, '2026-12-31') && on(31, '2026-04-30') && on(31, '2026-02-28') && !on(31, '2026-04-29'));
  assert.ok(on(31, '2028-02-29') && !on(31, '2028-02-28'), 'leap year');
  assert.ok(on(30, '2026-02-28') && on(29, '2026-02-28') && on(29, '2028-02-29'));
  assert.ok(!on(30, '2026-03-29') && on(30, '2026-03-30'));
});

test('a weekday repeat lands on that weekday every week', () => {
  // 2026-12-08 is a Tuesday
  const tue = { type: 'weekly', day: 2 };
  assert.ok(R.occursOn(tue, '2026-12-08') && R.occursOn(tue, '2026-12-15') && !R.occursOn(tue, '2026-12-09'));
  assert.equal(R.weekdayIndex('2026-12-08'), 2);
  assert.equal(R.weekdayIndex('2026-12-06'), 0);
});

test('the next day a rule lands on counts today, and crosses month and year ends', () => {
  const m10 = { type: 'monthly', day: 10 };
  assert.equal(R.nextOn(m10, '2026-12-10'), '2026-12-10');
  assert.equal(R.nextOn(m10, '2026-12-11'), '2027-01-10');
  assert.equal(R.nextOn(m10, '2026-12-08'), '2026-12-10');
  assert.equal(R.nextOn({ type: 'monthly', day: 31 }, '2027-02-01'), '2027-02-28');
  assert.equal(R.nextOn({ type: 'weekly', day: 1 }, '2026-12-08'), '2026-12-14');
  assert.equal(R.nextOn({ type: 'weekly', day: 2 }, '2026-12-08'), '2026-12-08');
  assert.equal(R.nextOn(m10, 'not a date'), '');
});

test('the days between two dates leave out the first and include the last', () => {
  const mon = { type: 'weekly', day: 1 };
  assert.deepEqual(R.datesBetween(mon, '2026-12-07', '2026-12-21'), ['2026-12-14', '2026-12-21']);
  assert.deepEqual(R.datesBetween(mon, '2026-12-06', '2026-12-07'), ['2026-12-07']);
  assert.deepEqual(R.datesBetween({ type: 'monthly', day: 10 }, '2026-11-30', '2027-02-10'), ['2026-12-10', '2027-01-10', '2027-02-10']);
  assert.deepEqual(R.datesBetween(mon, '2026-12-08', '2026-12-08'), []);
  assert.deepEqual(R.datesBetween(mon, '2026-12-09', '2026-12-08'), []);
});

test('a rule is described in plain words', () => {
  assert.equal(R.describeRule({ type: 'monthly', day: 10 }), 'Monthly on the 10th');
  assert.equal(R.describeRule({ type: 'weekly', day: 1 }), 'Every Monday');
  assert.match(R.describeRule({ type: 'monthly', day: 31 }), /last day of a shorter month/);
  assert.equal(R.shortRule({ type: 'monthly', day: 22 }), 'Monthly, 22nd');
  assert.equal(R.shortRule({ type: 'weekly', day: 5 }), 'Weekly, Friday');
  assert.deepEqual([1, 2, 3, 4, 11, 12, 13, 21, 22, 23, 30].map(R.ordinal), ['1st', '2nd', '3rd', '4th', '11th', '12th', '13th', '21st', '22nd', '23rd', '30th']);
});

// ---- Repeating tasks, through the API ----

test('a repeat that lands on today puts the task in the list at once, with a blank note', async () => {
  const made = await callRepeats(SAM, 'POST', { title: 'Back up stored material billing', repeat: { type: 'monthly', day: dayOf(TODAY) }, today: TODAY });
  assert.equal(made.status, 200, JSON.stringify(made.data));
  assert.equal(made.data.repeat.title, 'Back up stored material billing');
  const task = made.data.items.find((i) => i.seriesId === made.data.repeat.id);
  assert.ok(task, 'today\'s task was created');
  assert.equal(task.due, TODAY);
  assert.equal(task.status, 'open');
  assert.equal(task.notes, '');
  assert.equal(task.kind, 'task');
  assert.equal(task.createdBy, 'repeat');
  assert.match(task.repeatLabel, /^Monthly, \d+(st|nd|rd|th)$/);
});

test('opening the list again, any number of times, never makes a second copy', async () => {
  for (let n = 0; n < 4; n += 1) await callWork(SAM, 'GET', undefined, `?today=${TODAY}`);
  const items = (await callWork(SAM, 'GET', undefined, `?today=${TODAY}`)).data.items;
  assert.equal(items.filter((i) => i.title === 'Back up stored material billing').length, 1);
});

test('a repeat for another day makes nothing today, but is listed', async () => {
  const other = dayOf(TODAY) === 15 ? 16 : 15;
  const made = await callRepeats(SAM, 'POST', { title: 'Check the lift certificates', repeat: { type: 'monthly', day: other }, today: TODAY });
  assert.equal(made.status, 200);
  const got = (await callWork(SAM, 'GET', undefined, `?today=${TODAY}`)).data;
  assert.ok(got.repeats.some((r) => r.title === 'Check the lift certificates'));
  assert.ok(!got.items.some((i) => i.title === 'Check the lift certificates' && i.due === TODAY && other !== dayOf(TODAY)));
});

test('a weekly repeat names a weekday and lands on it', async () => {
  const dayName = R.WEEKDAYS[R.weekdayIndex(TODAY)];
  const made = await callRepeats(SAM, 'POST', { title: 'Send the weekly manpower report', repeat: { type: 'weekly', day: dayName }, today: TODAY });
  assert.equal(made.status, 200);
  assert.deepEqual(made.data.repeat.rule, { type: 'weekly', day: R.weekdayIndex(TODAY) });
  assert.ok(made.data.items.some((i) => i.title === 'Send the weekly manpower report' && i.due === TODAY));
});

test('a missed day does not stop the next one: each scheduled day gets its own fresh task', async () => {
  // A weekly Monday task, first scheduled well in the past, then opened three Mondays later.
  const { repeat } = await lib.addRepeat(store, 'pat', { title: 'Weekly look-ahead', repeat: { type: 'weekly', day: 'monday' } }, [], '2026-12-01');
  await lib.materialize(store, 'pat', '2026-12-07');
  let items = await workLib.loadWork(store, 'pat');
  assert.deepEqual(items.filter((i) => i.seriesId === repeat.id).map((i) => i.due), ['2026-12-07']);
  // Not finished. Two more Mondays pass with the list not opened.
  await lib.materialize(store, 'pat', '2026-12-22');
  items = await workLib.loadWork(store, 'pat');
  const mine = items.filter((i) => i.seriesId === repeat.id);
  assert.deepEqual(mine.map((i) => i.due), ['2026-12-07', '2026-12-14', '2026-12-21']);
  assert.ok(mine.every((i) => i.status === 'open'), 'missed ones stay open, one for each day');
  assert.equal(new Set(mine.map((i) => i.id)).size, 3);
  // Finishing one changes nothing about the others, and nothing new appears the same day.
  await workLib.changeItem(store, 'pat', mine[0].id, { status: 'done' }, []);
  await lib.materialize(store, 'pat', '2026-12-22');
  assert.equal((await workLib.loadWork(store, 'pat')).filter((i) => i.seriesId === repeat.id).length, 3);
  assert.equal((await workLib.loadWork(store, 'pat')).filter((i) => i.seriesId === repeat.id && i.status === 'open').length, 2);
  await lib.removeRepeat(store, 'pat', repeat.id);
});

test('catching up after a long gap goes back five weeks, no further', async () => {
  const { repeat } = await lib.addRepeat(store, 'lee', { title: 'Monday safety check', repeat: { type: 'weekly', day: 1 } }, [], '2026-01-05');
  await lib.materialize(store, 'lee', '2026-12-08');
  const dues = (await workLib.loadWork(store, 'lee')).filter((i) => i.seriesId === repeat.id).map((i) => i.due);
  assert.deepEqual(dues, ['2026-11-09', '2026-11-16', '2026-11-23', '2026-11-30', '2026-12-07']);
  const monthly = (await lib.addRepeat(store, 'lee', { title: 'Month-end billing', repeat: { type: 'monthly', day: 10 } }, [], '2026-01-01')).repeat;
  await lib.materialize(store, 'lee', '2026-12-08');
  const m = (await workLib.loadWork(store, 'lee')).filter((i) => i.seriesId === monthly.id).map((i) => i.due);
  assert.deepEqual(m, ['2026-11-10'], 'months of missed days do not pile up');
});

test('a repeat never creates tasks for days before it was started', async () => {
  const { repeat } = await lib.addRepeat(store, 'lee', { title: 'Started today', repeat: { type: 'weekly', day: 'monday' } }, [], '2026-12-08'); // a Tuesday
  await lib.materialize(store, 'lee', '2026-12-22');
  const dues = (await workLib.loadWork(store, 'lee')).filter((i) => i.seriesId === repeat.id).map((i) => i.due);
  assert.deepEqual(dues, ['2026-12-14', '2026-12-21']);
});

test('day 31 repeats land on the last day of shorter months', async () => {
  const { repeat } = await lib.addRepeat(store, 'lee', { title: 'Month-end close', repeat: { type: 'monthly', day: 31 } }, [], '2026-11-29');
  const dues = async () => (await workLib.loadWork(store, 'lee')).filter((i) => i.seriesId === repeat.id).map((i) => i.due);
  await lib.materialize(store, 'lee', '2026-12-08');
  assert.deepEqual(await dues(), ['2026-11-30'], 'November has 30 days');
  await lib.materialize(store, 'lee', '2027-01-31');
  await lib.materialize(store, 'lee', '2027-03-01');
  assert.deepEqual(await dues(), ['2026-11-30', '2026-12-31', '2027-01-31', '2027-02-28'], 'and February has 28');
});

test('the tasks a repeat makes are ordinary: they can be moved, finished and deleted without being brought back', async () => {
  const { repeat } = await lib.addRepeat(store, 'lee', { title: 'Ordinary task', repeat: { type: 'weekly', day: 'monday' } }, [], '2026-12-07');
  await lib.materialize(store, 'lee', '2026-12-07');
  const id = `${repeat.id}-2026-12-07`;
  assert.ok((await workLib.loadWork(store, 'lee')).some((i) => i.id === id));
  await workLib.changeItem(store, 'lee', id, { due: '2026-12-08', notes: 'moved a day' }, []);
  await lib.materialize(store, 'lee', '2026-12-08');
  const after = (await workLib.loadWork(store, 'lee')).filter((i) => i.seriesId === repeat.id);
  assert.equal(after.length, 1);
  assert.equal(after[0].due, '2026-12-08');
  await workLib.removeItem(store, 'lee', id);
  await lib.materialize(store, 'lee', '2026-12-09');
  assert.equal((await workLib.loadWork(store, 'lee')).filter((i) => i.seriesId === repeat.id).length, 0, 'a deleted day stays deleted');
});

test('if a run stopped after saving the tasks but before the record, the next run does not duplicate them', async () => {
  const { repeat } = await lib.addRepeat(store, 'lee', { title: 'Interrupted', repeat: { type: 'weekly', day: 'monday' } }, [], '2026-12-07');
  const id = `${repeat.id}-2026-12-07`;
  const items = await workLib.loadWork(store, 'lee');
  items.push({ id, kind: 'task', title: 'Interrupted', notes: '', due: '2026-12-07', time: '', project: '', status: 'open', createdAt: new Date().toISOString(), seriesId: repeat.id });
  await workLib.saveWork(store, 'lee', items);
  await lib.materialize(store, 'lee', '2026-12-07');
  assert.equal((await workLib.loadWork(store, 'lee')).filter((i) => i.seriesId === repeat.id).length, 1);
});

test('stopping a repeat keeps what it already made and makes nothing more', async () => {
  const made = await callRepeats(SAM, 'POST', { title: 'Stop me', repeat: { type: 'weekly', day: R.weekdayIndex(TODAY) }, today: TODAY });
  const id = made.data.repeat.id;
  assert.ok(made.data.items.some((i) => i.seriesId === id));
  const gone = await callRepeats(SAM, 'DELETE', { id });
  assert.equal(gone.status, 200);
  assert.ok(!gone.data.repeats.some((r) => r.id === id));
  const tomorrow = R.addDaysIso(TODAY, 8);
  await lib.materialize(store, 'sam', tomorrow);
  const mine = (await workLib.loadWork(store, 'sam')).filter((i) => i.seriesId === id);
  assert.equal(mine.length, 1, 'the one already made stays, nothing new');
  assert.equal((await callRepeats(SAM, 'DELETE', { id })).status, 404);
});

test('a bad repeat is refused and nothing is saved', async () => {
  const before = (await callRepeats(SAM, 'GET')).data.repeats.length;
  assert.equal((await callRepeats(SAM, 'POST', { title: '', repeat: { type: 'monthly', day: 5 }, today: TODAY })).status, 400);
  assert.equal((await callRepeats(SAM, 'POST', { title: 'No day', repeat: { type: 'monthly', day: 40 }, today: TODAY })).status, 400);
  assert.equal((await callRepeats(SAM, 'POST', { title: 'No type', repeat: {}, today: TODAY })).status, 400);
  assert.equal((await callRepeats(SAM, 'POST', { title: 'No date', repeat: { type: 'monthly', day: 5 } })).status, 400);
  assert.equal((await callRepeats(SAM, 'POST', { title: 'Far date', repeat: { type: 'monthly', day: 5 }, today: '2031-01-01' })).status, 400);
  assert.equal((await callRepeats(SAM, 'POST', { title: 'Bad project', repeat: { type: 'monthly', day: 5 }, project: 'no-such-project', today: TODAY })).status, 400);
  assert.equal((await callRepeats(SAM, 'GET')).data.repeats.length, before);
});

test('a date far from the real date is not believed when opening the list', async () => {
  const before = (await callWork(SAM, 'GET')).data.items.length;
  const got = await callWork(SAM, 'GET', undefined, '?today=2031-06-10');
  assert.equal(got.status, 200);
  assert.equal(got.data.items.length, before, 'nothing created');
  assert.equal((await callWork(SAM, 'GET', undefined, '?today=garbage')).status, 200);
});

test('a person can have 50 repeating tasks, not 51', async () => {
  for (let n = 0; n < 50; n += 1) {
    const r = await lib.addRepeat(store, 'val2', { title: `Series ${n}`, repeat: { type: 'monthly', day: 1 } }, [], '2026-12-08');
    assert.ok(r.repeat, `series ${n}`);
  }
  assert.match((await lib.addRepeat(store, 'val2', { title: 'One too many', repeat: { type: 'monthly', day: 1 } }, [], '2026-12-08')).error, /up to 50/);
});

test('repeating tasks are private: nobody else sees them or can stop them, and viewers have none', async () => {
  const made = await callRepeats(SAM, 'POST', { title: 'Sam only repeat', repeat: { type: 'weekly', day: 'friday' }, today: TODAY });
  const id = made.data.repeat.id;
  assert.ok(!JSON.stringify((await callRepeats(PAT, 'GET')).data).includes('Sam only repeat'));
  assert.equal((await callRepeats(PAT, 'DELETE', { id })).status, 404);
  assert.ok((await callRepeats(SAM, 'GET')).data.repeats.some((r) => r.id === id));
  for (const m of ['GET', 'POST', 'DELETE']) assert.equal((await callRepeats(VAL, m, { id, title: 'x', repeat: { type: 'monthly', day: 1 }, today: TODAY })).status, 403);
  assert.equal((await callRepeats('', 'GET')).status, 401);
});

// ---- Chained tasks ----

test('a next step is built on a finished task, linked to it, in the same project', async () => {
  const projects = [{ id: 'yale', name: 'Yale OML (Main)', status: 'active' }];
  await workLib.addItem(store, 'pat', { kind: 'task', title: 'x', project: '' }, projects); // make sure the list exists
  const a = (await workLib.addItem(store, 'pat', { kind: 'task', title: 'Get response from Max Nagy on fire alarm cable', due: '2026-12-08', project: 'yale' }, projects)).item;
  await workLib.changeItem(store, 'pat', a.id, { status: 'done', notes: 'Max says FPLP-rated, 2 conductor shielded.' }, projects);
  const b = await workLib.addItem(store, 'pat', { kind: 'task', title: 'Submit to Windy City for cut sheets', due: '2026-12-08', parentId: a.id }, projects);
  assert.ok(b.item, JSON.stringify(b));
  assert.equal(b.item.parentId, a.id);
  assert.equal(b.item.parentTitle, 'Get response from Max Nagy on fire alarm cable');
  assert.equal(b.item.project, 'yale', 'it starts in the same project');
  assert.equal(b.item.status, 'open');
  assert.equal(b.item.notes, '', 'the parent\'s note stays with the parent');
});

test('the chain can go on as long as it needs to, and each step keeps its own place', async () => {
  const projects = [];
  const a = (await workLib.addItem(store, 'pat', { kind: 'task', title: 'Step one', due: '2026-12-01' }, projects)).item;
  const b = (await workLib.addItem(store, 'pat', { kind: 'task', title: 'Step two', due: '2026-12-02', parentId: a.id }, projects)).item;
  const c = (await workLib.addItem(store, 'pat', { kind: 'task', title: 'Step three', due: '2026-12-03', parentId: b.id }, projects)).item;
  const d = (await workLib.addItem(store, 'pat', { kind: 'task', title: 'Step four', due: '2026-12-04', parentId: c.id }, projects)).item;
  assert.equal(d.parentId, c.id);
  const items = await workLib.loadWork(store, 'pat');
  const chain = logic.chainOf(items, c.id);
  assert.deepEqual(chain.map((s) => s.title), ['Step one', 'Step two', 'Step three', 'Step four']);
  assert.deepEqual(chain.map((s) => s.depth), [0, 1, 2, 3]);
  assert.deepEqual(chain.map((s) => s.current), [false, false, true, false]);
  assert.deepEqual(logic.chainOf(items, a.id).map((s) => s.title), ['Step one', 'Step two', 'Step three', 'Step four'], 'the same chain from any step');
});

test('a next step can follow an open task too, but only one that exists and is yours', async () => {
  const open = (await workLib.addItem(store, 'pat', { kind: 'task', title: 'Still open', due: '2026-12-08' }, [])).item;
  assert.ok((await workLib.addItem(store, 'pat', { kind: 'task', title: 'After open', parentId: open.id }, [])).item);
  assert.match((await workLib.addItem(store, 'pat', { kind: 'task', title: 'After nothing', parentId: 'nope' }, [])).error, /No item with id/);
  const sams = (await callWork(SAM, 'POST', { kind: 'task', title: 'Sam task', due: TODAY })).data.item;
  const cross = await callWork(PAT, 'POST', { kind: 'task', title: 'Pat tries to follow Sam', parentId: sams.id });
  assert.equal(cross.status, 400, 'another person\'s task cannot be followed');
  assert.ok(!(await callWork(PAT, 'GET')).data.items.some((i) => i.title === 'Pat tries to follow Sam'));
});

test('through the API: a next step is created with a link, and the link cannot be edited afterwards', async () => {
  const first = (await callWork(SAM, 'POST', { kind: 'task', title: 'Parent', due: TODAY })).data.item;
  const other = (await callWork(SAM, 'POST', { kind: 'task', title: 'Other', due: TODAY })).data.item;
  const kid = await callWork(SAM, 'POST', { kind: 'task', title: 'Child', due: TODAY, parentId: first.id });
  assert.equal(kid.status, 200);
  assert.equal(kid.data.item.parentId, first.id);
  const edit = await callWork(SAM, 'PUT', { id: kid.data.item.id, parentId: other.id, title: 'Child renamed' });
  assert.equal(edit.status, 200);
  assert.equal(edit.data.item.parentId, first.id, 'parentId is not editable');
  assert.equal(edit.data.item.title, 'Child renamed');
});

test('if an earlier step is deleted the later ones keep its title', async () => {
  const projects = [];
  const a = (await workLib.addItem(store, 'pat', { kind: 'task', title: 'Soon deleted', due: '2026-12-01' }, projects)).item;
  const b = (await workLib.addItem(store, 'pat', { kind: 'task', title: 'Survivor', due: '2026-12-02', parentId: a.id }, projects)).item;
  await workLib.removeItem(store, 'pat', a.id);
  const items = await workLib.loadWork(store, 'pat');
  const survivor = items.find((i) => i.id === b.id);
  assert.equal(survivor.parentTitle, 'Soon deleted');
  assert.equal(logic.parentTitleOf(items, survivor), 'Soon deleted');
  const chain = logic.chainOf(items, b.id);
  assert.deepEqual(chain.map((s) => [s.title, !!s.missing]), [['Soon deleted', true], ['Survivor', false]]);
});

test('chain helpers: who is linked, what a step follows, and tasks that are not in a chain', async () => {
  const items = [
    { id: 'a', title: 'A', status: 'done', createdAt: '2026-12-01T10:00:00Z' },
    { id: 'b', title: 'B', status: 'open', parentId: 'a', parentTitle: 'A', createdAt: '2026-12-02T10:00:00Z' },
    { id: 'lone', title: 'Lone', status: 'open', createdAt: '2026-12-03T10:00:00Z' },
  ];
  assert.deepEqual([...logic.linkedIds(items)].sort(), ['a', 'b']);
  assert.equal(logic.parentTitleOf(items, items[1]), 'A');
  assert.equal(logic.parentTitleOf(items, items[0]), '');
  assert.equal(logic.chainOf(items, 'lone'), null);
  assert.equal(logic.chainOf(items, 'nope'), null);
  assert.equal(logic.chainOf(null, 'a'), null);
  assert.deepEqual(logic.chainOf(items, 'b').map((s) => s.id), ['a', 'b']);
});

test('chain helpers: two next steps after the same task are both shown, and a loop cannot hang them', async () => {
  const items = [
    { id: 'a', title: 'A', createdAt: '1' },
    { id: 'b', title: 'B', parentId: 'a', createdAt: '2' },
    { id: 'c', title: 'C', parentId: 'a', createdAt: '3' },
    { id: 'd', title: 'D', parentId: 'b', createdAt: '4' },
  ];
  assert.deepEqual(logic.chainOf(items, 'c').map((s) => [s.id, s.depth]), [['a', 0], ['b', 1], ['d', 2], ['c', 1]]);
  const loop = [{ id: 'x', title: 'X', parentId: 'y', createdAt: '1' }, { id: 'y', title: 'Y', parentId: 'x', createdAt: '2' }];
  const chain = logic.chainOf(loop, 'x');
  assert.ok(chain.length <= 2);
});

// ---- The Assistant ----

const assistant = await mod('netlify/functions/lib/assistant.js');
const ctxFor = (username, extra = {}) => ({ store, username, projects: [{ id: 'yale', name: 'Yale OML (Main)', job: '39022', status: 'active' }], today: TODAY, ...extra });
const tool = (username, name, input, extra) => assistant.runTool(name, input, ctxFor(username, extra));

test('the Assistant can make a task that repeats on a day each month', async () => {
  const r = await tool('sam', 'add_item', { kind: 'task', title: 'Acquire backup for stored material billing', repeat: { frequency: 'monthly', day: String(dayOf(TODAY)) } });
  assert.equal(r.isError, false, r.content);
  assert.equal(r.changed, true);
  assert.match(r.label, /^Added repeating task: Acquire backup for stored material billing · Monthly on the /);
  const saved = JSON.parse(r.content).saved;
  assert.equal(saved.on_the_list_today, true);
  const items = await workLib.loadWork(store, 'sam');
  const today = items.filter((i) => i.title === 'Acquire backup for stored material billing');
  assert.equal(today.length, 1);
  assert.equal(today[0].due, TODAY);
  assert.equal(today[0].createdBy, 'repeat');
});

test('the Assistant can make a task that repeats on a weekday, and says when the first one lands', async () => {
  const dayName = R.WEEKDAYS[(R.weekdayIndex(TODAY) + 3) % 7];
  const r = await tool('sam', 'add_item', { kind: 'task', title: 'Order weekly consumables', repeat: { frequency: 'weekly', day: dayName.toLowerCase() } });
  assert.equal(r.isError, false, r.content);
  const saved = JSON.parse(r.content).saved;
  assert.equal(saved.repeating, `Every ${dayName}`);
  assert.equal(saved.on_the_list_today, false);
  assert.equal(saved.first_task_on, R.addDaysIso(TODAY, 3));
});

test('the Assistant refuses a repeat that does not make sense, and saves nothing', async () => {
  const before = (await lib.loadRepeats(store, 'pat')).length;
  const cases = [
    [{ kind: 'task', title: 'With a date', due_date: TODAY, repeat: { frequency: 'monthly', day: '5' } }, /Leave due_date out/],
    [{ kind: 'appointment', title: 'A meeting', repeat: { frequency: 'monthly', day: '5' } }, /Only a task can repeat/],
    [{ kind: 'task', title: 'Bad day', repeat: { frequency: 'monthly', day: '45' } }, /1 to 31/],
    [{ kind: 'task', title: 'Bad word', repeat: { frequency: 'weekly', day: 'someday' } }, /day of the week/],
    [{ kind: 'task', title: 'Both', follows: 'abc', repeat: { frequency: 'weekly', day: 'monday' } }, /cannot also follow/],
    [{ kind: 'task', title: 'Wrong project', project: 'nonesuch', repeat: { frequency: 'weekly', day: 'monday' } }, /No active project/],
  ];
  for (const [input, message] of cases) {
    const r = await tool('pat', 'add_item', input);
    assert.equal(r.isError, true, input.title);
    assert.match(r.content, message, input.title);
  }
  assert.equal((await lib.loadRepeats(store, 'pat')).length, before);
});

test('the Assistant sees repeating tasks that have come due when it lists the work', async () => {
  const start = R.addDaysIso(TODAY, -14);
  const { repeat } = await lib.addRepeat(store, 'lee-fortnight', { title: 'Fortnight old repeat', repeat: { type: 'weekly', day: R.weekdayIndex(TODAY) } }, [], start);
  const r = await tool('lee-fortnight', 'list_items', {});
  const listed = JSON.parse(r.content).items.filter((i) => i.title === 'Fortnight old repeat');
  assert.deepEqual(listed.map((i) => i.due).sort(), [start, R.addDaysIso(TODAY, -7), TODAY]);
  assert.ok(listed.every((i) => i.repeating && /^Weekly, /.test(i.repeating)));
  await lib.removeRepeat(store, 'lee-fortnight', repeat.id);
});

test('the Assistant builds a next step on a finished task, linked, in the same project', async () => {
  const a = JSON.parse((await tool('sam', 'add_item', { kind: 'task', title: 'Submit cut sheets to Suffolk', due_date: TODAY, project: 'yale' })).content).saved;
  await tool('sam', 'update_item', { id: a.id, status: 'done', notes: 'Sent 2:10 PM, Suffolk will return in a week.' });
  const r = await tool('sam', 'add_item', { kind: 'task', title: 'Distribute returned submittal', due_date: TODAY, follows: a.id });
  assert.equal(r.isError, false, r.content);
  assert.match(r.label, /^Added next step: Distribute returned submittal/);
  const saved = JSON.parse(r.content).saved;
  assert.equal(saved.follows, a.id);
  assert.equal(saved.project, 'Yale OML (Main)');
  const all = JSON.parse((await tool('sam', 'list_items', { status: 'all' })).content).items;
  assert.equal(all.find((i) => i.id === a.id).notes, 'Sent 2:10 PM, Suffolk will return in a week.');
  assert.equal(all.find((i) => i.id === saved.id).follows, a.id);
});

test('the Assistant cannot follow a task that does not exist, and nothing is saved', async () => {
  const before = (await workLib.loadWork(store, 'sam')).length;
  const r = await tool('sam', 'add_item', { kind: 'task', title: 'Orphan step', follows: 'does-not-exist' });
  assert.equal(r.isError, true);
  assert.match(r.content, /No item with id/);
  assert.equal((await workLib.loadWork(store, 'sam')).length, before);
});

test('the Assistant is told about repeats and next steps, and its tool describes them', async () => {
  const add = assistant.TOOLS.find((t) => t.name === 'add_item');
  assert.ok(add.input_schema.properties.repeat && add.input_schema.properties.follows);
  assert.deepEqual(add.input_schema.properties.repeat.properties.frequency.enum, ['monthly', 'weekly']);
  assert.deepEqual(add.input_schema.required, ['kind', 'title'], 'both new fields are optional');
  const config = await assistant.loadAssistantConfig(store);
  const prompt = await assistant.buildSystemPrompt({ store, session: { username: 'sam', profile: 'Project Manager', role: 'user' }, config, today: TODAY });
  assert.match(prompt, /every month/);
  assert.match(prompt, /follows/);
});
