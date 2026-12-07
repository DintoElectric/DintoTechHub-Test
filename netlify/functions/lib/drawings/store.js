// Where Drawings keeps its data: a Netlify Blobs store of its own (not the Hub's main store), because it
// holds large files. Strong consistency, so a read right after a write always sees the write.
import { getStore } from '@netlify/blobs';
import { HttpError } from './http.js';

export const drawingsStore = () => getStore({ name: 'dinto-drawings', consistency: 'strong' });

// ---- safe keys ---------------------------------------------------------------------------
const PROJECT_ID_RE = /^[a-z0-9][a-z0-9-]{0,63}$/;
const SHEET_KEY_RE = /^[A-Z0-9][A-Z0-9.\-]{0,31}$/;
const UPLOAD_ID_RE = /^[a-z0-9]{8,64}$/;

export function safeProjectId(id) {
  const s = String(id || '').toLowerCase();
  if (!PROJECT_ID_RE.test(s)) throw new HttpError(400, 'Bad project id.');
  return s;
}
export function safeSheet(sheet) {
  const s = String(sheet || '').toUpperCase();
  if (!SHEET_KEY_RE.test(s)) throw new HttpError(400, `Bad sheet number: ${sheet}`);
  return s;
}
export function safeRev(rev) {
  const n = parseInt(rev, 10);
  if (!Number.isInteger(n) || n < 1 || n > 999) throw new HttpError(400, 'Bad revision.');
  return n;
}
export function safeUploadId(id) {
  const s = String(id || '').toLowerCase();
  if (!UPLOAD_ID_RE.test(s)) throw new HttpError(400, 'Bad upload id.');
  return s;
}
export function safeIndex(i) {
  const n = parseInt(i, 10);
  if (!Number.isInteger(n) || n < 0 || n > 4095) throw new HttpError(400, 'Bad chunk index.');
  return n;
}

// The same layout the standalone Drawing Viewer used, so its data can be copied across key for key.
export const keys = {
  projectsIndex: () => 'projects/index.json',
  manifest: (pid) => `projects/${safeProjectId(pid)}/manifest.json`,
  file: (pid, sheet, rev) => `projects/${safeProjectId(pid)}/files/${safeSheet(sheet)}_Rev${safeRev(rev)}.pdf`,
  archiveFile: (pid, sheet, rev) => `projects/${safeProjectId(pid)}/files/archive/${safeSheet(sheet)}_Rev${safeRev(rev)}.pdf`,
  tmpChunk: (pid, uploadId, i) => `projects/${safeProjectId(pid)}/tmp/${safeUploadId(uploadId)}/${safeIndex(i)}`,
};

export async function readJSON(st, key, fallback) {
  const v = await st.get(key, { type: 'json' });
  return v == null ? fallback : v;
}
export const writeJSON = (st, key, obj) => st.setJSON(key, obj);

export function slugify(name) {
  return String(name || '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48) || 'project';
}
