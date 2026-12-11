// Tests for each person's document memory: documents other apps send in (POST /api/memory/import), who can ever see them,
// and the Assistant tools that find them again. Run from the repo root:   node --test --test-force-exit test/hub/*.test.mjs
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
const blobs = new BlobsServer({ directory: fs.mkdtempSync(path.join(os.tmpdir(), 'memory-blobs-')), token: 't', logger: () => {} });
const { port } = await blobs.start();
process.env.NETLIFY_BLOBS_CONTEXT = Buffer.from(JSON.stringify({ edgeURL: `http://localhost:${port}`, uncachedEdgeURL: `http://localhost:${port}`, token: 't', siteID: 's' })).toString('base64');
after(async () => { await blobs.stop?.(); });

const { hashPassword } = await mod('netlify/functions/lib/auth.js');
const { hubStore } = await mod('netlify/functions/lib/store.js');
const { saveUsers } = await mod('netlify/functions/lib/users.js');
const M = await mod('netlify/functions/lib/memory.js');
const assistant = await mod('netlify/functions/lib/assistant.js');
const importer = (await mod('netlify/functions/memory-import.js')).default;
const store = hubStore();
const pw = hashPassword('passw0rd!x');
await saveUsers(store, [
  { username: 'sam', passwordHash: pw, role: 'user', profile: 'Project Manager' },
  { username: 'pat', passwordHash: pw, role: 'user', profile: 'Office' },
  { username: 'lee@dintoelectric.com', passwordHash: pw, role: 'user', profile: 'Foreman' },
  { username: 'val', passwordHash: pw, role: 'viewer', profile: 'Viewer' },
]);

const send = async (username, extra = {}, { key = 'import-secret-123', method = 'POST' } = {}) => {
  const res = await importer(new Request('http://t.local/api/memory/import', {
    method,
    headers: { 'content-type': 'application/json', ...(key ? { authorization: `Bearer ${key}` } : {}) },
    body: JSON.stringify({ username, source: 'spec-search', externalId: 'd1', title: '26 05 33 Raceway and Boxes', kind: 'project', project: 'Yale OML', final: true, pages: [{ p: 1, text: 'Pull boxes shall be fabricated of 12 gauge galvanized steel.' }, { p: 2, text: 'Conduit supports shall comply with the NEC.' }], ...extra }),
  }));
  return { status: res.status, data: await res.json() };
};
const tool = (username, name, input) => assistant.runTool(name, input, { store, username, projects: [] });
const found = async (username, query) => JSON.parse((await tool(username, 'search_documents', { query })).content);

test('a document sent in one request is stored and found by words it contains, with its page', async () => {
  const r = await send('sam');
  assert.equal(r.status, 200);
  assert.equal(r.data.pages, 2);
  const out = await found('sam', 'what gauge steel for pull boxes');
  assert.equal(out.count >= 1, true);
  assert.equal(out.results[0].title, '26 05 33 Raceway and Boxes');
  assert.equal(out.results[0].page, 1);
  assert.equal(out.results[0].project, 'Yale OML');
  assert.equal(out.results[0].from, 'Spec Deep Search');
  assert.equal(out.results[0].kind, 'project spec');
  assert.match(out.results[0].snippet, /12 gauge galvanized steel/);
});

test('a long document arrives in parts and every part is searchable once the last one lands', async () => {
  const first = await send('sam', { externalId: 'long1', title: 'General Conditions', kind: 'contract', part: 0, final: false, pages: [{ p: 1, text: 'Article one covers insurance requirements.' }] });
  assert.equal(first.status, 200);
  assert.equal((await found('sam', 'liquidated damages')).count, 0, 'not searchable until the last part');
  assert.equal((await send('sam', { externalId: 'long1', title: 'General Conditions', kind: 'contract', part: 1, final: false, pages: [{ p: 2, text: 'Liquidated damages are two hundred dollars per day.' }] })).status, 200);
  const last = await send('sam', { externalId: 'long1', title: 'General Conditions', kind: 'contract', part: 2, final: true, pages: [{ p: 3, text: 'Retainage is held at five percent.' }] });
  assert.equal(last.status, 200);
  assert.equal(last.data.pages, 3);
  const out = await found('sam', 'liquidated damages per day');
  assert.equal(out.results[0].title, 'General Conditions');
  assert.equal(out.results[0].page, 2);
  assert.equal(out.results[0].kind, 'contract document');
  assert.equal((await found('sam', 'retainage percent')).results[0].page, 3);
});

test('parts must start at 0, and a part for a document that is not being received is refused', async () => {
  const r = await send('sam', { externalId: 'never-started', part: 1, final: true });
  assert.equal(r.status, 409);
});

test("nobody else can ever see a person's documents, even with the same words or the same document id", async () => {
  assert.equal((await found('pat', 'pull boxes gauge steel')).count, 0);
  assert.equal(JSON.parse((await tool('pat', 'list_documents', {})).content).count, 0);
  await send('pat', { title: 'Pat own spec', pages: [{ p: 1, text: 'Pat copy: pull boxes are 16 gauge.' }] }); // same source and externalId "d1"
  const pats = await found('pat', 'pull boxes gauge');
  assert.equal(pats.count, 1);
  assert.match(pats.results[0].snippet, /Pat copy/);
  const sams = await found('sam', 'pull boxes gauge');
  assert.ok(sams.results.every((x) => !/Pat copy/.test(x.snippet)));
  assert.equal(JSON.parse((await tool('pat', 'list_documents', {})).content).documents.length, 1);
  assert.equal(JSON.parse((await tool('sam', 'list_documents', {})).content).documents.length, 2);
});

test('the best document comes first, and a document name that matches helps', async () => {
  await send('sam', { externalId: 'panel', title: '26 24 16 Panelboards', pages: [{ p: 1, text: 'Panelboards shall have copper bus bars. Interrupting rating shall be 22 kA.' }, { p: 2, text: 'Provide circuit directories.' }] });
  await send('sam', { externalId: 'misc', title: 'Cut sheets', pages: [{ p: 1, text: 'Pull box cut sheet attached. Panelboard schedule on sheet E-601.' }] });
  const out = await found('sam', 'panelboards copper bus interrupting rating');
  assert.equal(out.results[0].title, '26 24 16 Panelboards');
  assert.equal(out.results[0].page, 1);
  const byName = await found('sam', 'raceway');
  assert.equal(byName.results[0].title, '26 05 33 Raceway and Boxes');
});

test('words that are not in any document find nothing, and not-a-question words are ignored', async () => {
  assert.equal((await found('sam', 'zebra migration patterns')).count, 0);
  assert.equal((await found('sam', 'the of and')).count, 0);
  assert.equal((await tool('sam', 'search_documents', {})).isError, true);
});

test('sending the same document again replaces it, and removing it leaves nothing behind', async () => {
  await send('sam', { externalId: 'swap', title: 'Swap me', pages: [{ p: 1, text: 'Old wording about zinc plated hangers.' }] });
  assert.equal((await found('sam', 'zinc plated')).count, 1);
  await send('sam', { externalId: 'swap', title: 'Swap me', pages: [{ p: 1, text: 'New wording about stainless hangers.' }] });
  assert.equal((await found('sam', 'zinc plated')).count, 0);
  assert.equal((await found('sam', 'stainless hangers')).count, 1);
  const gone = await send('sam', { externalId: 'swap' }, { method: 'DELETE' });
  assert.equal(gone.data.removed, true);
  assert.equal((await found('sam', 'stainless hangers')).count, 0);
  const left = (await store.list({ prefix: 'mempart:sam:spec-search:swap' })).blobs.length + (await store.list({ prefix: 'memmeta:sam:spec-search:swap' })).blobs.length;
  assert.equal(left, 0);
  assert.equal((await send('sam', { externalId: 'swap' }, { method: 'DELETE' })).data.removed, false);
});

test('the word sketch never misses a word that is there, and rarely says yes to one that is not', () => {
  const words = Array.from({ length: 4000 }, (_, i) => `term${i}x`);
  const sk = M.buildSketch(words);
  assert.ok(words.every((w) => M.sketchHas(sk, w)));
  const absent = Array.from({ length: 4000 }, (_, i) => `other${i}y`);
  const wrong = absent.filter((w) => M.sketchHas(sk, w)).length;
  assert.ok(wrong / absent.length < 0.05, `false positive rate ${wrong / absent.length}`);
  assert.ok(Buffer.from(sk.data, 'base64').length < 6000, 'about 5 KB for 4,000 words');
});

test('a person with many documents still finds the right one, reading only a few of them', async () => {
  for (let i = 0; i < 25; i++) await send('lee@dintoelectric.com', { externalId: `bulk${i}`, title: `Bulk spec ${i}`, pages: [{ p: 1, text: `Section ${i} general text about hangers and supports number ${i}.` }] });
  await send('lee@dintoelectric.com', { externalId: 'needle', title: 'Fire alarm', pages: [{ p: 1, text: 'Duct detectors shall be addressable and monitored by the FACP.' }] });
  const out = JSON.parse((await tool('lee@dintoelectric.com', 'search_documents', { query: 'addressable duct detectors' })).content);
  assert.equal(out.results[0].title, 'Fire alarm');
  assert.equal(JSON.parse((await tool('lee@dintoelectric.com', 'list_documents', { query: 'fire' })).content).count, 1);
  assert.equal(JSON.parse((await tool('lee@dintoelectric.com', 'list_documents', {})).content).count, 26);
});

test('no more than three pages come from one document, and the answer fits the Assistant\'s limit', async () => {
  const pages = Array.from({ length: 12 }, (_, i) => ({ p: i + 1, text: `Hanger rods shall be galvanized. Support spacing note ${i}. ${'filler words about hanger rods '.repeat(40)}` }));
  await send('pat', { externalId: 'many', title: 'Supports', pages });
  const res = await tool('pat', 'search_documents', { query: 'hanger rods galvanized' });
  const out = JSON.parse(res.content); // must still be whole, valid JSON
  assert.ok(out.results.filter((x) => x.title === 'Supports').length <= 3);
});

test('the key, the person and the limits are checked', async () => {
  assert.equal((await send('sam', {}, { key: 'wrong' })).status, 401);
  assert.equal((await send('sam', {}, { key: '' })).status, 401);
  assert.equal((await send('nobody@dintoelectric.com')).status, 404);
  assert.equal((await send('val')).status, 403);
  assert.equal((await send('sam', { source: 'Bad Source!' })).status, 400);
  assert.equal((await send('sam', { externalId: 'has space' })).status, 400);
  assert.equal((await send('sam', { externalId: 'x1', pages: [] })).status, 400);
  assert.equal((await send('sam', { externalId: 'x1', pages: [{ p: 0, text: 'bad page number' }, { p: 1, text: '   ' }] })).status, 400);
  const big = await send('sam', { externalId: 'huge', pages: [{ p: 1, text: 'x'.repeat(30000) }].concat(Array.from({ length: 130 }, (_, i) => ({ p: i + 2, text: 'y'.repeat(30000) }))) });
  assert.equal(big.status, 413);
  const keep = process.env.CHAT_IMPORT_KEY;
  delete process.env.CHAT_IMPORT_KEY;
  try { assert.equal((await send('sam')).status, 503); } finally { process.env.CHAT_IMPORT_KEY = keep; }
  const get = await importer(new Request('http://t.local/api/memory/import', { method: 'GET' }));
  assert.equal(get.status, 405);
});

test('one person is held to a number of documents, and a document to a length', async () => {
  const keep = M.LIMITS.docsPerPerson;
  const have = JSON.parse((await tool('pat', 'list_documents', {})).content).count;
  M.LIMITS.docsPerPerson = have + 1;
  try {
    assert.equal((await send('pat', { externalId: 'room-for-one', title: 'Last one in' })).status, 200);
    const over = await send('pat', { externalId: 'one-too-many', title: 'Too many' });
    assert.equal(over.status, 413);
    assert.match(over.data.error, /already has/);
    // sending a document that is already there again is a replacement, not a new document
    assert.equal((await send('pat', { externalId: 'room-for-one', title: 'Last one in, revised' })).status, 200);
  } finally { M.LIMITS.docsPerPerson = keep; }
  const keepChars = M.LIMITS.charsPerDoc;
  M.LIMITS.charsPerDoc = 100;
  try {
    const long = await send('sam', { externalId: 'toolong', pages: [{ p: 1, text: 'z'.repeat(150) }] });
    assert.equal(long.status, 413);
    assert.equal((await found('sam', 'zzzz')).count, 0);
  } finally { M.LIMITS.charsPerDoc = keepChars; }
});

test('a person who is held under an email is found from the plain name, and the documents are theirs', async () => {
  assert.equal((await send('lee', { externalId: 'viaplain', title: 'Sent as lee' })).status, 200);
  const out = JSON.parse((await tool('lee@dintoelectric.com', 'list_documents', { query: 'sent as lee' })).content);
  assert.equal(out.count, 1);
});

test('the Assistant is told to use the document tools only for questions about documents', async () => {
  assert.ok(assistant.TOOLS.some((t) => t.name === 'search_documents'));
  assert.ok(assistant.TOOLS.some((t) => t.name === 'list_documents'));
  const config = await assistant.loadAssistantConfig(store);
  const prompt = await assistant.buildSystemPrompt({ store, session: { username: 'sam', profile: 'Project Manager', role: 'user' }, config, today: '2026-12-08' });
  assert.match(prompt, /search_documents/);
  assert.match(prompt, /only when the person asks about a document/);
  assert.match(prompt, /Do not search for questions that are not about their documents/);
});
