// Tests for hiding Proposed tools. Run from the repo root:
//     node --test --test-force-exit test/hub/*.test.mjs
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { BlobsServer } from '@netlify/blobs/server';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const lib = (f) => import(pathToFileURL(path.join(root, 'netlify/functions', f)).href);

process.env.SESSION_SECRET = 'test-secret-test-secret';
process.env.ADMIN_USERNAME = 'root';
const blobs = new BlobsServer({ directory: fs.mkdtempSync(path.join(os.tmpdir(), 'proposed-blobs-')), token: 't', logger: () => {} });
const { port } = await blobs.start();
process.env.NETLIFY_BLOBS_CONTEXT = Buffer.from(JSON.stringify({ edgeURL: `http://localhost:${port}`, uncachedEdgeURL: `http://localhost:${port}`, token: 't', siteID: 's' })).toString('base64');
after(async () => { await blobs.stop?.(); });

const { createSessionCookie, hashPassword } = await lib('lib/auth.js');
const { hubStore } = await lib('lib/store.js');
const { saveUsers } = await lib('lib/users.js');
const { saveModules, loadModules, requireModuleAccess, mayOpen } = await lib('lib/modules-store.js');
const { normalizeModule, isHidden } = await import(pathToFileURL(path.join(root, 'shared/catalog.js')).href);
const modulesFn = (await lib('modules.js')).default;

const store = hubStore();
await saveUsers(store, [
  { username: 'sam', passwordHash: hashPassword('passw0rd!x'), role: 'user', profile: 'Office' },
  { username: 'val', passwordHash: hashPassword('passw0rd!x'), role: 'viewer', profile: 'Viewer' },
]);
const cookie = (u, role) => createSessionCookie({ username: u, role, profile: '' }).split(';')[0];
const ADMIN = cookie('root', 'admin'); const SAM = cookie('sam', 'user'); const VAL = cookie('val', 'viewer');

const seed = () => saveModules(store, [
  normalizeModule({ id: 'live-one', name: 'Live One', category: 'Field', status: 'Live', visibility: 'public' }),
  normalizeModule({ id: 'beta-one', name: 'Beta One', category: 'Field', status: 'Beta', visibility: 'signed-in' }),
  // Proposed with every visibility, so none of them can slip through on its own setting
  normalizeModule({ id: 'prop-public', name: 'Prop Public', category: 'Project management', status: 'Proposed', visibility: 'public' }),
  normalizeModule({ id: 'prop-signed', name: 'Prop Signed', category: 'Project management', status: 'Proposed', visibility: 'signed-in' }),
  normalizeModule({ id: 'prop-restricted', name: 'Prop Restricted', category: 'Project management', status: 'Proposed', visibility: 'restricted', allowedUsers: ['sam'] }),
  normalizeModule({ id: 'planned-one', name: 'Planned One', category: 'Field', status: 'Planned', visibility: 'signed-in' }),
]);
await seed();

const list = async (who) => (await (await modulesFn(new Request('http://t.local/api/modules', { headers: who ? { cookie: who } : {} }))).json()).modules.map((m) => m.id);
const send = async (method, body) => (await modulesFn(new Request('http://t.local/api/modules', { method, headers: { cookie: ADMIN, 'content-type': 'application/json' }, body: JSON.stringify(body) }))).json();

test('the rule is one status: Proposed', () => {
  assert.equal(isHidden({ status: 'Proposed' }), true);
  for (const s of ['Live', 'Beta', 'Planned', undefined]) assert.equal(isHidden({ status: s }), false, String(s));
  assert.equal(isHidden(null), false);
});

test('visitors, users and viewers never receive a Proposed tool, whatever its visibility says', async () => {
  assert.deepEqual(await list(null), ['live-one']);
  assert.deepEqual(await list(SAM), ['live-one', 'beta-one', 'planned-one']);
  assert.deepEqual(await list(VAL), ['live-one', 'beta-one', 'planned-one']);
});

test('an admin still receives them, so Admin can list them under Proposed', async () => {
  assert.deepEqual(await list(ADMIN), ['live-one', 'beta-one', 'prop-public', 'prop-signed', 'prop-restricted', 'planned-one']);
});

test('a Proposed tool is closed to everyone but an admin on the server too', async () => {
  const mods = await loadModules(store);
  for (const id of ['prop-public', 'prop-signed', 'prop-restricted']) {
    const m = mods.find((x) => x.id === id);
    assert.equal(mayOpen(m, null), false, `${id} anonymous`);
    assert.equal(mayOpen(m, { role: 'user', username: 'sam' }), false, `${id} user, even when named`);
    assert.equal(mayOpen(m, { role: 'viewer', username: 'val' }), false, `${id} viewer`);
    assert.equal(mayOpen(m, { role: 'admin', username: 'root' }), true, `${id} admin`);
    assert.equal((await requireModuleAccess(store, { role: 'user', username: 'sam' }, id)).ok, false, `${id} requireModuleAccess user`);
    assert.equal((await requireModuleAccess(store, { role: 'admin', username: 'root' }, id)).ok, true, `${id} requireModuleAccess admin`);
  }
});

test('other statuses are unchanged', async () => {
  const mods = await loadModules(store);
  assert.equal(mayOpen(mods.find((m) => m.id === 'live-one'), null), true);
  assert.equal(mayOpen(mods.find((m) => m.id === 'beta-one'), { role: 'user', username: 'sam' }), true);
  assert.equal(mayOpen(mods.find((m) => m.id === 'beta-one'), null), false);
  assert.equal(mayOpen(mods.find((m) => m.id === 'planned-one'), { role: 'viewer', username: 'val' }), true);
});

test('changing the status hides a tool and brings it back', async () => {
  await send('PUT', { id: 'beta-one', status: 'Proposed' });
  assert.deepEqual(await list(SAM), ['live-one', 'planned-one']);
  assert.equal((await requireModuleAccess(store, { role: 'user', username: 'sam' }, 'beta-one')).ok, false);
  await send('PUT', { id: 'beta-one', status: 'Beta' });
  assert.deepEqual(await list(SAM), ['live-one', 'beta-one', 'planned-one']);
  assert.equal((await requireModuleAccess(store, { role: 'user', username: 'sam' }, 'beta-one')).ok, true);
});

test('reordering the shown tools keeps every Proposed tool, after them, in its own order', async () => {
  // Admin sends only the shown tools' ids, as the Admin page does
  const out = await send('PUT', { order: ['planned-one', 'beta-one', 'live-one', 'prop-public', 'prop-signed', 'prop-restricted'] });
  assert.deepEqual(out.modules.map((m) => m.id), ['planned-one', 'beta-one', 'live-one', 'prop-public', 'prop-signed', 'prop-restricted']);
  const partial = await send('PUT', { order: ['live-one', 'beta-one', 'planned-one'] });
  assert.deepEqual(partial.modules.map((m) => m.id), ['live-one', 'beta-one', 'planned-one', 'prop-public', 'prop-signed', 'prop-restricted']);
  assert.equal(partial.modules.length, 6, 'nothing is dropped');
});

test('a new tool added as Proposed is hidden from users straight away', async () => {
  await send('POST', { name: 'Brand New', category: 'Estimating', status: 'Proposed', visibility: 'signed-in' });
  const names = (await (await modulesFn(new Request('http://t.local/api/modules', { headers: { cookie: SAM } }))).json()).modules.map((m) => m.name);
  assert.ok(!names.includes('Brand New'));
  const adminNames = (await (await modulesFn(new Request('http://t.local/api/modules', { headers: { cookie: ADMIN } }))).json()).modules.map((m) => m.name);
  assert.ok(adminNames.includes('Brand New'));
});

test('the starting catalog parks its Procore replacements as Proposed, so a fresh Hub hides them', async () => {
  const { CATALOG } = await import(pathToFileURL(path.join(root, 'shared/catalog.js')).href);
  const parked = CATALOG.filter((c) => c.status === 'Proposed').map((c) => c.id);
  assert.ok(parked.includes('rfis') && parked.includes('submittals') && parked.includes('daily-logs'));
});
