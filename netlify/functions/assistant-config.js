import { hubStore } from './lib/store.js';
import { jsonResponse } from './lib/auth.js';
import { getFreshSession } from './lib/users.js';
import { DEFAULT_GENERAL, DEFAULT_PROFILE_GUIDES } from '../../shared/assistant.js';
import { PROFILES } from '../../shared/catalog.js';
import { callModel, chatSettings, explainModelError, loadAssistantConfig, saveAssistantConfig } from './lib/assistant.js';

// Admin only: what the assistant is told for each profile, whether the API key is present,
// and a one-click test that the key and model name actually work.

export default async (req) => {
  const store = hubStore();
  const session = await getFreshSession(req, store);
  if (!session || session.role !== 'admin') return jsonResponse({ error: 'Admin login required' }, { status: 403 });

  if (req.method === 'GET') {
    return jsonResponse({
      config: await loadAssistantConfig(store),
      defaults: { general: DEFAULT_GENERAL, profiles: DEFAULT_PROFILE_GUIDES },
      profiles: ['Administrator', ...PROFILES.filter((p) => p !== 'Viewer')],
      settings: chatSettings(),
    });
  }

  if (req.method === 'PUT') {
    const body = await req.json().catch(() => ({}));
    if (typeof body.general !== 'string' || !body.general.trim()) return jsonResponse({ error: 'The general instructions cannot be empty' }, { status: 400 });
    await saveAssistantConfig(store, { general: body.general, profiles: body.profiles || {} });
    return jsonResponse({ config: await loadAssistantConfig(store) });
  }

  if (req.method === 'POST') {
    const settings = chatSettings();
    if (!settings.keyConfigured) return jsonResponse({ ok: false, message: 'ANTHROPIC_API_KEY is not set on this site. Add it in Netlify (Site configuration, Environment variables) and redeploy.' });
    const r = await callModel({ system: 'Reply with the single word OK.', messages: [{ role: 'user', content: 'ping' }], maxTokens: 16 });
    if (!r.ok) return jsonResponse({ ok: false, message: explainModelError(r.status, r.message).message });
    return jsonResponse({ ok: true, model: settings.model });
  }

  return jsonResponse({ error: 'Method not allowed' }, { status: 405 });
};

export const config = { path: '/api/assistant-config' };
