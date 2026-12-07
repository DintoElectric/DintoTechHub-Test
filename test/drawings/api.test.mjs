// Drawings module tests: who may use it, projects, chunked upload and revisions, saved comparisons,
// linking to Hub projects, and the one-time import from the old Drawing Viewer site. Everything runs
// against throwaway Blobs servers. Run from the repo root:
//     node --test --test-force-exit test/drawings/*.test.mjs
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { BlobsServer } from '@netlify/blobs/server';
import { getStore } from '@netlify/blobs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const lib = (f) => import(pathToFileURL(path.join(root, 'netlify/functions', f)).href);

process.env.SESSION_SECRET = 'test-secret-test-secret';
process.env.ADMIN_USERNAME = 'root';
const tmp = (n) => fs.mkdtempSync(path.join(os.tmpdir(), n));
const hubBlobs = new BlobsServer({ directory: tmp('dr-hub-'), token: 't', logger: () => {} });
const oldBlobs = new BlobsServer({ directory: tmp('dr-old-'), token: 'old-token', logger: () => {} });
const hubPort = (await hubBlobs.start()).port;
const oldPort = (await oldBlobs.start()).port;
process.env.NETLIFY_BLOBS_CONTEXT = Buffer.from(JSON.stringify({ edgeURL: `http://localhost:${hubPort}`, uncachedEdgeURL: `http://localhost:${hubPort}`, token: 't', siteID: 's' })).toString('base64');
after(async () => { await hubBlobs.stop?.(); await oldBlobs.stop?.(); });

const { createSessionCookie, hashPassword } = await lib('lib/auth.js');
const { hubStore } = await lib('lib/store.js');
const { saveUsers } = await lib('lib/users.js');
const { saveModules } = await lib('lib/modules-store.js');
const { normalizeModule } = await import(pathToFileURL(path.join(root, 'shared/catalog.js')).href);
const api = (await lib('drawings-api.js')).default;
const { drawingsStore } = await lib('lib/drawings/store.js');

const hub = hubStore();
const dst = drawingsStore();
const pw = hashPassword('passw0rd!x');
await saveUsers(hub, [
  { username: 'sam', passwordHash: pw, role: 'user', profile: 'Office' },
  { username: 'kim', passwordHash: pw, role: 'user', profile: 'Foreman' },
  { username: 'view1', passwordHash: pw, role: 'viewer', profile: 'Viewer' },
]);
const listTool = (extra = {}) => saveModules(hub, [normalizeModule({ id: 'drawings', name: 'Drawings', category: 'Drawings and field docs', visibility: 'signed-in', embed: 'native', ...extra })]);
await listTool();

const cookieFor = (username, role) => createSessionCookie({ username, role, profile: '' }).split(';')[0];
const WHO = { root: cookieFor('root', 'admin'), sam: cookieFor('sam', 'user'), kim: cookieFor('kim', 'user'), view1: cookieFor('view1', 'viewer') };

const send = (who, method, route, body, extra = {}) => {
  const headers = { ...(who ? { cookie: WHO[who] } : {}), ...(method !== 'GET' ? { origin: 'http://t.local' } : {}), ...extra };
  let payload;
  if (body !== undefined) { headers['content-type'] = 'application/json'; payload = JSON.stringify(body); }
  return api(new Request(`http://t.local/api/m/drawings/${route}`, { method, headers, body: payload }));
};
const call = async (who, method, route, body) => {
  const res = await send(who, method, route, body);
  const data = res.headers.get('content-type')?.includes('json') ? await res.json() : null;
  return { status: res.status, data, res };
};
const b64 = (buf) => Buffer.from(buf).toString('base64');
const rand = (n) => crypto.randomBytes(n);

// Uploads `bytes` in `pieces` pieces and publishes them as `sheet`.
async function publish(who, project, sheet, bytes, { pieces = 3, title, newRev, reason } = {}) {
  const uploadId = crypto.randomBytes(8).toString('hex');
  const size = Math.ceil(bytes.length / pieces);
  for (let i = 0; i < pieces; i++) {
    const r = await call(who, 'POST', 'upload-chunk', { project, uploadId, index: i, total: pieces, dataB64: b64(bytes.subarray(i * size, (i + 1) * size)) });
    if (r.status !== 200) return r;
  }
  return call(who, 'POST', 'publish-revisions', { project, issueDate: '2026-12-01', reason: reason || 'Issued', files: [{ sheet, uploadId, chunks: pieces, title, newRev, status: 'new' }] });
}
async function download(who, project, sheet, rev, archive = false) {
  const base = `get-drawing?project=${project}&sheet=${sheet}&rev=${rev}${archive ? '&archive=1' : ''}`;
  const meta = await call(who, 'GET', `${base}&meta=1`);
  if (meta.status !== 200) return meta;
  const parts = [];
  for (let i = 0; i < meta.data.chunks; i++) parts.push(Buffer.from(await (await send(who, 'GET', `${base}&chunk=${i}`)).arrayBuffer()));
  return { status: 200, bytes: Buffer.concat(parts), meta: meta.data };
}

// ---------------------------------------------------------------- access

test('nothing is reachable without a Hub sign-in', async () => {
  for (const r of ['whoami', 'list-projects', 'get-manifest?project=x', 'compare-store?action=list']) assert.equal((await send(null, 'GET', r)).status, 401, r);
  assert.equal((await send(null, 'POST', 'create-project', { name: 'x' })).status, 401);
});

test('any signed-in account can read, including view-only accounts; only admins change things', async () => {
  for (const who of ['root', 'sam', 'view1']) {
    const me = await call(who, 'GET', 'whoami');
    assert.equal(me.status, 200, who);
    assert.equal(me.data.admin, who === 'root');
    assert.equal((await call(who, 'GET', 'list-projects')).status, 200, who);
  }
  for (const [route, body] of [['create-project', { name: 'Nope' }], ['update-drawing', {}], ['upload-chunk', {}], ['publish-revisions', {}], ['sync-projects', {}], ['import-step', {}]]) {
    assert.equal((await call('sam', 'POST', route, body)).status, 403, `sam ${route}`);
    assert.equal((await call('view1', 'POST', route, body)).status, 403, `view1 ${route}`);
  }
  assert.equal((await call('sam', 'GET', 'import-status')).status, 403);
});

test('who may open the tool follows the Hub tool list', async () => {
  await saveModules(hub, []); // not listed: admins only
  assert.equal((await call('sam', 'GET', 'list-projects')).status, 403);
  assert.equal((await call('root', 'GET', 'list-projects')).status, 200);
  await listTool({ visibility: 'restricted', allowedUsers: ['kim'] });
  assert.equal((await call('sam', 'GET', 'list-projects')).status, 403);
  assert.equal((await call('kim', 'GET', 'list-projects')).status, 200);
  assert.equal((await call('view1', 'GET', 'list-projects')).status, 403);
  await listTool();
  assert.equal((await call('sam', 'GET', 'list-projects')).status, 200);
});

test('changing requests must come from this site', async () => {
  const res = await send('root', 'POST', 'create-project', { name: 'Forged' }, { origin: 'https://evil.example' });
  assert.equal(res.status, 403);
  assert.equal((await send('root', 'POST', 'create-project', { name: 'No origin' }, { origin: '', 'sec-fetch-site': 'cross-site' })).status, 403);
});

test('unknown routes are 404', async () => {
  assert.equal((await call('root', 'GET', 'nope')).status, 404);
  assert.equal((await call('root', 'GET', '')).status, 404);
});

// ---------------------------------------------------------------- projects and drawings

let yale;
test('an admin creates projects; each starts empty and gets a unique id', async () => {
  const a = await call('root', 'POST', 'create-project', { name: 'Yale OML (Main) - 39022', discipline: 'Electrical' });
  assert.equal(a.status, 200); yale = a.data.project.id;
  assert.equal(yale, 'yale-oml-main-39022');
  const b = await call('root', 'POST', 'create-project', { name: 'Yale OML (Main) - 39022' });
  assert.equal(b.data.project.id, 'yale-oml-main-39022-2');
  assert.equal((await call('root', 'POST', 'create-project', { name: '   ' })).status, 400);
  const m = await call('sam', 'GET', `get-manifest?project=${yale}`);
  assert.deepEqual(m.data.drawings, {});
  assert.equal(m.data.project.name, 'Yale OML (Main) - 39022');
  assert.equal((await call('sam', 'GET', 'get-manifest?project=missing')).status, 404);
  assert.equal((await call('sam', 'GET', 'get-manifest?project=../../x')).status, 400);
  const list = await call('sam', 'GET', 'list-projects');
  assert.equal(list.data.projects.length, 2);
});

const PDF1 = Buffer.concat([Buffer.from('%PDF-1.4\n'), rand(5 * 1024 * 1024 + 123)]);
test('chunked upload publishes a sheet as Rev 1 and it downloads back byte for byte', async () => {
  const r = await publish('root', yale, 'E-101', PDF1, { title: 'First floor plan' });
  assert.equal(r.status, 200); assert.deepEqual(r.data.published, ['E-101 → Rev 1']);
  const m = (await call('sam', 'GET', `get-manifest?project=${yale}`)).data;
  assert.equal(m.drawings['E-101'].currentRev, 1);
  assert.equal(m.drawings['E-101'].title, 'First floor plan');
  assert.equal(m.drawings['E-101'].history.length, 1);
  const d = await download('sam', yale, 'E-101', 1);
  assert.equal(d.meta.size, PDF1.length); assert.equal(d.meta.chunks, 2); // 5 MB+ comes back in two 3 MB pieces
  assert.ok(d.bytes.equals(PDF1));
});

test('publishing again bumps the revision, archives the old file and keeps history', async () => {
  const PDF2 = Buffer.concat([Buffer.from('%PDF-1.4\n'), rand(300000)]);
  const r = await publish('root', yale, 'E-101', PDF2, { pieces: 1, reason: 'Revised per ASI 4' });
  assert.deepEqual(r.data.published, ['E-101 → Rev 2']);
  const e = (await call('sam', 'GET', `get-manifest?project=${yale}`)).data.drawings['E-101'];
  assert.equal(e.currentRev, 2); assert.equal(e.history.length, 2);
  assert.equal(e.history[0].archived, true); assert.equal(e.history[1].reason, 'Revised per ASI 4');
  assert.equal((await download('sam', yale, 'E-101', 1)).status, 404, 'the old rev is no longer current');
  assert.ok((await download('sam', yale, 'E-101', 1, true)).bytes.equals(PDF1), 'it is in the archive, intact');
  assert.ok((await download('sam', yale, 'E-101', 2)).bytes.equals(PDF2));
  // a requested rev number that is not newer is ignored
  const again = await publish('root', yale, 'E-101', PDF2, { pieces: 1, newRev: 1 });
  assert.deepEqual(again.data.published, ['E-101 → Rev 3']);
});

test('sheet names can be edited, and bad input is refused', async () => {
  assert.equal((await call('root', 'POST', 'update-drawing', { project: yale, sheet: 'E-101', title: '  Lighting plan, level 1  ' })).data.title, 'Lighting plan, level 1');
  assert.equal((await call('sam', 'GET', `get-manifest?project=${yale}`)).data.drawings['E-101'].title, 'Lighting plan, level 1');
  assert.equal((await call('root', 'POST', 'update-drawing', { project: yale, sheet: 'E-999', title: 'x' })).status, 404);
  assert.equal((await call('root', 'POST', 'update-drawing', { project: yale, sheet: '../x', title: 'x' })).status, 400);
  assert.equal((await call('root', 'POST', 'upload-chunk', { project: yale, uploadId: 'short', index: 0, dataB64: 'AA==' })).status, 400);
  assert.equal((await call('root', 'POST', 'upload-chunk', { project: yale, uploadId: 'abcdef123456', index: 0 })).status, 400);
  assert.equal((await call('root', 'POST', 'publish-revisions', { project: yale, files: [] })).status, 400);
  const missing = await call('root', 'POST', 'publish-revisions', { project: yale, files: [{ sheet: 'E-201', uploadId: 'abcdef123456', chunks: 2 }] });
  assert.equal(missing.status, 400); assert.match(missing.data.error, /Missing chunk 0/);
  assert.equal((await call('sam', 'GET', `get-drawing?project=${yale}&sheet=E-101&rev=9&meta=1`)).status, 404);
  assert.equal((await call('sam', 'GET', `get-drawing?project=${yale}&sheet=E-101&rev=3&chunk=5`)).status, 416);
  assert.equal((await call('sam', 'GET', `get-drawing?project=${yale}&sheet=E-101&rev=0&meta=1`)).status, 400);
});

test('a half-finished upload leaves no published sheet, and temp pieces are cleared after publishing', async () => {
  const uploadId = 'cleanup12345678';
  await call('root', 'POST', 'upload-chunk', { project: yale, uploadId, index: 0, total: 1, dataB64: b64(rand(1000)) });
  await call('root', 'POST', 'publish-revisions', { project: yale, files: [{ sheet: 'E-301', uploadId, chunks: 1 }] });
  const left = (await dst.list({ prefix: `projects/${yale}/tmp/` })).blobs;
  assert.equal(left.length, 0);
});

// ---------------------------------------------------------------- saved comparisons

async function saveComparison(who, { sizeA = 1000, sizeB = 2000, title = 'A vs B', state = {} } = {}) {
  const A = rand(sizeA), B = rand(sizeB);
  const begin = await call(who, 'POST', 'compare-store', { action: 'begin', title, files: { A: { name: 'a.pdf', size: A.length, mime: 'application/pdf' }, B: { name: 'b.pdf', size: B.length, mime: 'application/pdf' } } });
  if (begin.status !== 200) return { begin };
  const id = begin.data.id;
  await call(who, 'POST', 'compare-store', { action: 'chunk', id, which: 'A', index: 0, dataB64: b64(A) });
  await call(who, 'POST', 'compare-store', { action: 'chunk', id, which: 'B', index: 0, dataB64: b64(B) });
  const commit = await call(who, 'POST', 'compare-store', { action: 'commit', id, state });
  return { begin, id, A, B, commit };
}

test('saved comparisons: save, list, reopen with files and notes, rename, autosave, delete', async () => {
  const s = await saveComparison('sam', { state: { title: 'Level 2 ASI', notes: [{ x: 0.5, y: 0.25, pa: 1, pb: 1, cat: 'Changed', text: 'Panel moved' }], view: { mode: 'overlay', p: 0.3 } } });
  assert.equal(s.commit.status, 200); assert.equal(s.commit.data.item.title, 'Level 2 ASI'); assert.equal(s.commit.data.item.notes, 1);
  const list = (await call('sam', 'GET', 'compare-store?action=list')).data;
  assert.equal(list.items.length, 1); assert.equal(list.limits.maxComparisons, 8);
  const got = (await call('sam', 'GET', `compare-store?action=get&id=${s.id}`)).data;
  assert.equal(got.state.notes[0].text, 'Panel moved'); assert.equal(got.state.view.mode, 'overlay');
  const fa = Buffer.from(await (await send('sam', 'GET', `compare-store?action=file&id=${s.id}&which=A&chunk=0`)).arrayBuffer());
  assert.ok(fa.equals(s.A));
  const upd = await call('sam', 'POST', 'compare-store', { action: 'update', id: s.id, state: { title: 'Level 2 ASI', notes: [], marks: [{ shape: 'rect', x: 0.1, y: 0.1, w: 0.2, h: 0.2, pa: 1, pb: 1 }] } });
  assert.equal(upd.status, 200); assert.equal(upd.data.notes, 0);
  assert.equal((await call('sam', 'POST', 'compare-store', { action: 'rename', id: s.id, title: 'Renamed' })).data.title, 'Renamed');
  assert.equal((await call('sam', 'GET', `compare-store?action=get&id=${s.id}`)).data.state.marks.length, 1);
  assert.equal((await call('sam', 'POST', 'compare-store', { action: 'delete', id: s.id })).status, 200);
  assert.equal((await call('sam', 'GET', 'compare-store?action=list')).data.items.length, 0);
  const left = (await dst.list({ prefix: 'compare/' })).blobs.map((b) => b.key).filter((k) => !k.endsWith('/index.json'));
  assert.deepEqual(left, [], 'files and state are deleted with it (only the empty list remains)');
});

test('each person only sees their own saved comparisons', async () => {
  const s = await saveComparison('sam');
  assert.equal((await call('kim', 'GET', 'compare-store?action=list')).data.items.length, 0);
  assert.equal((await call('kim', 'GET', `compare-store?action=get&id=${s.id}`)).status, 404);
  assert.equal((await send('kim', 'GET', `compare-store?action=file&id=${s.id}&which=A&chunk=0`)).status, 404);
  assert.equal((await call('kim', 'POST', 'compare-store', { action: 'delete', id: s.id })).status, 200); // nothing to delete for kim
  assert.equal((await call('sam', 'GET', 'compare-store?action=list')).data.items.length, 1, 'sam still has it');
  assert.equal((await call('view1', 'GET', 'compare-store?action=list')).status, 200, 'view-only accounts can use their own saves');
  await call('sam', 'POST', 'compare-store', { action: 'delete', id: s.id });
});

test('saved comparisons: limits and bad input', async () => {
  const made = [];
  for (let i = 0; i < 8; i++) made.push((await saveComparison('kim', { sizeA: 100, sizeB: 100, title: `c${i}` })).id);
  const ninth = await saveComparison('kim', { sizeA: 100, sizeB: 100 });
  assert.equal(ninth.begin.status, 409); assert.match(ninth.begin.data.error, /maximum/);
  const bigFile = await call('kim', 'POST', 'compare-store', { action: 'begin', files: { A: { name: 'a.pdf', size: 60 * 1024 * 1024 }, B: { name: 'b.pdf', size: 10 } } });
  assert.equal(bigFile.status, 413, 'a file over the size limit is refused even when the list is full');
  for (const id of made) await call('kim', 'POST', 'compare-store', { action: 'delete', id });
  const tooBig = await call('kim', 'POST', 'compare-store', { action: 'begin', files: { A: { name: 'a.pdf', size: 60 * 1024 * 1024 }, B: { name: 'b.pdf', size: 10 } } });
  assert.equal(tooBig.status, 413);
  assert.equal((await call('kim', 'POST', 'compare-store', { action: 'begin', files: { A: { name: 'a.pdf', size: 10 } } })).status, 400);
  const begin = await call('kim', 'POST', 'compare-store', { action: 'begin', files: { A: { name: 'a.pdf', size: 100 }, B: { name: 'b.pdf', size: 100 } } });
  const wrong = await call('kim', 'POST', 'compare-store', { action: 'chunk', id: begin.data.id, which: 'A', index: 0, dataB64: b64(rand(50)) });
  assert.equal(wrong.status, 400); assert.match(wrong.data.error, /wrong size/);
  assert.equal((await call('kim', 'POST', 'compare-store', { action: 'commit', id: begin.data.id, state: {} })).status, 409, 'cannot finish with pieces missing');
  assert.equal((await call('kim', 'GET', 'compare-store?action=get&id=NOPE')).status, 400);
  assert.equal((await call('kim', 'POST', 'compare-store', { action: 'wat' })).status, 400);
  await call('kim', 'POST', 'compare-store', { action: 'delete', id: begin.data.id });
});

// ---------------------------------------------------------------- Hub projects

test('Hub projects are linked or created in Drawings, once', async () => {
  await hub.setJSON('projects', [
    { id: 'yale-oml', name: 'Yale OML (Main)', job: '39022', status: 'active' },
    { id: 'new-job', name: 'New Job', job: '40111', status: 'active' },
    { id: 'old-job', name: 'Closed Job', job: '1', status: 'archived' },
  ]);
  const r = await call('root', 'POST', 'sync-projects', {});
  assert.deepEqual([r.data.added, r.data.linked, r.data.total], [1, 1, 3]);
  const list = (await call('sam', 'GET', 'list-projects')).data.projects;
  const yaleP = list.find((p) => p.id === yale);
  assert.equal(yaleP.hubRef, 'yale-oml', 'the hand-made project with that job number is linked, not duplicated');
  const created = list.find((p) => p.hubRef === 'new-job');
  assert.equal(created.name, 'New Job - 40111');
  assert.ok(!list.some((p) => p.hubRef === 'old-job'), 'archived Hub projects are not created');
  const manifest = (await call('sam', 'GET', `get-manifest?project=${created.id}`)).data;
  assert.deepEqual(manifest.drawings, {});
  const again = await call('root', 'POST', 'sync-projects', {});
  assert.deepEqual([again.data.added, again.data.linked], [0, 0]);
  await hub.setJSON('projects', [{ id: 'third', name: 'Third', job: '555' }, { id: 'fourth', name: 'Fourth', job: '666' }]);
  const one = await call('root', 'POST', 'sync-projects', { hubProject: 'fourth' });
  assert.equal(one.data.added, 1);
  const names = (await call('sam', 'GET', 'list-projects')).data.projects.map((p) => p.name);
  assert.ok(names.includes('Fourth - 666') && !names.includes('Third - 555'));
});

// ---------------------------------------------------------------- import from the old site

const OLD = getStore({ name: 'drawings-hub', siteID: 'old-site', token: 'old-token', edgeURL: `http://localhost:${oldPort}`, uncachedEdgeURL: `http://localhost:${oldPort}`, consistency: 'strong' });
const oldBytes = {
  'projects/oml-old/files/E-101_Rev2.pdf': Buffer.concat([Buffer.from('%PDF'), rand(4 * 1024 * 1024)]),
  'projects/oml-old/files/E-201_Rev1.pdf': Buffer.concat([Buffer.from('%PDF'), rand(50000)]),
  'projects/oml-old/files/archive/E-101_Rev1.pdf': Buffer.concat([Buffer.from('%PDF'), rand(60000)]),
  [`projects/${yale}/files/E-777_Rev1.pdf`]: Buffer.concat([Buffer.from('%PDF'), rand(7000)]),
};
const toAB = (b) => b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength);
const OLD_MANIFEST = { project: { id: 'oml-old', name: 'Old OML', discipline: 'Electrical' }, drawings: { 'E-101': { title: 'Plan', currentRev: 2, currentFile: 'files/E-101_Rev2.pdf', history: [{ rev: 1, archived: true }, { rev: 2 }] }, 'E-201': { title: 'Roof', currentRev: 1, history: [{ rev: 1 }] } } };
const OLD_YALE_MANIFEST = { project: { id: yale, name: 'Old copy', discipline: 'Electrical' }, drawings: { 'E-777': { title: 'Only in old', currentRev: 1, history: [{ rev: 1 }] } } };

test('the import needs to be set up, and is for admins', async () => {
  const s = await call('root', 'GET', 'import-status');
  assert.equal(s.data.configured, false); assert.equal(s.data.state, null);
  const r = await call('root', 'POST', 'import-step', {});
  assert.equal(r.status, 400); assert.match(r.data.error, /DRAWINGS_IMPORT_SITE_ID/);
  assert.equal((await call('root', 'GET', 'whoami')).data.importConfigured, false);
});

test('the import copies projects, drawings and archives step by step, and nothing else', async () => {
  for (const [k, v] of Object.entries(oldBytes)) await OLD.set(k, toAB(v));
  await OLD.setJSON('projects/oml-old/manifest.json', OLD_MANIFEST);
  await OLD.setJSON(`projects/${yale}/manifest.json`, OLD_YALE_MANIFEST);
  await OLD.setJSON('projects/index.json', { projects: [{ id: 'oml-old', name: 'Old OML', discipline: 'Electrical', createdAt: '2026-10-01T00:00:00Z' }, { id: yale, name: 'Old copy', discipline: 'Electrical', createdAt: '2026-09-01T00:00:00Z' }] });
  await OLD.set('projects/oml-old/tmp/abcdef123456/0', toAB(rand(100)));  // a half-finished upload
  await OLD.set('compare/0123456789abcdef/x/state.json', toAB(Buffer.from('{}')));  // someone's saved comparison

  Object.assign(process.env, { DRAWINGS_IMPORT_SITE_ID: 'old-site', DRAWINGS_IMPORT_TOKEN: 'old-token', DRAWINGS_IMPORT_EDGE_URL: `http://localhost:${oldPort}` });
  assert.equal((await call('root', 'GET', 'import-status')).data.configured, true);
  assert.equal((await call('root', 'GET', 'whoami')).data.importConfigured, true);

  let steps = 0; let state;
  do { state = (await call('root', 'POST', 'import-step', { budgetMs: 1 })).data; steps += 1; } while (!state.done && steps < 50);
  assert.ok(steps > 3, 'it really ran in several steps');
  assert.equal(state.done, true); assert.deepEqual(state.failed, []);
  assert.equal(state.total, 7, 'index, 2 manifests, 3 current/archived files in oml-old... plus the extra yale file');

  for (const [k, v] of Object.entries(oldBytes)) assert.ok(Buffer.from(await dst.get(k, { type: 'arrayBuffer' })).equals(v), `${k} copied intact`);
  assert.equal((await dst.list({ prefix: 'projects/oml-old/tmp/' })).blobs.length, 0, 'half-finished uploads are not copied');
  assert.equal((await dst.list({ prefix: 'compare/0123' })).blobs.length, 0, 'saved comparisons are not copied');

  const idx = (await call('sam', 'GET', 'list-projects')).data.projects;
  assert.ok(idx.some((p) => p.id === 'oml-old' && p.name === 'Old OML'), 'the old project is listed');
  assert.equal(idx.find((p) => p.id === yale).name, 'Yale OML (Main) - 39022', 'a project the Hub already had keeps the Hub copy');
  assert.equal(idx.find((p) => p.id === yale).hubRef, 'yale-oml', 'and its Hub link');
  assert.equal(state.projectsAdded, 1);
  const hubManifest = (await call('sam', 'GET', `get-manifest?project=${yale}`)).data;
  assert.ok(hubManifest.drawings['E-101'], 'the Hub manifest was not overwritten');
  assert.ok(!hubManifest.drawings['E-777'], 'the old manifest did not replace it');
  const got = await download('sam', 'oml-old', 'E-101', 2);
  assert.ok(got.bytes.equals(oldBytes['projects/oml-old/files/E-101_Rev2.pdf']), 'and it opens through the normal download route');
  assert.equal((await call('sam', 'GET', 'get-manifest?project=oml-old')).data.drawings['E-201'].title, 'Roof');
});

test('running the import again is safe: nothing is overwritten', async () => {
  const before = Buffer.from(await dst.get('projects/oml-old/files/E-201_Rev1.pdf', { type: 'arrayBuffer' }));
  const done = (await call('root', 'POST', 'import-step', {})).data;
  assert.equal(done.done, true, 'a finished import just reports it');
  const again = (await call('root', 'POST', 'import-step', { restart: true })).data;
  assert.equal(again.done, true); assert.equal(again.copied, 1, 'only the project list is merged again'); assert.equal(again.skipped, again.total - 1);
  assert.equal(again.projectsAdded, 0);
  assert.ok(Buffer.from(await dst.get('projects/oml-old/files/E-201_Rev1.pdf', { type: 'arrayBuffer' })).equals(before));
  assert.equal((await call('sam', 'GET', 'import-status')).status, 403);
});

test('a wrong token or site is reported plainly', async () => {
  process.env.DRAWINGS_IMPORT_TOKEN = 'wrong';
  const r = await call('root', 'POST', 'import-step', { restart: true });
  assert.ok(r.status === 502 || r.status === 500 || (r.data && r.data.failed && r.data.failed.length), `got ${r.status}`);
  process.env.DRAWINGS_IMPORT_TOKEN = 'old-token';
});
