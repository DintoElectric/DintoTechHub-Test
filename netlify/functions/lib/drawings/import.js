// One-time copy of the standalone Drawing Viewer's projects and drawings into the Hub's Drawings store.
//
// It reads the old site's Blobs store directly, using that site's id and a Netlify personal access token
// (both set as environment variables on the Hub site, see docs/DRAWINGS.md), and copies every project's list
// entry, manifest, current drawings and archived revisions under the same keys.
//
// It never overwrites: anything the Hub already has is kept and counted as "skipped", so running it twice
// (or after someone has already started using the Hub copy) is safe. Saved comparisons are not copied; they
// belong to the old site's sign-ins, which do not exist in the Hub.
//
// A function can only run for a few seconds, so the copy is done in steps. Each step copies as many files as
// fit in about six seconds, saves its place, and the page calls again until it reports done.
import { getStore } from '@netlify/blobs';
import { HttpError } from './http.js';
import { readJSON, writeJSON, keys } from './store.js';
import { toArrayBuffer } from './http.js';

const STATE_KEY = 'import/state.json';
const LIST_KEY = 'import/keys.json';

export function importConfig() {
  const siteID = (process.env.DRAWINGS_IMPORT_SITE_ID || '').trim();
  const token = (process.env.DRAWINGS_IMPORT_TOKEN || '').trim();
  const name = (process.env.DRAWINGS_IMPORT_STORE || 'drawings-hub').trim();
  const edgeURL = (process.env.DRAWINGS_IMPORT_EDGE_URL || '').trim(); // only the automated tests set this
  return { siteID, token, name, edgeURL, configured: !!(siteID && token) };
}

function oldStore(cfg) {
  return getStore({
    name: cfg.name,
    siteID: cfg.siteID,
    token: cfg.token,
    consistency: 'strong',
    ...(cfg.edgeURL ? { edgeURL: cfg.edgeURL, uncachedEdgeURL: cfg.edgeURL } : {}),
  });
}

export async function importStatus(st) {
  const cfg = importConfig();
  return { configured: cfg.configured, state: await readJSON(st, STATE_KEY, null) };
}

// Files first, then manifests, then the project list: if a copy is cut short, a project is never listed
// before its drawings are there.
const rank = (k) => (k === keys.projectsIndex() ? 2 : k.endsWith('/manifest.json') ? 1 : 0);

async function mergeProjectIndex(st, oldIdx) {
  const cur = await readJSON(st, keys.projectsIndex(), { projects: [] });
  const have = new Set((cur.projects || []).map((p) => p.id));
  let added = 0;
  for (const p of (oldIdx && oldIdx.projects) || []) {
    if (p && p.id && !have.has(p.id)) { cur.projects.push(p); have.add(p.id); added += 1; }
  }
  await writeJSON(st, keys.projectsIndex(), cur);
  return added;
}

export async function importStep(st, { restart = false, budgetMs = 6000 } = {}) {
  const cfg = importConfig();
  if (!cfg.configured) throw new HttpError(400, 'The import is not set up. Add DRAWINGS_IMPORT_SITE_ID and DRAWINGS_IMPORT_TOKEN to the Hub site first.');
  const old = oldStore(cfg);

  let state = restart ? null : await readJSON(st, STATE_KEY, null);
  if (state && state.done) return state;

  let list;
  if (!state) {
    let blobs;
    try { ({ blobs } = await old.list({ prefix: 'projects/' })); } catch (err) {
      throw new HttpError(502, `Could not read the old site's storage (${err.message || 'connection failed'}). Check the site id and token.`);
    }
    list = blobs.map((b) => b.key).filter((k) => !k.includes('/tmp/')).sort((a, b) => rank(a) - rank(b) || a.localeCompare(b));
    await writeJSON(st, LIST_KEY, list);
    state = { startedAt: new Date().toISOString(), total: list.length, cursor: 0, copied: 0, skipped: 0, bytes: 0, projectsAdded: 0, failed: [], done: false };
  } else {
    list = await readJSON(st, LIST_KEY, []);
  }

  const budget = Math.min(8000, Math.max(1, Number(budgetMs) || 6000));
  const started = Date.now();
  while (state.cursor < list.length && Date.now() - started < budget) {
    const key = list[state.cursor];
    try {
      if (key === keys.projectsIndex()) {
        const oldIdx = await old.get(key, { type: 'json' });
        state.projectsAdded += await mergeProjectIndex(st, oldIdx);
        state.copied += 1;
      } else if (await st.getMetadata(key)) {
        state.skipped += 1;
      } else {
        const buf = await old.get(key, { type: 'arrayBuffer' });
        if (!buf) throw new Error('not found in the old site');
        await st.set(key, buf instanceof ArrayBuffer ? buf : toArrayBuffer(Buffer.from(buf)));
        state.copied += 1;
        state.bytes += buf.byteLength;
      }
    } catch (err) {
      state.failed.push({ key, error: String(err.message || err).slice(0, 160) });
    }
    state.cursor += 1;
  }
  if (state.cursor >= list.length) { state.done = true; state.finishedAt = new Date().toISOString(); }
  await writeJSON(st, STATE_KEY, state);
  return state;
}
