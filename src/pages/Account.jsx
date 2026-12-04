import React, { useState } from 'react';
import { api } from '../api.js';
import { useAuth } from '../auth.jsx';
import { useTitle } from '../hooks.js';

export default function Account() {
  useTitle('Account');
  const { user } = useAuth();
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [again, setAgain] = useState('');
  const [msg, setMsg] = useState(null);
  const [busy, setBusy] = useState(false);

  const submit = async (e) => {
    e.preventDefault();
    if (next !== again) { setMsg({ error: true, text: 'The new passwords do not match.' }); return; }
    setBusy(true);
    try {
      await api.post('/api/account', { currentPassword: current, newPassword: next });
      setMsg({ text: 'Password changed.' });
      setCurrent(''); setNext(''); setAgain('');
    } catch (err) {
      setMsg({ error: true, text: err.message });
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="content">
      <div className="page-head">
        <div>
          <h1>Account</h1>
          <p>{user.username}{user.profile ? ` · ${user.profile} profile` : ''} · {user.role}</p>
        </div>
      </div>
      <form className="panel-form" style={{ maxWidth: 440 }} onSubmit={submit}>
        <h3>Change password</h3>
        <label className="field"><span>Current password</span><input className="input" type="password" autoComplete="current-password" value={current} onChange={(e) => setCurrent(e.target.value)} required /></label>
        <label className="field"><span>New password (at least 8 characters)</span><input className="input" type="password" autoComplete="new-password" value={next} onChange={(e) => setNext(e.target.value)} minLength={8} required /></label>
        <label className="field"><span>New password again</span><input className="input" type="password" autoComplete="new-password" value={again} onChange={(e) => setAgain(e.target.value)} minLength={8} required /></label>
        {msg && <div className={`notice${msg.error ? ' error' : ''}`} role="status">{msg.text}</div>}
        <div className="btn-row"><button type="submit" className="btn solid" disabled={busy}>Save password</button></div>
      </form>
    </div>
  );
}
