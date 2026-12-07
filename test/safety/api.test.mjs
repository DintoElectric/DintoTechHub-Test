// Safety module tests: access rules and the whole API against a throwaway Postgres and a throwaway
// Blobs store. Run from the repo root:
//     npm install --no-save @netlify/database-dev
//     node --test --test-force-exit test/safety/*.test.mjs
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { NetlifyDB } from '@netlify/database-dev';
import { BlobsServer } from '@netlify/blobs/server';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const lib = (f) => import(pathToFileURL(path.join(root, 'netlify/functions', f)).href);

process.env.SESSION_SECRET = 'test-secret-test-secret';
process.env.ADMIN_USERNAME = 'root';
delete process.env.SAFETY_ADMINS;

const blobs = new BlobsServer({ directory: fs.mkdtempSync(path.join(os.tmpdir(), 'safety-blobs-')), token: 't', logger: () => {} });
const { port } = await blobs.start();
process.env.NETLIFY_BLOBS_CONTEXT = Buffer.from(JSON.stringify({ edgeURL: `http://localhost:${port}`, uncachedEdgeURL: `http://localhost:${port}`, token: 't', siteID: 's' })).toString('base64');

const db = new NetlifyDB({ logger: () => {} });
process.env.NETLIFY_DB_URL = await db.start();
await db.applyMigrations(path.join(root, 'netlify/database/migrations'));
after(async () => { await db.stop(); await blobs.stop?.(); });

const { createSessionCookie, hashPassword } = await lib('lib/auth.js');
const { hubStore } = await lib('lib/store.js');
const { saveUsers } = await lib('lib/users.js');
const { saveModules } = await lib('lib/modules-store.js');
const { normalizeModule } = await import(pathToFileURL(path.join(root, 'shared/catalog.js')).href);
const api = (await lib('safety-api.js')).default;
const exporter = (await lib('safety-export.js')).default;
const modulesFn = (await lib('modules.js')).default;

const store = hubStore();
const pw = hashPassword('passw0rd!x');
await saveUsers(store, [
  { username: 'sam', passwordHash: pw, role: 'user', profile: 'Office' },
  { username: 'kim', passwordHash: pw, role: 'user', profile: 'Foreman' },
  { username: 'view1', passwordHash: pw, role: 'viewer', profile: 'Viewer' },
  { username: 'adm2', passwordHash: pw, role: 'admin', profile: 'Office' },
]);
const listSafety = (allowedUsers, extra = {}) => saveModules(store, [normalizeModule({
  id: 'safety', name: 'Safety', category: 'Field', visibility: 'restricted', embed: 'native', allowedUsers, ...extra,
})]);
await listSafety(['sam']);

const cookieFor = (username, role, profile = '') => createSessionCookie({ username, role, profile }).split(';')[0];
const WHO = {
  root: cookieFor('root', 'admin', 'Administrator'),
  adm2: cookieFor('adm2', 'admin', 'Office'),
  sam: cookieFor('sam', 'user', 'Office'),
  kim: cookieFor('kim', 'user', 'Foreman'),
  view1: cookieFor('view1', 'viewer', 'Viewer'),
};

const send = (who, method, p, body, extra = {}) => {
  const headers = { ...(who ? { cookie: WHO[who] } : {}), ...(method !== 'GET' ? { origin: 'http://t.local' } : {}), ...extra };
  let payload;
  if (body instanceof FormData) payload = body;
  else if (body !== undefined) { headers['content-type'] = 'application/json'; payload = JSON.stringify(body); }
  return api(new Request(`http://t.local/api/m/safety/api${p}`, { method, headers, body: payload }));
};
const call = async (method, p, body, who = 'root') => {
  const res = await send(who, method, p, body);
  const data = res.headers.get('content-type')?.includes('json') ? await res.json() : null;
  return { status: res.status, data };
};
const get = (who, p) => exporter(new Request(`http://t.local/api/m/safety/export${p}`, { headers: who ? { cookie: WHO[who] } : {} }));

// ---------------------------------------------------------------- access

test('nothing is reachable without a Hub sign-in', async () => {
  for (const p of ['/me', '/records', '/bootstrap', '/employees', '/files/abc', '/notes']) {
    const res = await send(null, 'GET', p);
    assert.equal(res.status, 401, p);
    assert.ok(!(await res.text()).includes('first_name'), 'no data leaked');
  }
  for (const p of ['/records.xlsx', '/record/1.pdf', '/record/1.docx']) assert.equal((await get(null, p)).status, 401, p);
});

test('only admins and the accounts named on the Safety tool get in', async () => {
  assert.equal((await call('GET', '/me', undefined, 'root')).status, 200);
  assert.equal((await call('GET', '/me', undefined, 'adm2')).status, 200);   // Hub admin account
  assert.equal((await call('GET', '/me', undefined, 'sam')).status, 200);    // named on the tool
  assert.equal((await call('GET', '/me', undefined, 'kim')).status, 403);    // a user, not named
  assert.equal((await call('GET', '/me', undefined, 'view1')).status, 403);  // viewers never
  for (const p of ['/records', '/bootstrap']) {
    assert.equal((await call('GET', p, undefined, 'kim')).status, 403, p);
    assert.equal((await call('GET', p, undefined, 'view1')).status, 403, p);
  }
  assert.equal((await get('kim', '/records.xlsx')).status, 403);
  assert.equal((await get('view1', '/records.xlsx')).status, 403);
});

test('who am I', async () => {
  const me = (await call('GET', '/me', undefined, 'sam')).data;
  assert.equal(me.username, 'sam');
  assert.equal(me.isAdmin, true);          // SAFETY_ADMINS is blank: everyone with access is an admin
});

test('removing a name from the Safety tool takes effect on the next request', async () => {
  await listSafety([]);
  assert.equal((await call('GET', '/me', undefined, 'sam')).status, 403);
  assert.equal((await get('sam', '/records.xlsx')).status, 403);
  assert.equal((await call('GET', '/me', undefined, 'root')).status, 200);
  await listSafety(['sam']);
  assert.equal((await call('GET', '/me', undefined, 'sam')).status, 200);
});

test('a viewer named on the list is still refused', async () => {
  await listSafety(['sam', 'view1']);
  assert.equal((await call('GET', '/me', undefined, 'view1')).status, 403);
  await listSafety(['sam']);
});

test('if Safety is not listed in the Hub yet, only admins can open it', async () => {
  await saveModules(store, []);
  assert.equal((await call('GET', '/me', undefined, 'root')).status, 200);
  assert.equal((await call('GET', '/me', undefined, 'sam')).status, 403);
  await listSafety(['sam']);
});

test('a signed-in tool (not restricted) is open to every non-viewer account', async () => {
  await listSafety([], { visibility: 'signed-in' });
  assert.equal((await call('GET', '/me', undefined, 'kim')).status, 200);
  assert.equal((await call('GET', '/me', undefined, 'view1')).status, 403);   // Safety holds personal records, so viewers stay out
  await listSafety(['sam']);
});

test('requests that change data must come from this site', async () => {
  const mk = (headers) => send('root', 'POST', '/projects', { name: 'X' }, headers);
  const bad = await api(new Request('http://t.local/api/m/safety/api/projects', { method: 'POST', headers: { cookie: WHO.root, origin: 'https://evil.example', 'content-type': 'application/json' }, body: '{"name":"X"}' }));
  assert.equal(bad.status, 403);
  const none = await api(new Request('http://t.local/api/m/safety/api/projects', { method: 'POST', headers: { cookie: WHO.root, 'content-type': 'application/json' }, body: '{"name":"X"}' }));
  assert.equal(none.status, 403);
  assert.equal((await mk({ 'sec-fetch-site': 'same-origin' })).status, 201);
  const projects = (await call('GET', '/bootstrap')).data.projects;
  await call('DELETE', `/projects/${projects.find((p) => p.name === 'X').id}`);
});

test('the Hub tool list hides the access list from non-admins and unlocks Safety for named accounts', async () => {
  const list = async (who) => (await (await modulesFn(new Request('http://t.local/api/modules', { headers: { cookie: WHO[who] } }))).json()).modules;
  const asAdmin = (await list('root')).find((m) => m.id === 'safety');
  assert.deepEqual(asAdmin.allowedUsers, ['sam']);
  const asSam = (await list('sam')).find((m) => m.id === 'safety');
  assert.equal(asSam.locked, false);
  assert.equal(asSam.allowedUsers, undefined);
  const asKim = (await list('kim')).find((m) => m.id === 'safety');
  assert.equal(asKim.locked, true);
  assert.equal(asKim.allowedUsers, undefined);
  assert.equal((await list('view1')).find((m) => m.id === 'safety'), undefined);
});

test('SAFETY_ADMINS can narrow who deletes records and edits lists', async () => {
  process.env.SAFETY_ADMINS = 'someone-else';
  try {
    assert.equal((await call('GET', '/me', undefined, 'sam')).data.isAdmin, false);
    assert.equal((await call('GET', '/me', undefined, 'root')).data.isAdmin, true);   // Hub admins always are
    const made = await call('POST', '/projects', { name: 'Narrow test' }, 'sam');
    assert.equal(made.status, 201);                                                    // everyone with access can create
    assert.equal((await call('DELETE', `/projects/${made.data.id}`, undefined, 'sam')).status, 403);
    assert.equal((await call('POST', '/projects/sync', {}, 'sam')).status, 403);
    assert.equal((await call('DELETE', `/projects/${made.data.id}`, undefined, 'root')).status, 200);
  } finally { delete process.env.SAFETY_ADMINS; }
});

test('Hub projects are copied once, linked by job number, and updated on a re-run', async () => {
  const mine = (await call('POST', '/projects', { number: '38005', name: 'Typed by hand' })).data;
  await store.setJSON('projects', [
    { id: 'ynhh-aaaa', name: 'YNHH ED Phase 2', job: '38005', gc: 'Gilbane', phase: 'Construction', status: 'active' },
    { id: 'oml-bbbb', name: 'Yale OML', job: '224166', gc: '', phase: 'Construction', status: 'active' },
    { id: 'old-cccc', name: 'Old job', job: '1', gc: '', phase: 'Complete', status: 'archived' },
  ]);
  const first = (await call('POST', '/projects/sync', {})).data;
  assert.deepEqual([first.added, first.updated], [2, 1]);                 // the hand-made 38005 was linked, not duplicated
  let rows = (await call('GET', '/bootstrap')).data.projects;
  const linked = rows.find((p) => p.id === mine.id);
  assert.equal(linked.hub_ref, 'ynhh-aaaa');
  assert.equal(linked.name, 'YNHH ED Phase 2');
  assert.equal(rows.find((p) => p.hub_ref === 'old-cccc').active, false);
  assert.equal(rows.filter((p) => p.number === '38005').length, 1);
  await store.setJSON('projects', [{ id: 'oml-bbbb', name: 'Yale OML (renamed)', job: '224166', status: 'active' }]);
  const second = (await call('POST', '/projects/sync', {})).data;
  assert.deepEqual([second.added, second.updated], [0, 1]);
  rows = (await call('GET', '/bootstrap')).data.projects;
  assert.equal(rows.find((p) => p.hub_ref === 'oml-bbbb').name, 'Yale OML (renamed)');
  assert.equal(rows.find((p) => p.hub_ref === 'ynhh-aaaa').name, 'YNHH ED Phase 2');   // not in the Hub list any more: left alone
});

// ---------------------------------------------------------------- the API itself

const JPEG = Buffer.from('/9j/4AAQSkZJRgABAQEASABIAAD/2wBDAAMCAgMCAgMDAwMEAwMEBQgFBQQEBQoHBwYIDAoMDAsKCwsNDhIQDQ4RDgsLEBYQERMUFRUVDA8XGBYUGBIUFRT/2wBDAQMEBAUEBQkFBQkUDQsNFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBT/wAARCAABAAEDASIAAhEBAxEB/8QAFQABAQAAAAAAAAAAAAAAAAAAAAj/xAAUEAEAAAAAAAAAAAAAAAAAAAAA/8QAFAEBAAAAAAAAAAAAAAAAAAAAAP/EABQRAQAAAAAAAAAAAAAAAAAAAAD/2gAMAwEAAhEDEQA/AL+AB//Z', 'base64');

const project = (await call('POST', '/projects', { number: 'T-1', name: 'Test Project' })).data;
const employee = (await call('POST', '/employees', { first_name: 'Pat', last_name: 'Tester', job_title: 'Electrician', birth_date: '1990-01-02' })).data;

test('records are validated', async () => {
  const r = await call('POST', '/records', { kind: 'near_miss' });
  assert.equal(r.status, 400);
  assert.match(r.data.error, /project, date, description/);
  assert.equal((await call('POST', '/records', { kind: 'nope' })).status, 400);
  const sj = await call('POST', '/records', { kind: 'serious_injury', project_id: project.id, occurred_on: '2026-01-05', description: 'x' });
  assert.equal(sj.status, 400);
  assert.match(sj.data.error, /injured employee/);
});

test('drafts can be saved with almost nothing, then finalized', async () => {
  const d = (await call('POST', '/records', { kind: 'observed_hazard', status: 'draft', description: 'photo only' }, 'sam')).data;
  assert.equal(d.status, 'draft');
  assert.match(d.case_no, /^OBS-\d\d-\d{4}$/);
  const bad = await call('PUT', `/records/${d.id}`, { ...d, status: 'open' });
  assert.equal(bad.status, 400);
  const ok = await call('PUT', `/records/${d.id}`, { ...d, status: 'open', project_id: project.id, occurred_on: '2026-02-01' }, 'root');
  assert.equal(ok.status, 200);
  assert.equal(ok.data.status, 'open');
  // who did what is recorded by Hub account name
  assert.equal(ok.data.created_by, 'sam');
  assert.equal(ok.data.updated_by, 'root');
});

test('unknown fields are dropped and limits enforced', async () => {
  const r = (await call('POST', '/records', {
    kind: 'serious_injury', project_id: project.id, occurred_on: '2026-03-01', description: 'd', employee_id: employee.id,
    location_text: 'L'.repeat(80), tags: ['PPE', '', 'Fall from Height'],
    data: { summary300: 'S'.repeat(400), daysAway: '4', died: false, evil: '<script>', involved: ['A', 'B'] },
  })).data;
  assert.equal(r.location_text.length, 30);
  assert.equal(r.data.summary300.length, 150);
  assert.equal(r.data.daysAway, 4);
  assert.equal(r.data.evil, undefined);
  assert.deepEqual(r.tags, ['PPE', 'Fall from Height']);
  assert.deepEqual(r.data.involved, ['A', 'B']);
});

test('photos upload, list, serve, and are removed with the record', async () => {
  const rec = (await call('POST', '/records', { kind: 'observed_hazard', project_id: project.id, occurred_on: '2026-04-01', description: 'photo test' })).data;
  const fd = new FormData();
  fd.append('file', new Blob([JPEG], { type: 'image/jpeg' }), 'a.jpg');
  fd.append('thumb', new Blob([JPEG], { type: 'image/jpeg' }), 't.jpg');
  fd.append('caption', 'cap');
  const up = await send('root', 'POST', `/records/${rec.id}/files`, fd);
  assert.equal(up.status, 201);
  const f = await up.json();
  const got = await send('root', 'GET', `/files/${f.id}?size=thumb`);
  assert.equal(got.headers.get('content-type'), 'image/jpeg');
  assert.deepEqual(Buffer.from(await got.arrayBuffer()), JPEG);
  assert.equal((await send('kim', 'GET', `/files/${f.id}`)).status, 403);     // a photo link does not work for an account without access
  const bad = new FormData();
  bad.append('file', new Blob(['MZ'], { type: 'application/x-msdownload' }), 'x.exe');
  assert.equal((await send('root', 'POST', `/records/${rec.id}/files`, bad)).status, 415);
  assert.equal((await call('GET', `/records/${rec.id}`)).data.files.length, 1);
  assert.equal((await call('DELETE', `/records/${rec.id}`)).status, 200);
  assert.equal((await send('root', 'GET', `/files/${f.id}`)).status, 404);
});

test('filters, history and dashboard', async () => {
  const all = (await call('GET', '/records')).data.records;
  assert.ok(all.length >= 2);
  const byTag = (await call('GET', '/records?tag=PPE')).data.records;
  assert.ok(byTag.every((r) => r.tags.includes('PPE')));
  const byDate = (await call('GET', '/records?from=2026-03-01&to=2026-03-31')).data.records;
  assert.ok(byDate.every((r) => r.occurred_on.startsWith('2026-03')));
  const hist = (await call('GET', `/records/${all[0].id}/history`)).data.history;
  assert.ok(hist.length >= 1);
  assert.ok(hist.every((h) => h.username), 'history shows the account name');
  const dash = (await call('GET', '/dashboard')).data;
  assert.ok(dash.totals.total >= 2);
});

test('search treats % and _ literally', async () => {
  assert.equal((await call('GET', '/records?q=%25')).data.records.length, 0);
});

test('projects and employees in use cannot be deleted', async () => {
  assert.equal((await call('DELETE', `/projects/${project.id}`)).status, 409);
  assert.equal((await call('DELETE', `/employees/${employee.id}`)).status, 409);
});

test('exports produce valid Word, PDF and Excel files', async () => {
  const sj = (await call('GET', '/records?kind=serious_injury')).data.records[0];
  const docx = await get('sam', `/record/${sj.id}.docx`);
  assert.equal(docx.status, 200);
  assert.equal(Buffer.from(await docx.arrayBuffer()).subarray(0, 2).toString(), 'PK');
  const pdf = await get('sam', `/record/${sj.id}.pdf`);
  const pdfBuf = Buffer.from(await pdf.arrayBuffer());
  assert.equal(pdfBuf.subarray(0, 5).toString(), '%PDF-');
  assert.ok(pdfBuf.includes('/Encrypt'), 'PDF is permission-locked');
  const xlsx = await get('sam', '/records.xlsx?tag=PPE');
  assert.equal(Buffer.from(await xlsx.arrayBuffer()).subarray(0, 2).toString(), 'PK');
  assert.equal((await get('root', '/record/999999.pdf')).status, 404);
});

test('who exported what is written to the audit log', async () => {
  const { q } = await lib('lib/safety/db.js');
  const rows = await q("SELECT username, action FROM safety_audit_log WHERE action LIKE 'export%' ORDER BY id");
  assert.ok(rows.length >= 3);
  assert.ok(rows.every((r) => r.username === 'sam'));
});
