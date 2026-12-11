import crypto from 'node:crypto';
import { hubStore } from './lib/store.js';
import { jsonResponse } from './lib/auth.js';
import { findOwner } from './lib/owner.js';
import { SOURCE_RE, removeDocument, saveSlice, validExternalId } from './lib/memory.js';

// How another Dinto app puts a document the person uploaded into that person's Hub memory. The Assistant finds it again
// only when the person asks about it. App-to-app only: the caller proves itself with the same shared secret as chat
// import (CHAT_IMPORT_KEY) and names the person the document belongs to. Only text is stored, never the file.
//
//   POST /api/memory/import
//   Authorization: Bearer <CHAT_IMPORT_KEY>
//   { username, source: "spec-search", externalId: "ab12cd34", title, kind?: "project" | "other" | "submittal" | "contract",
//     project?, filename?, uploadedAt?, part?: 0, final?: true,
//     pages: [{ p: 1, text: "..." }] }
//
// A short document goes in one request: part 0 with final true. A long one goes in several, part 0, 1, 2 ... with
// final true on the last. Part 0 replaces anything stored for the same source and externalId.
//
//   DELETE /api/memory/import
//   { username, source, externalId }       removes it
//
// See docs/ASSISTANT.md.

const digest = (s) => crypto.createHash('sha256').update(String(s)).digest();

export default async (req) => {
  if (req.method !== 'POST' && req.method !== 'DELETE') return jsonResponse({ error: 'Method not allowed' }, { status: 405 });
  const key = process.env.CHAT_IMPORT_KEY;
  if (!key) return jsonResponse({ error: 'Import is not switched on. Set CHAT_IMPORT_KEY in Netlify.' }, { status: 503 });
  const given = (req.headers.get('authorization') || '').replace(/^Bearer\s+/i, '');
  if (!given || !crypto.timingSafeEqual(digest(given), digest(key))) return jsonResponse({ error: 'Not authorized' }, { status: 401 });

  const body = await req.json().catch(() => ({}));
  const store = hubStore();

  const { owner, role, ambiguous } = await findOwner(store, body.username);
  if (!owner) return jsonResponse({ error: ambiguous ? 'Unknown username (more than one Hub account matches it)' : 'Unknown username' }, { status: 404 });
  if (role === 'viewer') return jsonResponse({ error: 'Viewer accounts do not use the assistant' }, { status: 403 });

  const source = String(body.source || '').trim().toLowerCase();
  if (!SOURCE_RE.test(source) || source === 'hub') return jsonResponse({ error: 'source must be a short app name like "spec-search" (letters, numbers, dashes)' }, { status: 400 });
  const externalId = String(body.externalId || '').trim();
  if (!validExternalId(externalId)) return jsonResponse({ error: 'externalId is required (letters, numbers, dots, dashes, underscores; up to 80)' }, { status: 400 });

  if (req.method === 'DELETE') {
    const removed = await removeDocument(store, owner, source, externalId);
    return jsonResponse({ ok: true, removed });
  }

  const out = await saveSlice(store, owner, {
    source, externalId,
    part: body.part === undefined ? 0 : body.part,
    final: body.final === true,
    pages: body.pages,
    title: typeof body.title === 'string' ? body.title : undefined,
    kind: typeof body.kind === 'string' ? body.kind : undefined,
    project: typeof body.project === 'string' ? body.project : undefined,
    filename: typeof body.filename === 'string' ? body.filename : undefined,
    uploadedAt: typeof body.uploadedAt === 'string' ? body.uploadedAt : undefined,
  });
  if (out.error) return jsonResponse({ error: out.error }, { status: out.status || 400 });
  return jsonResponse(out);
};

export const config = { path: '/api/memory/import' };
