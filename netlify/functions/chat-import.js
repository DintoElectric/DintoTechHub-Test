import crypto from 'node:crypto';
import { hubStore } from './lib/store.js';
import { jsonResponse } from './lib/auth.js';
import { findUser, isRootAdmin, loadUsers } from './lib/users.js';
import { loadChats, newChat, saveChats } from './lib/assistant.js';

// How another Dinto app sends one of its chats to the Hub, so the Hub assistant can find it
// and the person can read it under Assistant. App-to-app only: the caller proves itself with a
// shared secret (CHAT_IMPORT_KEY, set to the same value on the Hub and on the app) and names the
// person the chat belongs to. See docs/ASSISTANT.md for a copy-and-paste example.
//
//   POST /api/chat/import
//   Authorization: Bearer <CHAT_IMPORT_KEY>
//   { username, source: "tally", externalId: "abc123", title: "Wall type review",
//     messages: [{ role: "user" | "assistant", text: "...", at?: ISO date }] }
//
// Sending the same source + externalId again replaces that chat, so an app can re-send it as it grows.

const SOURCE_RE = /^[a-z0-9][a-z0-9-]{1,29}$/;

const digest = (s) => crypto.createHash('sha256').update(String(s)).digest();

// People are held as "jdinto" in one app and "jdinto@company.com" in another. The part before the @ is the same, so
// when there is no exact match, the person is the one account whose part before the @ matches. If two accounts
// match that way it is not guessed: the chat is refused with a message saying so.
const beforeAt = (s) => String(s || '').trim().toLowerCase().split('@')[0];

export default async (req) => {
  if (req.method !== 'POST') return jsonResponse({ error: 'Method not allowed' }, { status: 405 });
  const key = process.env.CHAT_IMPORT_KEY;
  if (!key) return jsonResponse({ error: 'Chat import is not switched on. Set CHAT_IMPORT_KEY in Netlify.' }, { status: 503 });

  const given = (req.headers.get('authorization') || '').replace(/^Bearer\s+/i, '');
  if (!given || !crypto.timingSafeEqual(digest(given), digest(key))) return jsonResponse({ error: 'Not authorized' }, { status: 401 });

  const body = await req.json().catch(() => ({}));
  const store = hubStore();

  const username = String(body.username || '').trim();
  let owner = '';
  let role = '';
  let ambiguous = false;
  if (username && isRootAdmin(username)) { owner = process.env.ADMIN_USERNAME; role = 'admin'; }
  else {
    const users = await loadUsers(store);
    const u = findUser(users, username);
    if (u) { owner = u.username; role = u.role; }
    else if (username) {
      const want = beforeAt(username);
      const root = process.env.ADMIN_USERNAME;
      const near = users.filter((x) => beforeAt(x.username) === want).map((x) => ({ username: x.username, role: x.role }));
      if (root && beforeAt(root) === want) near.push({ username: root, role: 'admin' });
      if (want && near.length === 1) { owner = near[0].username; role = near[0].role; }
      else if (near.length > 1) ambiguous = true;
    }
  }
  if (!owner) return jsonResponse({ error: ambiguous ? 'Unknown username (more than one Hub account matches it)' : 'Unknown username' }, { status: 404 });
  if (role === 'viewer') return jsonResponse({ error: 'Viewer accounts do not use the assistant' }, { status: 403 });

  const source = String(body.source || '').trim().toLowerCase();
  if (!SOURCE_RE.test(source) || source === 'hub') return jsonResponse({ error: 'source must be a short app name like "tally" (letters, numbers, dashes)' }, { status: 400 });
  const externalId = String(body.externalId || '').trim().slice(0, 120);
  if (!externalId) return jsonResponse({ error: 'externalId is required' }, { status: 400 });
  if (!Array.isArray(body.messages) || !body.messages.length || body.messages.length > 200) {
    return jsonResponse({ error: 'messages must be a list of 1 to 200 messages' }, { status: 400 });
  }

  const now = new Date().toISOString();
  const messages = [];
  for (const m of body.messages) {
    const text = typeof m?.text === 'string' ? m.text.trim().slice(0, 8000) : '';
    if (!text || (m.role !== 'user' && m.role !== 'assistant')) continue;
    const at = typeof m.at === 'string' && !Number.isNaN(Date.parse(m.at)) ? new Date(m.at).toISOString() : now;
    messages.push({ role: m.role, content: text, at });
  }
  if (!messages.length) return jsonResponse({ error: 'No usable messages (each needs a role and some text)' }, { status: 400 });

  const chats = await loadChats(store, owner);
  let chat = chats.find((c) => c.source === source && c.externalId === externalId);
  if (!chat) { chat = newChat(source); chat.externalId = externalId; chats.push(chat); }
  chat.title = String(body.title || '').trim().slice(0, 80) || `Chat from ${source}`;
  chat.messages = messages;
  chat.updatedAt = now;
  await saveChats(store, owner, chats);
  return jsonResponse({ ok: true, id: chat.id });
};

export const config = { path: '/api/chat/import' };
