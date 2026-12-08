// Tests for the Today box on Home: the date rules, and moving an item to tomorrow through the work API.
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
const { addDays, tomorrowOf, localToday, splitToday, splitDone, RECENT_DAYS } = await mod('src/widgets/todayLogic.js');

// Everything the tests need is set up before the first test, so nothing is still loading when they start.

process.env.SESSION_SECRET = 'test-secret-test-secret';
process.env.ADMIN_USERNAME = 'root';
const blobs = new BlobsServer({ directory: fs.mkdtempSync(path.join(os.tmpdir(), 'today-blobs-')), token: 't', logger: () => {} });
const { port } = await blobs.start();
process.env.NETLIFY_BLOBS_CONTEXT = Buffer.from(JSON.stringify({ edgeURL: `http://localhost:${port}`, uncachedEdgeURL: `http://localhost:${port}`, token: 't', siteID: 's' })).toString('base64');
after(async () => { await blobs.stop?.(); });

const { createSessionCookie, hashPassword } = await mod('netlify/functions/lib/auth.js');
const { hubStore } = await mod('netlify/functions/lib/store.js');
const { saveUsers } = await mod('netlify/functions/lib/users.js');
const work = (await mod('netlify/functions/work.js')).default;
const events = (await mod('netlify/functions/events.js')).default;
const store = hubStore();
await saveUsers(store, [
  { username: 'sam', passwordHash: hashPassword('passw0rd!x'), role: 'user', profile: 'Office' },
  { username: 'pat', passwordHash: hashPassword('passw0rd!x'), role: 'user', profile: 'Office' },
  { username: 'val', passwordHash: hashPassword('passw0rd!x'), role: 'viewer', profile: 'Viewer' },
]);
const cookie = (u, role) => createSessionCookie({ username: u, role, profile: '' }).split(';')[0];
const SAM = cookie('sam', 'user'); const PAT = cookie('pat', 'user'); const VAL = cookie('val', 'viewer');

test('tomorrow is one calendar day on, across month, year and leap-day edges', () => {
  assert.equal(tomorrowOf('2026-12-08'), '2026-12-09');
  assert.equal(tomorrowOf('2026-12-31'), '2027-01-01');
  assert.equal(tomorrowOf('2026-02-28'), '2026-03-01');
  assert.equal(tomorrowOf('2028-02-28'), '2028-02-29');
  assert.equal(tomorrowOf('2028-02-29'), '2028-03-01');
});

test('daylight saving changes do not skip or repeat a day', () => {
  assert.equal(tomorrowOf('2026-03-07'), '2026-03-08'); // clocks go forward on the 8th in the US
  assert.equal(tomorrowOf('2026-03-08'), '2026-03-09');
  assert.equal(tomorrowOf('2026-11-01'), '2026-11-02'); // and back on Nov 1
  assert.equal(addDays('2026-11-01', -1), '2026-10-31');
  let d = '2026-01-01';
  for (let i = 0; i < 365; i += 1) d = tomorrowOf(d);
  assert.equal(d, '2027-01-01');
});

test('today is the local calendar date', () => {
  assert.equal(localToday(new Date(2026, 11, 8, 0, 5)), '2026-12-08');
  assert.equal(localToday(new Date(2026, 11, 8, 23, 55)), '2026-12-08');
});

const item = (over) => ({ id: Math.random().toString(36).slice(2, 8), kind: 'task', title: 't', status: 'open', due: '', time: '', createdAt: '2026-12-01T00:00:00Z', ...over });

test('the box shows open items due today or late, and keeps undated ones apart', () => {
  const T = '2026-12-08';
  const items = [
    item({ id: 'a', due: T, title: 'today, no time' }),
    item({ id: 'b', due: T, time: '09:30', title: 'today 9:30' }),
    item({ id: 'c', due: '2026-12-05', title: 'late' }),
    item({ id: 'd', due: '2026-12-07', title: 'late, newer' }),
    item({ id: 'e', due: '2026-12-09', title: 'tomorrow' }),
    item({ id: 'f', due: T, status: 'done', title: 'finished today' }),
    item({ id: 'g', due: '', title: 'no date' }),
    item({ id: 'h', kind: 'followup', due: '', title: 'no date follow-up' }),
    item({ id: 'i', kind: 'appointment', due: T, time: '08:00', title: 'site walk' }),
  ];
  const s = splitToday(items, T);
  assert.deepEqual(s.overdue.map((x) => x.id), ['c', 'd'], 'late items, oldest first');
  assert.deepEqual(s.today.map((x) => x.id), ['i', 'b', 'a'], 'timed items first, in time order');
  assert.deepEqual(s.undated.map((x) => x.id), ['g', 'h']);
  assert.ok(![...s.overdue, ...s.today, ...s.undated].some((x) => ['e', 'f'].includes(x.id)), 'tomorrow and finished items stay out');
});

test('moving to tomorrow takes an item out of the box; moving a late item uses tomorrow, not its old date + 1', () => {
  const T = '2026-12-08';
  let items = [item({ id: 'x', due: T }), item({ id: 'y', due: '2026-11-20' })];
  items = items.map((i) => ({ ...i, due: tomorrowOf(T) }));
  const s = splitToday(items, T);
  assert.equal(s.overdue.length + s.today.length, 0);
  // and it comes back the next day
  const next = splitToday(items, tomorrowOf(T));
  assert.deepEqual(next.today.map((i) => i.id).sort(), ['x', 'y']);
});

test('empty and odd input does not break the rules', () => {
  assert.deepEqual(splitToday(null, '2026-12-08'), { overdue: [], today: [], undated: [] });
  assert.deepEqual(splitToday([null, undefined, {}], '2026-12-08').today, []);
});

const call = async (who, method, body) => {
  const res = await work(new Request('http://t.local/api/work', { method, headers: { cookie: who, 'content-type': 'application/json', origin: 'http://t.local' }, body: body ? JSON.stringify(body) : undefined }));
  return { status: res.status, data: await res.json() };
};

test('the button\'s call moves a task to tomorrow and keeps everything else', async () => {
  const made = await call(SAM, 'POST', { kind: 'task', title: 'Send look-ahead to the GC', due: '2026-12-08', notes: 'n' });
  assert.equal(made.status, 200);
  const id = made.data.item.id;
  const moved = await call(SAM, 'PUT', { id, due: '2026-12-09' });
  assert.equal(moved.status, 200);
  const got = moved.data.items.find((i) => i.id === id);
  assert.equal(got.due, '2026-12-09');
  assert.equal(got.title, 'Send look-ahead to the GC');
  assert.equal(got.notes, 'n');
  assert.equal(got.status, 'open');
});

test('Undo puts the old date back, and "Do today" can date an undated task and undo it', async () => {
  const { data } = await call(SAM, 'POST', { kind: 'task', title: 'Order boxes', due: '' });
  const id = data.item.id;
  assert.equal((await call(SAM, 'PUT', { id, due: '2026-12-08' })).data.items.find((i) => i.id === id).due, '2026-12-08');
  assert.equal((await call(SAM, 'PUT', { id, due: '' })).data.items.find((i) => i.id === id).due, '');
});

test('marking done and undoing it works from the same call', async () => {
  const { data } = await call(SAM, 'POST', { kind: 'followup', title: 'Chase RFI', due: '2026-12-08' });
  const id = data.item.id;
  const done = (await call(SAM, 'PUT', { id, status: 'done' })).data.items.find((i) => i.id === id);
  assert.equal(done.status, 'done'); assert.ok(done.completedAt);
  const open = (await call(SAM, 'PUT', { id, status: 'open' })).data.items.find((i) => i.id === id);
  assert.equal(open.status, 'open'); assert.equal(open.completedAt, undefined);
});

test('moving an appointment to tomorrow moves it on the calendar too, keeping its time', async () => {
  const made = await call(SAM, 'POST', { kind: 'appointment', title: 'Site walk', due: '2026-12-08', time: '08:00' });
  const id = made.data.item.id;
  await call(SAM, 'PUT', { id, due: '2026-12-09' });
  const list = await (await events(new Request('http://t.local/api/events', { headers: { cookie: SAM } }))).json();
  const ev = list.events.filter((e) => e.itemId === id);
  assert.equal(ev.length, 1, 'one calendar entry, not two');
  assert.equal(ev[0].date, '2026-12-09');
  assert.equal(ev[0].time, '08:00');
});

test('a bad date is refused and the task is left as it was', async () => {
  const { data } = await call(SAM, 'POST', { kind: 'task', title: 'Keep me', due: '2026-12-08' });
  const id = data.item.id;
  const bad = await call(SAM, 'PUT', { id, due: '2026-13-40' });
  assert.equal(bad.status, 400);
  const list = await call(SAM, 'GET');
  assert.equal(list.data.items.find((i) => i.id === id).due, '2026-12-08');
});

test('your list is yours: nobody else can move your task, and viewers have no list', async () => {
  const { data } = await call(SAM, 'POST', { kind: 'task', title: 'Private', due: '2026-12-08' });
  const id = data.item.id;
  const other = await call(PAT, 'PUT', { id, due: '2026-12-20' });
  assert.equal(other.status, 404);
  assert.equal((await call(SAM, 'GET')).data.items.find((i) => i.id === id).due, '2026-12-08');
  assert.equal((await call(VAL, 'GET')).status, 403);
});

// ---- Adding tasks and notes from the Today box ----

test('a task added from the box lands on today with no notes, and notes can be saved on it later', async () => {
  const made = await call(SAM, 'POST', { kind: 'task', title: 'Call the inspector', due: '2026-12-08' });
  assert.equal(made.status, 200);
  assert.equal(made.data.item.due, '2026-12-08');
  assert.equal(made.data.item.status, 'open');
  assert.equal(made.data.item.notes, '');
  const id = made.data.item.id;
  const saved = await call(SAM, 'PUT', { id, notes: 'Dave Ruiz 203-555-0147, said he can come Thursday.\nLeft voicemail 9:15.' });
  assert.equal(saved.status, 200);
  const back = (await call(SAM, 'GET')).data.items.find((i) => i.id === id);
  assert.equal(back.notes, 'Dave Ruiz 203-555-0147, said he can come Thursday.\nLeft voicemail 9:15.', 'line breaks survive');
  assert.equal(back.title, 'Call the inspector');
  assert.equal(back.due, '2026-12-08');
});

test('a task cannot be added without a title', async () => {
  assert.equal((await call(SAM, 'POST', { kind: 'task', title: '   ', due: '2026-12-08' })).status, 400);
  assert.equal((await call(SAM, 'POST', { kind: 'task', due: '2026-12-08' })).status, 400);
});

test('notes survive moving to tomorrow, marking done and undoing, and can be cleared', async () => {
  const { data } = await call(SAM, 'POST', { kind: 'task', title: 'Chase the RFI', due: '2026-12-08', notes: 'Waiting on structural' });
  const id = data.item.id;
  const get = async () => (await call(SAM, 'GET')).data.items.find((i) => i.id === id);
  await call(SAM, 'PUT', { id, due: '2026-12-09' });
  assert.equal((await get()).notes, 'Waiting on structural');
  await call(SAM, 'PUT', { id, status: 'done' });
  assert.equal((await get()).notes, 'Waiting on structural');
  await call(SAM, 'PUT', { id, status: 'open' });
  assert.equal((await get()).notes, 'Waiting on structural');
  await call(SAM, 'PUT', { id, notes: '' });
  assert.equal((await get()).notes, '');
  assert.equal((await get()).due, '2026-12-09');
});

test('saving a note changes only the note', async () => {
  const { data } = await call(SAM, 'POST', { kind: 'task', title: 'Order panels', due: '2026-12-08', time: '10:30' });
  const id = data.item.id;
  const before = (await call(SAM, 'GET')).data.items.find((i) => i.id === id);
  await call(SAM, 'PUT', { id, notes: '  PO 4471 sent  ' });
  const after = (await call(SAM, 'GET')).data.items.find((i) => i.id === id);
  assert.equal(after.notes, 'PO 4471 sent', 'trimmed');
  for (const k of ['title', 'due', 'time', 'kind', 'project', 'status', 'createdAt']) assert.equal(after[k], before[k], k);
});

test('a note is limited to 2,000 characters, which is what the box allows typing', async () => {
  const { data } = await call(SAM, 'POST', { kind: 'task', title: 'Long note', due: '2026-12-08' });
  await call(SAM, 'PUT', { id: data.item.id, notes: 'x'.repeat(2600) });
  assert.equal((await call(SAM, 'GET')).data.items.find((i) => i.id === data.item.id).notes.length, 2000);
});

test('notes on an appointment go to its calendar entry without moving it', async () => {
  const made = await call(SAM, 'POST', { kind: 'appointment', title: 'Owner meeting', due: '2026-12-08', time: '13:00' });
  const id = made.data.item.id;
  await call(SAM, 'PUT', { id, notes: 'Bring the revised schedule' });
  const list = await (await events(new Request('http://t.local/api/events', { headers: { cookie: SAM } }))).json();
  const ev = list.events.filter((e) => e.itemId === id);
  assert.equal(ev.length, 1);
  assert.equal(ev[0].notes, 'Bring the revised schedule');
  assert.equal(ev[0].date, '2026-12-08');
  assert.equal(ev[0].time, '13:00');
});

test('notes are private to the account', async () => {
  const { data } = await call(SAM, 'POST', { kind: 'task', title: 'Sam only', due: '2026-12-08', notes: 'secret contact' });
  const id = data.item.id;
  assert.equal((await call(PAT, 'PUT', { id, notes: 'overwritten' })).status, 404);
  assert.equal((await call(SAM, 'GET')).data.items.find((i) => i.id === id).notes, 'secret contact');
  assert.ok(!JSON.stringify((await call(PAT, 'GET')).data).includes('secret contact'));
  assert.equal((await call(VAL, 'PUT', { id, notes: 'x' })).status, 403);
});

test('one at a time, in order: a note followed by a move keeps both changes', async () => {
  const { data } = await call(SAM, 'POST', { kind: 'task', title: 'Sequence', due: '2026-12-08' });
  const id = data.item.id;
  await call(SAM, 'PUT', { id, notes: 'first' });
  await call(SAM, 'PUT', { id, due: '2026-12-09' });
  await call(SAM, 'PUT', { id, notes: 'second' });
  const back = (await call(SAM, 'GET')).data.items.find((i) => i.id === id);
  assert.equal(back.notes, 'second');
  assert.equal(back.due, '2026-12-09');
});

// ---- Finished tasks stay reachable ----

const at = (y, m, d, h = 12, min = 0) => new Date(y, m - 1, d, h, min).toISOString(); // a local moment, as the Hub stores it

test('recently finished tasks are listed newest first, and only the last week counts', () => {
  const T = '2026-12-08';
  const done = (id, completedAt, extra = {}) => ({ id, title: id, status: 'done', completedAt, ...extra });
  const items = [
    done('this-morning', at(2026, 12, 8, 9, 15)),
    done('last-night', at(2026, 12, 7, 23, 50)),
    done('six-days-ago', at(2026, 12, 2, 8, 0)),   // still inside the week (today is day one)
    done('seven-days-ago', at(2026, 12, 1, 17, 0)), // just outside it
    done('long-ago', at(2026, 10, 1)),
    done('no-timestamp', undefined),
    { id: 'still-open', title: 'still-open', status: 'open', completedAt: at(2026, 12, 8, 10) },
  ];
  assert.equal(RECENT_DAYS, 7);
  assert.deepEqual(splitDone(items, T).map((i) => i.id), ['this-morning', 'last-night', 'six-days-ago']);
});

test('the day a task was finished is the local day, even close to midnight', () => {
  const justAfterMidnight = { id: 'a', status: 'done', completedAt: at(2026, 12, 9, 0, 5) };
  const justBeforeMidnight = { id: 'b', status: 'done', completedAt: at(2026, 12, 1, 23, 55) };
  // Dec 1 at 11:55 PM is the 8th day back from Dec 8, so it is out; Dec 2 at 12:05 AM is the 7th, so it is in.
  assert.deepEqual(splitDone([justBeforeMidnight], '2026-12-08'), []);
  assert.deepEqual(splitDone([{ id: 'c', status: 'done', completedAt: at(2026, 12, 2, 0, 5) }], '2026-12-08').map((i) => i.id), ['c']);
  assert.equal(splitDone([justAfterMidnight], '2026-12-09').length, 1);
});

test('odd input to the finished list does not break it', () => {
  assert.deepEqual(splitDone(null, '2026-12-08'), []);
  assert.deepEqual(splitDone([null, undefined, {}, { status: 'done', completedAt: 'not a date' }], '2026-12-08'), []);
});

test('a note can be added to a finished task, and the task stays finished with its finish time', async () => {
  const { data } = await call(SAM, 'POST', { kind: 'task', title: 'Wrap up submittal', due: '2026-12-08' });
  const id = data.item.id;
  const finished = (await call(SAM, 'PUT', { id, status: 'done' })).data.item;
  assert.equal(finished.status, 'done');
  assert.ok(finished.completedAt);
  const noted = await call(SAM, 'PUT', { id, notes: 'Sent to Gilbane 11:40, they confirmed receipt.' });
  assert.equal(noted.status, 200);
  const back = (await call(SAM, 'GET')).data.items.find((i) => i.id === id);
  assert.equal(back.status, 'done');
  assert.equal(back.completedAt, finished.completedAt, 'the finish time is not reset by a note');
  assert.equal(back.notes, 'Sent to Gilbane 11:40, they confirmed receipt.');
  assert.equal(splitDone((await call(SAM, 'GET')).data.items, localToday()).some((i) => i.id === id), true);
});

test('reopening a finished task keeps its note and takes it off the finished list', async () => {
  const { data } = await call(SAM, 'POST', { kind: 'task', title: 'Reopen me', due: '2026-12-08', notes: 'first pass done' });
  const id = data.item.id;
  await call(SAM, 'PUT', { id, status: 'done' });
  await call(SAM, 'PUT', { id, notes: 'first pass done, second needed' });
  const reopened = (await call(SAM, 'PUT', { id, status: 'open' })).data.item;
  assert.equal(reopened.status, 'open');
  assert.equal(reopened.completedAt, undefined);
  assert.equal(reopened.notes, 'first pass done, second needed');
  assert.equal(splitDone((await call(SAM, 'GET')).data.items, localToday()).some((i) => i.id === id), false);
});
