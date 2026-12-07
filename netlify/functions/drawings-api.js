// Drawings module API. One function, many routes. Every route is behind the Hub sign-in and the Drawings
// access check (see lib/drawings/auth.js). The route names are the standalone Drawing Viewer's function
// names, so its pages needed almost no change.
// Address: /api/m/drawings/<route>  (for example /api/m/drawings/list-projects)
import { hubStore } from './lib/store.js';
import { authenticate, requireAdmin } from './lib/drawings/auth.js';
import { HttpError, json, binary, readJson, handleError, toArrayBuffer } from './lib/drawings/http.js';
import {
  drawingsStore, keys, readJSON, writeJSON, slugify,
  safeProjectId, safeSheet, safeRev, safeUploadId, safeIndex,
} from './lib/drawings/store.js';
import { compareStore } from './lib/drawings/compare.js';
import { importConfig, importStatus, importStep } from './lib/drawings/import.js';

export const config = { path: '/api/m/drawings/*' };

const DL_CHUNK = 3 * 1024 * 1024;

export default async (req) => {
  try {
    const user = await authenticate(req);
    const url = new URL(req.url);
    const route = url.pathname.replace(/^\/api\/m\/drawings\/?/, '').split('/').filter(Boolean)[0] || '';
    return await dispatch(req, url, route, user);
  } catch (err) {
    return handleError(err);
  }
};

async function dispatch(req, url, route, user) {
  const q = Object.fromEntries(url.searchParams);
  const m = req.method;
  const st = drawingsStore();
  const need = (method) => { if (m !== method) throw new HttpError(405, `${method} only.`); };

  switch (route) {
    case 'whoami':
      return json({ username: user.username, name: user.username, admin: user.admin, importConfigured: user.admin ? importConfig().configured : undefined });
    case 'list-projects': return listProjects(st);
    case 'create-project': need('POST'); requireAdmin(user); return createProject(st, await readJson(req));
    case 'get-manifest': return getManifest(st, q);
    case 'get-drawing': return getDrawing(st, q);
    case 'update-drawing': need('POST'); requireAdmin(user); return updateDrawing(st, await readJson(req));
    case 'upload-chunk': need('POST'); requireAdmin(user); return uploadChunk(st, await readJson(req));
    case 'publish-revisions': need('POST'); requireAdmin(user); return publishRevisions(st, await readJson(req));
    case 'sync-projects': need('POST'); requireAdmin(user); return syncProjects(st, await readJson(req));
    case 'compare-store': return compareStore({ st, user, method: m, q, readBody: () => readJson(req) });
    case 'import-status': requireAdmin(user); return json(await importStatus(st));
    case 'import-step': need('POST'); requireAdmin(user); return json(await importStep(st, await readJson(req)));
    default: throw new HttpError(404, 'Not found.');
  }
}

// ---------- projects ----------

async function listProjects(st) {
  const idx = await readJSON(st, keys.projectsIndex(), { projects: [] });
  idx.projects.sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || ''));
  return json(idx);
}

// A new project starts with an EMPTY manifest (no drawings until you upload).
async function createProject(st, body) {
  const name = String(body.name || '').trim().slice(0, 140);
  if (!name) throw new HttpError(400, 'Project name is required.');
  const discipline = String(body.discipline || 'Electrical').trim().slice(0, 60);
  const idx = await readJSON(st, keys.projectsIndex(), { projects: [] });
  const project = await addProject(st, idx, { name, discipline, hubRef: body.hubRef });
  return json({ ok: true, project });
}

async function addProject(st, idx, { name, discipline, hubRef }) {
  const base = slugify(name);
  let id = base; let n = 2;
  const taken = new Set(idx.projects.map((p) => p.id));
  while (taken.has(id)) id = `${base}-${n++}`;
  const now = new Date().toISOString();
  const project = { id, name, discipline, createdAt: now, ...(hubRef ? { hubRef: String(hubRef).slice(0, 80) } : {}) };
  idx.projects.push(project);
  await writeJSON(st, keys.projectsIndex(), idx);
  await writeJSON(st, keys.manifest(id), { project: { id, name, discipline, syncedAt: now }, drawings: {} });
  return project;
}

// Links the Hub's projects to Drawings projects, so a drawing set opens from its Hub project. A Drawings
// project made by hand is linked when its name is the Hub project's name or contains its job number;
// a Hub project with no match gets a new, empty Drawings project. Body { hubProject: id } does just one.
async function syncProjects(st, body) {
  const hub = (await hubStore().get('projects', { type: 'json' })) || [];
  const only = body.hubProject ? String(body.hubProject) : '';
  const idx = await readJSON(st, keys.projectsIndex(), { projects: [] });
  let added = 0; let linked = 0;
  const norm = (s) => String(s || '').trim().toLowerCase();
  for (const hp of hub) {
    const ref = String(hp.id || '');
    const name = String(hp.name || '').trim();
    if (!ref || !name || (only && ref !== only)) continue;
    if (idx.projects.some((p) => p.hubRef === ref)) continue;
    const job = norm(hp.job);
    const match = idx.projects.find((p) => !p.hubRef && (norm(p.name) === norm(name) || (job.length >= 3 && norm(p.name).includes(job))));
    if (match) { match.hubRef = ref; linked += 1; continue; }
    if (hp.status === 'archived') continue;
    await addProject(st, idx, { name: hp.job ? `${name} - ${hp.job}` : name, discipline: 'Electrical', hubRef: ref });
    added += 1;
  }
  await writeJSON(st, keys.projectsIndex(), idx);
  return json({ added, linked, total: hub.length });
}

async function getManifest(st, q) {
  const pid = safeProjectId(q.project);
  const manifest = await readJSON(st, keys.manifest(pid), null);
  if (!manifest) throw new HttpError(404, 'Project not found.');
  return json(manifest);
}

// ---------- drawings ----------

// Large sheets can't fit one function response (~6MB cap), so a file is served in pieces: ?meta=1 returns
// { size, chunks } and ?chunk=i returns that slice as raw bytes. The viewer stitches them into one Blob.
async function getDrawing(st, q) {
  const pid = safeProjectId(q.project);
  const sheet = safeSheet(q.sheet);
  const rev = safeRev(q.rev);
  const key = q.archive === '1' ? keys.archiveFile(pid, sheet, rev) : keys.file(pid, sheet, rev);
  const buf = await st.get(key, { type: 'arrayBuffer' });
  if (!buf) throw new HttpError(404, 'Drawing not found.');
  const bytes = new Uint8Array(buf);
  const chunks = Math.max(1, Math.ceil(bytes.length / DL_CHUNK));
  if (q.meta === '1') return json({ size: bytes.length, chunks });
  const i = safeIndex(q.chunk == null ? 0 : q.chunk);
  if (i >= chunks) throw new HttpError(416, 'Chunk out of range.');
  return binary(bytes.subarray(i * DL_CHUNK, (i + 1) * DL_CHUNK));
}

// Edits a sheet's display name (title) in the manifest.
async function updateDrawing(st, b) {
  const pid = safeProjectId(b.project);
  const sheet = safeSheet(b.sheet);
  const manifest = await readJSON(st, keys.manifest(pid), null);
  if (!manifest || !manifest.drawings || !manifest.drawings[sheet]) throw new HttpError(404, 'Sheet not found.');
  const title = String(b.title == null ? manifest.drawings[sheet].title || '' : b.title).slice(0, 140).trim();
  manifest.drawings[sheet].title = title;
  manifest.project = manifest.project || {};
  manifest.project.syncedAt = new Date().toISOString();
  await writeJSON(st, keys.manifest(pid), manifest);
  return json({ ok: true, sheet, title });
}

// Stores one piece of a file under a temp key. The pieces are small enough to fit a function request;
// publish-revisions stitches them together.
async function uploadChunk(st, b) {
  const pid = safeProjectId(b.project);
  const uploadId = safeUploadId(b.uploadId);
  const index = safeIndex(b.index);
  if (!b.dataB64) throw new HttpError(400, 'Empty chunk.');
  const bytes = Buffer.from(b.dataB64, 'base64');
  await st.set(keys.tmpChunk(pid, uploadId, index), toArrayBuffer(bytes));
  return json({ ok: true, index, bytes: bytes.length });
}

// Each file references an uploadId + chunk count (previously sent to upload-chunk). This reads the chunks,
// joins them into the finished PDF, archives any superseded rev, writes the new file, updates the manifest,
// and clears the temp chunks.
async function publishRevisions(st, body) {
  const pid = safeProjectId(body.project);
  const manifest = await readJSON(st, keys.manifest(pid), null);
  if (!manifest) throw new HttpError(404, 'Project not found.');
  manifest.drawings = manifest.drawings || {};

  const files = Array.isArray(body.files) ? body.files : [];
  const publishable = files.filter((f) => f && f.sheet && f.uploadId && f.chunks && f.status !== 'new-manual');
  if (!publishable.length) throw new HttpError(400, 'Nothing to publish (each file needs a resolved sheet).');

  const issueDate = String(body.issueDate || new Date().toISOString().slice(0, 10)).slice(0, 10);
  const reason = String(body.reason || 'Revised').slice(0, 120);
  const note = body.note ? String(body.note).slice(0, 300) : null;
  const summary = [];

  for (const f of publishable) {
    const sheet = safeSheet(f.sheet);
    const uploadId = safeUploadId(f.uploadId);
    const chunks = parseInt(f.chunks, 10);
    if (!Number.isInteger(chunks) || chunks < 1 || chunks > 4096) throw new HttpError(400, 'Bad chunk count.');

    const parts = [];
    for (let i = 0; i < chunks; i++) {
      const part = await st.get(keys.tmpChunk(pid, uploadId, i), { type: 'arrayBuffer' });
      if (!part) throw new HttpError(400, `Missing chunk ${i} for ${sheet}: re-upload this file.`);
      parts.push(Buffer.from(part));
    }
    const bytes = Buffer.concat(parts);

    const entry = manifest.drawings[sheet] || { title: f.title || sheet, history: [] };
    const cur = entry.currentRev || 0;
    let newRev = parseInt(f.newRev, 10);
    if (!Number.isInteger(newRev) || newRev <= cur) newRev = cur + 1;
    newRev = safeRev(newRev);

    if (cur > 0 && entry.currentRev) {
      const oldBuf = await st.get(keys.file(pid, sheet, entry.currentRev), { type: 'arrayBuffer' }).catch(() => null);
      if (oldBuf) {
        await st.set(keys.archiveFile(pid, sheet, entry.currentRev), oldBuf);
        await st.delete(keys.file(pid, sheet, entry.currentRev));
        const prev = (entry.history || []).find((h) => h.rev === entry.currentRev);
        if (prev) prev.archived = true;
      }
    }

    await st.set(keys.file(pid, sheet, newRev), toArrayBuffer(bytes));

    entry.title = f.title || entry.title || sheet;
    entry.currentRev = newRev;
    entry.currentFile = `files/${sheet}_Rev${newRev}.pdf`;
    entry.issuedDate = issueDate;
    entry.status = 'issued';
    entry.note = note;
    entry.history = (entry.history || []).filter((h) => h.rev !== newRev);
    entry.history.push({ rev: newRev, date: issueDate, reason, archived: false });
    entry.history.sort((a, b) => a.rev - b.rev);
    manifest.drawings[sheet] = entry;
    summary.push(`${sheet} → Rev ${newRev}`);

    for (let i = 0; i < chunks; i++) { await st.delete(keys.tmpChunk(pid, uploadId, i)).catch(() => {}); }
  }

  manifest.project = manifest.project || {};
  manifest.project.syncedAt = new Date().toISOString();
  await writeJSON(st, keys.manifest(pid), manifest);
  return json({ ok: true, published: summary });
}
