import React, { useEffect, useState } from 'react';
import { api } from '../../api.js';

// Admin > Assistant: whether the chat is switched on, a connection test, and the instructions
// the assistant is given. The API key itself is never shown here; it lives only in Netlify.
export default function AdminAssistant() {
  const [data, setData] = useState(null);
  const [general, setGeneral] = useState('');
  const [profiles, setProfiles] = useState({});
  const [error, setError] = useState('');
  const [saved, setSaved] = useState(false);
  const [test, setTest] = useState(null);
  const [testing, setTesting] = useState(false);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    api.get('/api/assistant-config').then((d) => {
      setData(d);
      setGeneral(d.config.general);
      setProfiles(d.config.profiles);
    }).catch((err) => setError(err.message));
  }, []);

  const runTest = async () => {
    setTesting(true); setTest(null);
    try { setTest(await api.post('/api/assistant-config', { action: 'test' })); } catch (err) { setTest({ ok: false, message: err.message }); }
    setTesting(false);
  };

  const save = async (e) => {
    e.preventDefault();
    setSaving(true); setError(''); setSaved(false);
    try {
      await api.put('/api/assistant-config', { general, profiles });
      setSaved(true);
    } catch (err) { setError(err.message); }
    setSaving(false);
  };

  if (!data) return error ? <div className="notice error" role="alert">{error}</div> : <p className="muted">Loading…</p>;
  const { settings, defaults } = data;

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 20, maxWidth: 860 }}>
      <section className="card">
        <div className="card-head"><h2>Status</h2></div>
        <dl className="status-grid">
          <dt>API key</dt>
          <dd>{settings.keyConfigured ? <span className="tag live">Found</span> : <span className="tag restricted">Missing</span>}<span className="tiny muted"> ANTHROPIC_API_KEY in Netlify</span></dd>
          <dt>Model</dt>
          <dd>{settings.model}<span className="tiny muted"> set with CHAT_MODEL (default claude-haiku-5-5)</span></dd>
          <dt>Daily limit</dt>
          <dd>{settings.dailyLimit} messages per person per day<span className="tiny muted"> set with CHAT_DAILY_LIMIT</span></dd>
          <dt>Chats from other apps</dt>
          <dd>{settings.importEnabled ? <span className="tag live">On</span> : <span className="tag planned">Off</span>}<span className="tiny muted"> turned on by CHAT_IMPORT_KEY</span></dd>
        </dl>
        <div className="btn-row" style={{ marginTop: 14 }}>
          <button type="button" className="btn" onClick={runTest} disabled={testing}>{testing ? 'Testing…' : 'Test the connection'}</button>
          <span className="tiny muted">Sends one tiny message to confirm the key and model work.</span>
        </div>
        {test && <div className={`notice ${test.ok ? '' : 'error'}`} style={{ marginTop: 12 }} role="status">{test.ok ? `Working. The assistant answered using ${test.model}.` : test.message}</div>}
        <p className="tiny muted" style={{ marginTop: 12 }}>
          Changes to these Netlify settings take effect after a redeploy. Each assistant message uses a small amount of your Anthropic credit; the daily limit keeps that predictable.
          People can only read their own chats. The Hub gives administrators no way to open anyone else's conversations.
        </p>
      </section>

      <form className="panel-form" onSubmit={save}>
        <div>
          <h3>What the assistant is told</h3>
          <p className="small muted" style={{ marginTop: 4 }}>
            The general text goes to everyone. Each profile adds its own guidance, based on the profile you give an account under Users.
            The assistant is also given today's date, the person's active projects, and the tools they can open.
          </p>
        </div>

        <label className="field">
          <span>General instructions</span>
          <textarea className="textarea" rows={6} value={general} onChange={(e) => { setGeneral(e.target.value); setSaved(false); }} />
          <button type="button" className="btn small" style={{ alignSelf: 'flex-start' }} onClick={() => { setGeneral(defaults.general); setSaved(false); }}>Reset to default</button>
        </label>

        {data.profiles.map((name) => (
          <label key={name} className="field">
            <span>{name}</span>
            <textarea className="textarea" rows={4} value={profiles[name] || ''} onChange={(e) => { setProfiles({ ...profiles, [name]: e.target.value }); setSaved(false); }} />
            {defaults.profiles[name] !== undefined && (
              <button type="button" className="btn small" style={{ alignSelf: 'flex-start' }} onClick={() => { setProfiles({ ...profiles, [name]: defaults.profiles[name] }); setSaved(false); }}>Reset to default</button>
            )}
          </label>
        ))}

        {error && <div className="notice error" role="alert">{error}</div>}
        <div className="btn-row">
          <button type="submit" className="btn solid" disabled={saving || !general.trim()}>{saving ? 'Saving…' : 'Save instructions'}</button>
          {saved && <span className="small" style={{ color: 'var(--live-fg)' }} role="status">Saved. New messages use these instructions.</span>}
        </div>
      </form>
    </div>
  );
}
