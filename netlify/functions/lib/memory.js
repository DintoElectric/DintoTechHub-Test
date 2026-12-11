// Each person's document memory: the text of documents they uploaded in other Dinto apps (specs, contracts, submittals),
// kept under their own name and found again only when the Assistant is asked about one of them.
//
// Privacy: everything is stored under the person's own key. The only readers are the Assistant's search_documents and
// list_documents tools, which are given the signed-in person's username and nothing else. No endpoint lists or reads
// another account's documents. Only text is stored, never the original files.
//
// Layout in the Hub store, for person "sam" and document "spec-search:ab12":
//   memmeta:sam:spec-search:ab12            small record: title, kind, project, page count, and a word sketch (a Bloom filter)
//   mempart:sam:spec-search:ab12:00000      one slice of pages, [{ p, text }]  (a long document arrives in several slices)
//
// A search reads the small records, uses the word sketch to pick the few documents that can contain the words asked
// about, and reads only those documents' pages. The sketch can say "maybe" for a word that is not there, never "no" for
// one that is, so nothing is missed; it is only used to avoid reading every document.

export const LIMITS = {
  pagesPerDoc: 5000,
  charsPerPage: 30_000,
  charsPerDoc: 12_000_000,
  charsPerRequest: 3_500_000,
  docsPerPerson: 500,
};

const ID_RE = /^[A-Za-z0-9._-]{1,80}$/;
export const SOURCE_RE = /^[a-z0-9][a-z0-9-]{1,29}$/;
export const KINDS = ['project', 'other', 'submittal', 'contract'];

const lower = (u) => String(u).toLowerCase();
export const docId = (source, externalId) => `${source}:${externalId}`;
const metaPrefix = (user) => `memmeta:${lower(user)}:`;
const metaKey = (user, id) => `${metaPrefix(user)}${id}`;
const partPrefix = (user, id) => `mempart:${lower(user)}:${id}:`;
const partKey = (user, id, n) => `${partPrefix(user, id)}${String(n).padStart(5, '0')}`;

export const validExternalId = (v) => ID_RE.test(String(v || ''));

// ---- words ---------------------------------------------------------------------------------

const STOP = new Set(
  'a an and are as at be but by for from has have if in into is it its of on or such that the their then there these they this to was were will with within shall must may not no any all each per than also can could should would which who whom whose when where what how do does did been being'.split(' '),
);

function stem(t) {
  if (t.length > 4 && t.endsWith('ies')) return t.slice(0, -3) + 'y';
  if (t.length > 4 && /(xes|ches|shes|sses|zes)$/.test(t)) t = t.slice(0, -2); // boxes -> box
  else if (t.length > 3 && t.endsWith('s') && !/(ss|us|is)$/.test(t)) t = t.slice(0, -1);
  if (t.length > 5 && t.endsWith('ing')) return t.slice(0, -3);
  if (t.length > 4 && t.endsWith('ed')) return t.slice(0, -2);
  return t;
}

export function tokenize(text) {
  const out = [];
  for (const t of String(text || '').toLowerCase().match(/[a-z0-9]+/g) || []) {
    if (t.length < 2 || t.length > 40 || STOP.has(t)) continue;
    out.push(stem(t));
  }
  return out;
}

// ---- word sketch (Bloom filter) ----------------------------------------------------------------

const K = 3;
const hash = (str, seed) => {
  let h = (0x811c9dc5 ^ seed) >>> 0;
  for (let i = 0; i < str.length; i++) { h ^= str.charCodeAt(i); h = Math.imul(h, 0x01000193) >>> 0; }
  return h >>> 0;
};
const positions = (word, bits) => {
  const a = hash(word, 0), b = hash(word, 0x9e3779b9) | 1;
  return Array.from({ length: K }, (_, i) => ((a + Math.imul(i, b)) >>> 0) % bits);
};

export function buildSketch(words) {
  const distinct = [...new Set(words)];
  const bits = Math.min(400_000, Math.max(512, distinct.length * 10));
  const bytes = new Uint8Array(Math.ceil(bits / 8));
  for (const w of distinct) for (const p of positions(w, bits)) bytes[p >> 3] |= 1 << (p & 7);
  return { bits, data: Buffer.from(bytes).toString('base64') };
}

export function sketchHas(sketch, word) {
  if (!sketch?.data || !sketch.bits) return false;
  const bytes = Buffer.from(sketch.data, 'base64');
  return positions(word, sketch.bits).every((p) => (bytes[p >> 3] & (1 << (p & 7))) !== 0);
}

// ---- storing ---------------------------------------------------------------------------------

async function removeParts(store, user, id) {
  const { blobs } = await store.list({ prefix: partPrefix(user, id) });
  for (const b of blobs) await store.delete(b.key);
}

const cleanText = (v) => String(v ?? '').replace(/\r\n?/g, '\n').replace(/[ \t]+/g, ' ').replace(/\n{3,}/g, '\n\n').trim();
const oneLine = (v, n) => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, n);

/**
 * Save one slice of a document. Slice 0 starts the document afresh (anything stored under that id is replaced once
 * the last slice arrives); `final` finishes it and makes it searchable. Returns { ok, ... } or { error, status }.
 */
export async function saveSlice(store, user, input) {
  const { source, externalId, part = 0, final = false } = input;
  const id = docId(source, externalId);
  const n = Number(part);
  if (!Number.isInteger(n) || n < 0 || n > 999) return { error: 'part must be a whole number from 0 to 999', status: 400 };
  if (!Array.isArray(input.pages)) return { error: 'pages must be a list', status: 400 };

  let chars = 0;
  const pages = [];
  for (const pg of input.pages) {
    const p = Number(pg?.p);
    const text = cleanText(pg?.text).slice(0, LIMITS.charsPerPage);
    if (!Number.isInteger(p) || p < 1 || p > LIMITS.pagesPerDoc || !text) continue;
    chars += text.length;
    pages.push({ p, text });
  }
  if (chars > LIMITS.charsPerRequest) return { error: `One request can carry up to ${LIMITS.charsPerRequest.toLocaleString('en-US')} characters of text. Send the document in several parts.`, status: 413 };
  if (!pages.length && !final) return { error: 'No usable pages (each needs a page number and some text)', status: 400 };

  const mKey = metaKey(user, id);
  let meta = await store.get(mKey, { type: 'json' });

  if (n === 0) {
    if (!meta) {
      const { blobs } = await store.list({ prefix: metaPrefix(user) });
      if (blobs.length >= LIMITS.docsPerPerson) return { error: `This person already has ${LIMITS.docsPerPerson} documents in the Hub. Remove some before adding more.`, status: 413 };
    }
    await removeParts(store, user, id);
    meta = { id, source, externalId, status: 'receiving', pages: 0, chars: 0, parts: 0, startedAt: new Date().toISOString() };
  } else if (!meta || meta.status !== 'receiving') {
    return { error: 'Start with part 0 before sending later parts', status: 409 };
  }

  if (meta.chars + chars > LIMITS.charsPerDoc) {
    await store.delete(mKey);
    await removeParts(store, user, id);
    return { error: `That document is longer than the ${LIMITS.charsPerDoc.toLocaleString('en-US')} characters the Hub keeps for one document.`, status: 413 };
  }

  if (pages.length) await store.setJSON(partKey(user, id, n), pages);
  meta.parts = Math.max(meta.parts, n + 1);
  meta.chars += chars;
  meta.pages += pages.length;
  for (const k of ['title', 'kind', 'project', 'filename', 'uploadedAt']) if (input[k] !== undefined) meta[k] = input[k];

  if (!final) {
    await store.setJSON(mKey, meta);
    return { ok: true, id, received: pages.length };
  }

  // Finished: read every slice back to build the word sketch, then make the document searchable.
  const words = [];
  let pageCount = 0;
  let total = 0;
  for (let i = 0; i < meta.parts; i++) {
    const slice = (await store.get(partKey(user, id, i), { type: 'json' })) || [];
    for (const pg of slice) { pageCount++; total += pg.text.length; for (const w of tokenize(pg.text)) words.push(w); }
  }
  if (!pageCount) {
    await store.delete(mKey);
    return { error: 'No usable pages (each needs a page number and some text)', status: 400 };
  }
  const title = oneLine(meta.title, 160) || `Document ${externalId}`;
  const extra = tokenize(`${title} ${meta.project || ''} ${meta.filename || ''} ${meta.kind || ''}`);
  const done = {
    id, source, externalId, status: 'ready',
    title, kind: KINDS.includes(meta.kind) ? meta.kind : 'other',
    project: oneLine(meta.project, 120), filename: oneLine(meta.filename, 200),
    uploadedAt: typeof meta.uploadedAt === 'string' && !Number.isNaN(Date.parse(meta.uploadedAt)) ? new Date(meta.uploadedAt).toISOString() : new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    pages: pageCount, chars: total, parts: meta.parts,
    sketch: buildSketch([...words, ...extra]),
  };
  await store.setJSON(mKey, done);
  return { ok: true, id, pages: pageCount, final: true };
}

export async function removeDocument(store, user, source, externalId) {
  const id = docId(source, externalId);
  const had = !!(await store.get(metaKey(user, id), { type: 'json' }));
  await store.delete(metaKey(user, id));
  await removeParts(store, user, id);
  return had;
}

// ---- reading ---------------------------------------------------------------------------------

async function pool(items, size, fn) {
  const out = new Array(items.length);
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(size, items.length) }, async () => {
    while (next < items.length) { const i = next++; out[i] = await fn(items[i], i); }
  }));
  return out;
}

export async function loadMetas(store, user) {
  const { blobs } = await store.list({ prefix: metaPrefix(user) });
  const metas = await pool(blobs, 12, (b) => store.get(b.key, { type: 'json' }));
  return metas.filter((m) => m && m.status === 'ready');
}

const SOURCE_NAMES = { 'spec-search': 'Spec Deep Search' };
const sourceName = (s) => SOURCE_NAMES[s] || s;
const KIND_NAMES = { project: 'project spec', other: 'other spec', submittal: 'submittal', contract: 'contract document' };

export function describeDoc(m) {
  return {
    title: m.title, kind: KIND_NAMES[m.kind] || m.kind, ...(m.project ? { project: m.project } : {}),
    from: sourceName(m.source), pages: m.pages, uploaded: String(m.uploadedAt).slice(0, 10),
    ...(m.filename ? { file: m.filename } : {}),
  };
}

/** Which documents are stored for this person, optionally narrowed to ones whose title, project or file match the words. */
export async function listDocuments(store, user, query = '', limit = 40) {
  const metas = await loadMetas(store, user);
  const words = tokenize(query);
  const shown = words.length
    ? metas.filter((m) => { const t = new Set(tokenize(`${m.title} ${m.project || ''} ${m.filename || ''} ${m.kind}`)); return words.some((w) => t.has(w)); })
    : metas;
  shown.sort((a, b) => String(b.uploadedAt).localeCompare(String(a.uploadedAt)));
  return { count: shown.length, documents: shown.slice(0, limit).map(describeDoc) };
}

const SNIPPET = 600;

function snippetFor(text, words) {
  const low = text.toLowerCase();
  let at = -1;
  for (const w of words) { const i = low.indexOf(w.slice(0, Math.max(3, w.length - 2))); if (i >= 0 && (at < 0 || i < at)) at = i; }
  const from = Math.max(0, (at < 0 ? 0 : at) - 120);
  const cut = text.slice(from, from + SNIPPET);
  return `${from > 0 ? '…' : ''}${cut}${from + SNIPPET < text.length ? '…' : ''}`;
}

/**
 * Find the pages most likely to answer the words in `query` among this person's documents.
 * Returns { count, results: [{ document, kind, project, from, page, snippet }] }.
 */
export async function searchDocuments(store, user, query, { limit = 6, maxDocs = 6 } = {}) {
  const words = [...new Set(tokenize(query))];
  if (!words.length) return { count: 0, results: [] };
  const metas = await loadMetas(store, user);

  // 1. Which documents can contain these words? (the sketch never misses one that does)
  const ranked = metas
    .map((m) => {
      const titleWords = new Set(tokenize(`${m.title} ${m.project || ''} ${m.filename || ''}`));
      const inside = words.filter((w) => sketchHas(m.sketch, w)).length;
      const inTitle = words.filter((w) => titleWords.has(w)).length;
      return { m, inside, score: inside * 2 + inTitle * 3 };
    })
    .filter((x) => x.inside > 0)
    .sort((a, b) => b.score - a.score || String(b.m.uploadedAt).localeCompare(String(a.m.uploadedAt)))
    .slice(0, maxDocs);
  if (!ranked.length) return { count: 0, results: [] };

  // 2. Read just those documents' pages and score each page (BM25 over the pages read).
  const loaded = await pool(ranked, 4, async ({ m }) => {
    const pages = [];
    for (let i = 0; i < m.parts; i++) {
      const slice = await store.get(partKey(user, m.id, i), { type: 'json' });
      if (slice) pages.push(...slice);
    }
    return { m, pages };
  });
  const phrase = (String(query).toLowerCase().match(/[a-z0-9]+/g) || []).join(' ');
  const all = [];
  for (const { m, pages } of loaded) {
    // The document's name, project and file name count as words on its first page, so asking for a document by name
    // brings up where it begins.
    const first = pages.reduce((lo, pg) => (lo === null || pg.p < lo ? pg.p : lo), null);
    const nameWords = tokenize(`${m.title} ${m.project || ''} ${m.filename || ''}`);
    for (const pg of pages) {
      const toks = tokenize(pg.text);
      if (pg.p === first) toks.push(...nameWords);
      if (!toks.length) continue;
      const tf = Object.create(null);
      for (const t of toks) tf[t] = (tf[t] || 0) + 1;
      all.push({ m, pg, tf, len: toks.length });
    }
  }
  if (!all.length) return { count: 0, results: [] };
  const N = all.length;
  const avg = all.reduce((s, x) => s + x.len, 0) / N;
  const df = Object.create(null);
  for (const w of words) df[w] = all.filter((x) => x.tf[w]).length;
  const scored = [];
  for (const x of all) {
    let score = 0;
    for (const w of words) {
      const f = x.tf[w] || 0;
      if (!f) continue;
      const idf = Math.log(1 + (N - df[w] + 0.5) / (df[w] + 0.5));
      score += idf * ((f * 2.2) / (f + 1.2 * (0.25 + 0.75 * (x.len / avg))));
    }
    if (!score) continue;
    const flat = (String(x.pg.text).toLowerCase().match(/[a-z0-9]+/g) || []).join(' ');
    if (words.length > 1 && phrase && flat.includes(phrase)) score *= 1.5;
    scored.push({ ...x, score });
  }
  scored.sort((a, b) => b.score - a.score);

  // No more than three pages from one document, so one long contract cannot crowd out everything else.
  const perDoc = new Map();
  const results = [];
  for (const x of scored) {
    const n = perDoc.get(x.m.id) || 0;
    if (n >= 3) continue;
    perDoc.set(x.m.id, n + 1);
    results.push({ ...describeDoc(x.m), page: x.pg.p, snippet: snippetFor(x.pg.text, words) });
    if (results.length >= limit) break;
  }
  return { count: results.length, results };
}
