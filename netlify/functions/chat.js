import { hubStore } from './lib/store.js';
import { jsonResponse } from './lib/auth.js';
import { getFreshSession } from './lib/users.js';
import { MAX_MESSAGE_CHARS } from '../../shared/assistant.js';
import { isRealDate } from './lib/work.js';
import {
  MAX_STEPS, TOOLS, buildSystemPrompt, callModel, chatSettings, cleanBlocks, countMessage, displayChat,
  explainModelError, loadAssistantConfig, loadChats, loadProjectsList, newChat, newYorkToday, runTool,
  saveChats, toModelMessages, trimStored,
} from './lib/assistant.js';

// The Hub assistant. Each request does ONE step: one call to the model, plus running any tool
// it asks for. If the model asked for tools, the answer says done:false and the page simply
// calls again with { continue: true }. Keeping each request short is what lets this fit inside
// the time Netlify allows one function call (10 seconds unless raised).
//
//   GET    /api/chat            the person's saved chats (newest first), no messages
//   GET    /api/chat?id=...     one chat with its messages
//   POST   /api/chat            { id?, message, today? } to send, or { id, continue: true } to carry on / retry
//   DELETE /api/chat            { id }
//
// Everything is scoped to the signed-in account. There is deliberately no way to read anyone else's chats.

const NOT_CONFIGURED = 'The assistant is not switched on yet. An administrator needs to add the ANTHROPIC_API_KEY setting in Netlify and redeploy.';

const isPlainUser = (m) => m.role === 'user' && (typeof m.content === 'string' || (Array.isArray(m.content) && m.content.every((b) => b.type === 'text')));

function titleFrom(text) {
  const t = text.replace(/\s+/g, ' ').trim();
  return t.length > 60 ? `${t.slice(0, 57)}…` : t;
}

export default async (req) => {
  const store = hubStore();
  const session = await getFreshSession(req, store);
  if (!session) return jsonResponse({ error: 'Sign in required' }, { status: 401 });
  if (session.role === 'viewer') return jsonResponse({ error: 'The assistant is for staff accounts, not viewer accounts.' }, { status: 403 });
  const me = session.username;
  const settings = chatSettings();

  if (req.method === 'GET') {
    const chats = await loadChats(store, me);
    const id = new URL(req.url).searchParams.get('id');
    if (id) {
      const chat = chats.find((c) => c.id === id);
      if (!chat) return jsonResponse({ error: 'Chat not found' }, { status: 404 });
      return jsonResponse({ chat: displayChat(chat) });
    }
    const list = [...chats].sort((a, b) => String(b.updatedAt).localeCompare(String(a.updatedAt)));
    return jsonResponse({ configured: settings.keyConfigured, conversations: list.map((c) => displayChat(c, { withMessages: false })) });
  }

  if (req.method === 'DELETE') {
    const body = await req.json().catch(() => ({}));
    const chats = await loadChats(store, me);
    if (!chats.some((c) => c.id === body.id)) return jsonResponse({ error: 'Chat not found' }, { status: 404 });
    await saveChats(store, me, chats.filter((c) => c.id !== body.id));
    return jsonResponse({ ok: true });
  }

  if (req.method !== 'POST') return jsonResponse({ error: 'Method not allowed' }, { status: 405 });

  if (!settings.keyConfigured) return jsonResponse({ error: NOT_CONFIGURED, code: 'not_configured' }, { status: 503 });

  const body = await req.json().catch(() => ({}));
  const chats = await loadChats(store, me);
  let chat = body.id ? chats.find((c) => c.id === body.id) : null;
  if (body.id && !chat) return jsonResponse({ error: 'Chat not found' }, { status: 404 });
  if (chat && (chat.source || 'hub') !== 'hub') return jsonResponse({ error: 'That chat came from another app and is read-only here.' }, { status: 400 });

  const now = new Date().toISOString();
  const text = typeof body.message === 'string' ? body.message.trim() : '';

  if (text) {
    if (text.length > MAX_MESSAGE_CHARS) return jsonResponse({ error: `Messages can be up to ${MAX_MESSAGE_CHARS} characters.` }, { status: 400 });
    const usage = await countMessage(store, me);
    if (!usage.allowed) {
      return jsonResponse({ error: `You have reached today's limit of ${usage.limit} assistant messages. It resets at midnight Eastern time.`, code: 'limit' }, { status: 429 });
    }
    if (!chat) { chat = newChat('hub', titleFrom(text)); chats.push(chat); }
    chat.messages.push({ role: 'user', content: text, at: now });
  } else if (body.continue) {
    const last = chat && chat.messages[chat.messages.length - 1];
    if (!last || last.role !== 'user') return jsonResponse({ error: 'Nothing to continue' }, { status: 400 });
  } else {
    return jsonResponse({ error: 'A message is required' }, { status: 400 });
  }
  chat.updatedAt = now;
  await saveChats(store, me, chats); // the person's message is kept even if the model call fails, so Retry works

  const today = isRealDate(body.today) ? body.today : newYorkToday();
  const config = await loadAssistantConfig(store);
  const system = await buildSystemPrompt({ store, session, config, today });

  // How many model calls this message has used so far. At the limit the model must answer in words.
  let lastPlain = -1;
  chat.messages.forEach((m, i) => { if (isPlainUser(m)) lastPlain = i; });
  const stepsSoFar = chat.messages.slice(lastPlain + 1).filter((m) => m.role === 'assistant').length;
  const noTools = stepsSoFar >= MAX_STEPS;

  const result = await callModel({ system, messages: toModelMessages(chat.messages), tools: TOOLS, noTools });
  if (!result.ok) {
    const e = explainModelError(result.status, result.message);
    return jsonResponse({ error: e.message, retry: true, chat: displayChat(chat) }, { status: e.http });
  }

  const { content, stop_reason: stop } = result.data;
  const wantsTools = stop === 'tool_use' && !noTools;
  let blocks = cleanBlocks(content);
  if (!wantsTools) blocks = blocks.filter((b) => b.type === 'text');
  if (!blocks.length) blocks = [{ type: 'text', text: stop === 'max_tokens' ? 'That reply got cut off. Try asking again, a bit more simply.' : 'Done.' }];

  const reply = { role: 'assistant', content: blocks, at: new Date().toISOString(), actions: [] };
  let changed = false;
  const calls = blocks.filter((b) => b.type === 'tool_use');

  chat.messages.push(reply);
  if (wantsTools && calls.length) {
    const projects = await loadProjectsList(store);
    const results = [];
    for (const call of calls) {
      const r = await runTool(call.name, call.input, { store, username: me, projects, today });
      if (r.label) reply.actions.push({ label: r.label, ok: !r.isError });
      else if (r.isError) reply.actions.push({ label: 'That change did not go through', ok: false });
      if (r.changed) changed = true;
      results.push({ type: 'tool_result', tool_use_id: call.id, content: r.content, ...(r.isError ? { is_error: true } : {}) });
    }
    chat.messages.push({ role: 'user', content: results, at: new Date().toISOString() });
  }

  chat.messages = trimStored(chat.messages);
  chat.updatedAt = new Date().toISOString();
  await saveChats(store, me, chats);
  return jsonResponse({ done: !(wantsTools && calls.length), changed, chat: displayChat(chat) });
};

export const config = { path: '/api/chat' };
