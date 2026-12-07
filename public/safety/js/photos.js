// Photo handling for the field: resize on the phone, upload, and an offline outbox so a
// capture made with no signal is kept on the device and sent when the connection returns.
import { api } from './api.js';

const loadBitmap = async (file) => {
  if (window.createImageBitmap) {
    try { return await createImageBitmap(file, { imageOrientation: 'from-image' }); } catch { /* fall back */ }
  }
  const url = URL.createObjectURL(file);
  try {
    return await new Promise((resolve, reject) => {
      const img = new Image();
      img.onload = () => resolve(img);
      img.onerror = reject;
      img.src = url;
    });
  } finally { URL.revokeObjectURL(url); }
};

function scale(img, max, quality) {
  const w = img.width || img.naturalWidth;
  const h = img.height || img.naturalHeight;
  const k = Math.min(1, max / Math.max(w, h));
  const c = document.createElement('canvas');
  c.width = Math.round(w * k);
  c.height = Math.round(h * k);
  const ctx = c.getContext('2d');
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, c.width, c.height);
  ctx.drawImage(img, 0, 0, c.width, c.height);
  return new Promise((resolve) => c.toBlob(resolve, 'image/jpeg', quality));
}

// Returns { full, thumb, name } ready to upload. Non-images pass through untouched.
export async function processFile(file) {
  if (!file.type.startsWith('image/')) return { full: file, thumb: null, name: file.name, caption: '' };
  const img = await loadBitmap(file);
  const [full, thumb] = [await scale(img, 1600, 0.82), await scale(img, 800, 0.72)];
  const base = (file.name || 'photo').replace(/\.[^.]+$/, '') || 'photo';
  return { full, thumb, name: `${base}.jpg`, caption: '' };
}

export async function uploadFile(recordId, item) {
  const fd = new FormData();
  fd.append('file', item.full, item.name);
  if (item.thumb) fd.append('thumb', item.thumb, 'thumb.jpg');
  fd.append('name', item.name);
  fd.append('caption', item.caption || '');
  return api(`/records/${recordId}/files`, { method: 'POST', form: fd });
}

// ---------- outbox (IndexedDB) ----------
const DB = 'dinto-safety';
const STORE = 'outbox';
const openDb = () => new Promise((resolve, reject) => {
  const req = indexedDB.open(DB, 1);
  req.onupgradeneeded = () => req.result.createObjectStore(STORE, { keyPath: 'id', autoIncrement: true });
  req.onsuccess = () => resolve(req.result);
  req.onerror = () => reject(req.error);
});
const run = async (mode, fn) => {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE, mode);
    const out = fn(tx.objectStore(STORE));
    tx.oncomplete = () => resolve(out?.result);
    tx.onerror = () => reject(tx.error);
  });
};
export const outboxAll = () => run('readonly', (s) => s.getAll()).catch(() => []);
const outboxPut = (item) => run('readwrite', (s) => s.put(item));
const outboxDelete = (id) => run('readwrite', (s) => s.delete(id));
export const outboxCount = async () => (await outboxAll()).length;

async function send(item, persist) {
  if (!item.recordId) {
    const rec = await api('/records', { method: 'POST', body: item.record });
    item.recordId = rec.id;
    await persist?.(item);
  }
  while (item.photos.length) {
    await uploadFile(item.recordId, item.photos[0]);
    item.photos.shift();
    await persist?.(item);
  }
  return item.recordId;
}

// Save a quick capture; if the connection is down, keep it on the phone for later.
export async function saveCapture(record, photos) {
  const item = { record, photos: [...photos], createdAt: Date.now() };
  try {
    const recordId = await send(item);
    return { queued: false, recordId };
  } catch (err) {
    if (!err.offline) throw err;
    await outboxPut(item);
    return { queued: true };
  }
}

let flushing = false;
export async function flushOutbox() {
  if (flushing) return 0;
  flushing = true;
  let sent = 0;
  try {
    for (const item of await outboxAll()) {
      try {
        await send(item, outboxPut);
        await outboxDelete(item.id);
        sent += 1;
      } catch (err) {
        if (err.offline) break;
        console.error('Outbox item failed', err);
      }
    }
  } finally { flushing = false; }
  return sent;
}
