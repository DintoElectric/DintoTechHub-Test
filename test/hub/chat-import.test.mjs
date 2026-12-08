// Tests for the endpoint other apps use to send their chats to the Hub (POST /api/chat/import), mostly how it finds the
// person: exactly, or by the part before the @ when one app holds "jdinto" and another "jdinto@company.com".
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
process.env.CHAT_IMPORT_KEY = 'import-secret-123';
const blobs = new BlobsServer({ directory: fs.mkdtempSync(path.join(os.tmpdir(), 'import-blobs-')), token: 't', logger: () => {} });
const { port } = await blobs.start();
process.env.NETLIFY_BLOBS_CONTEXT = Buffer.from(JSON.stringify({ edgeURL: `http://localhost:${port}`, uncachedEdgeURL: `http://localhost:${port}`, token: 't', siteID: 's' })).toString('base64');
after(async () => { await blobs.stop?.(); });

const { hashPassword } = await mod('netlify/functions/lib/auth.js');
const { hubStore } = await mod('netlify/functions/lib/store.js');
const { saveUsers } = await mod('netlify/functions/lib/users.js');
const { loadChats } = await mod('netlify/functions/lib/assistant.js');
const importer = (await mod('netlify/functions/chat-import.js')).default;
const store = hubStore();
const pw = hashPassword('passw0rd!x');
await saveUsers(store, [
  { username: 'jdinto', passwordHash: pw, role: 'user', profile: 'Estimator' },
  { username: 'mpatel@dintoelectric.com', passwordHash: pw, role: 'user', profile: 'Foreman' },
  { username: 'kim', passwordHash: pw, role: 'user', profile: 'Office' },
  { username: 'kim@dintoelectric.com', passwordHash: pw, role: 'user', profile: 'Prefab' },
  { username: 'val', passwordHash: pw, role: 'viewer', profile: 'Viewer' },
]);

const send = async (username, extra = {}, key = 'import-secret-123') => {
  const res = await importer(new Request('http://t.local/api/chat/import', {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...(key ? { authorization: `Bearer ${key}` } : {}) },
    body: JSON.stringify({ username, source: 'spec-search', externalId: 'c1', title: 'Yale OML: Pull boxes', messages: [{ role: 'user', text: 'Hello' }, { role: 'assistant', text: 'Hi' }], ...extra }),
  }));
  return { status: res.status, data: await res.json() };
};
const chatsOf = async (u) => (await loadChats(store, u)).filter((c) => c.source === 'spec-search');

test('an exact username works, ignoring capitals', async () => {
  const r = await send('JDinto');
  assert.equal(r.status, 200);
  const mine = await chatsOf('jdinto');
  assert.equal(mine.length, 1);
  assert.equal(mine[0].title, 'Yale OML: Pull boxes');
  assert.equal(mine[0].messages.length, 2);
});

test('an email finds the account that has just the name part', async () => {
  const r = await send('jdinto@dintoelectric.com', { externalId: 'c2' });
  assert.equal(r.status, 200);
  assert.equal((await chatsOf('jdinto')).length, 2);
});

test('a plain name finds the account that is held as an email, even with a different company address', async () => {
  assert.equal((await send('mpatel')).status, 200);
  assert.equal((await send('MPatel@somewhere-else.com', { externalId: 'c9' })).status, 200);
  assert.equal((await chatsOf('mpatel@dintoelectric.com')).length, 2);
});

test('sending the same chat again replaces it, whichever form of the name is used', async () => {
  await send('jdinto', { externalId: 'c2', messages: [{ role: 'user', text: 'One' }, { role: 'assistant', text: 'Two' }, { role: 'user', text: 'Three' }, { role: 'assistant', text: 'Four' }] });
  const mine = await chatsOf('jdinto');
  assert.equal(mine.length, 2);
  assert.equal(mine.find((c) => c.externalId === 'c2').messages.length, 4);
});

test('an exact match always wins over a near match', async () => {
  assert.equal((await send('kim', { externalId: 'k1' })).status, 200);
  assert.equal((await send('kim@dintoelectric.com', { externalId: 'k2' })).status, 200);
  assert.deepEqual((await chatsOf('kim')).map((c) => c.externalId), ['k1']);
  assert.deepEqual((await chatsOf('kim@dintoelectric.com')).map((c) => c.externalId), ['k2']);
});

test('when two accounts would match, nothing is guessed', async () => {
  const r = await send('kim@elsewhere.com', { externalId: 'k3' });
  assert.equal(r.status, 404);
  assert.match(r.data.error, /Unknown username/);
  assert.match(r.data.error, /more than one/);
  assert.ok(!(await chatsOf('kim')).some((c) => c.externalId === 'k3'));
  assert.ok(!(await chatsOf('kim@dintoelectric.com')).some((c) => c.externalId === 'k3'));
});

test('the main administrator is found the same way', async () => {
  assert.equal((await send('root', { externalId: 'r1' })).status, 200);
  assert.equal((await send('root@dintoelectric.com', { externalId: 'r2' })).status, 200);
  assert.equal((await chatsOf('root')).length, 2);
});

test('someone who is not here is unknown, and a view-only account is refused however its name is written', async () => {
  const none = await send('nobody@dintoelectric.com');
  assert.equal(none.status, 404);
  assert.equal(none.data.error, 'Unknown username');
  assert.equal((await send('')).status, 404);
  assert.equal((await send('val')).status, 403);
  assert.equal((await send('val@dintoelectric.com')).status, 403);
  assert.equal((await chatsOf('val')).length, 0);
});

test('the key is still required, and the endpoint is off without one', async () => {
  assert.equal((await send('jdinto', {}, 'wrong-key')).status, 401);
  assert.equal((await send('jdinto', {}, '')).status, 401);
  const saved = process.env.CHAT_IMPORT_KEY;
  delete process.env.CHAT_IMPORT_KEY;
  try { assert.equal((await send('jdinto')).status, 503); } finally { process.env.CHAT_IMPORT_KEY = saved; }
});
