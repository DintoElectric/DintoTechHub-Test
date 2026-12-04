import React, { useCallback, useEffect, useState } from 'react';
import { api } from '../../api.js';
import { Icon } from '../../icons.jsx';
import { PROFILES, ROLES } from '../../../shared/catalog.js';
import { Loading } from '../../shell/parts.jsx';

const ROLE_LABEL = { admin: 'Admin', user: 'User', viewer: 'Viewer' };
const ROLE_HELP = {
  admin: 'Everything, including this Admin area.',
  user: 'All tools except Restricted ones. Sees projects.',
  viewer: 'Read-only view: Live and Beta tools, no Restricted ones.',
};

export default function AdminUsers() {
  const [state, setState] = useState(null);
  const [error, setError] = useState('');
  const [form, setForm] = useState({ username: '', password: '', role: 'user', profile: '' });
  const [pw, setPw] = useState(null); // { username, value }
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try { setState(await api.get('/api/users')); } catch (err) { setError(err.message); }
  }, []);
  useEffect(() => { load(); }, [load]);

  const run = async (fn) => {
    setBusy(true); setError('');
    try { const res = await fn(); setState(res); return true; } catch (err) { setError(err.message); return false; } finally { setBusy(false); }
  };

  const add = async (e) => {
    e.preventDefault();
    if (await run(() => api.post('/api/users', form))) setForm({ username: '', password: '', role: 'user', profile: '' });
  };
  const update = (username, changes) => run(() => api.put('/api/users', { username, ...changes }));
  const remove = (u) => {
    if (!window.confirm(`Delete the account "${u.username}"? They will be signed out of the Hub.`)) return;
    run(() => api.del('/api/users', { username: u.username }));
  };
  const resetPw = async (e) => {
    e.preventDefault();
    if (await run(() => api.put('/api/users', { username: pw.username, password: pw.value }))) setPw(null);
  };

  if (!state) return error ? <div className="notice error" role="alert">{error}</div> : <Loading />;

  return (
    <>
      <p className="small muted" style={{ maxWidth: 680 }}>
        These accounts sign in to the Hub. The administrator account set in the Netlify environment variables
        {state.rootAdmin ? ` (${state.rootAdmin})` : ''} always works and is not listed here.
      </p>
      {error && <div className="notice error" role="alert">{error}</div>}

      <div className="table-wrap">
        <table className="grid">
          <thead><tr><th>Username</th><th>Role</th><th>Profile</th><th>Created</th><th><span className="sr-only">Actions</span></th></tr></thead>
          <tbody>
            {state.users.length === 0 && <tr><td colSpan={5} className="muted">No accounts yet. Add one below.</td></tr>}
            {state.users.map((u) => (
              <tr key={u.username}>
                <td style={{ fontWeight: 600 }}>{u.username}</td>
                <td>
                  <label className="sr-only" htmlFor={`role-${u.username}`}>Role for {u.username}</label>
                  <select id={`role-${u.username}`} className="select" style={{ minHeight: 36, width: 120 }} value={u.role} disabled={busy} onChange={(e) => update(u.username, { role: e.target.value })}>
                    {ROLES.map((r) => <option key={r} value={r}>{ROLE_LABEL[r]}</option>)}
                  </select>
                </td>
                <td>
                  <label className="sr-only" htmlFor={`prof-${u.username}`}>Profile for {u.username}</label>
                  <input
                    id={`prof-${u.username}`}
                    className="input"
                    style={{ minHeight: 36, width: 180 }}
                    list="profile-list"
                    defaultValue={u.profile}
                    key={`${u.username}-${u.profile}`}
                    onBlur={(e) => { if (e.target.value.trim() !== u.profile) update(u.username, { profile: e.target.value }); }}
                  />
                </td>
                <td className="muted">{u.createdAt ? new Date(u.createdAt).toLocaleDateString('en-US') : ''}</td>
                <td>
                  <span className="row-actions">
                    <button type="button" className="btn small" onClick={() => setPw({ username: u.username, value: '' })}>Reset password</button>
                    <button type="button" className="icon-btn small" aria-label={`Delete ${u.username}`} onClick={() => remove(u)}><Icon name="trash" size={16} /></button>
                  </span>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <datalist id="profile-list">{PROFILES.map((p) => <option key={p} value={p} />)}</datalist>

      {pw && (
        <form className="panel-form" onSubmit={resetPw}>
          <h3>New password for {pw.username}</h3>
          <label className="field" style={{ maxWidth: 360 }}><span>New password (at least 8 characters)</span>
            <input className="input" type="text" autoComplete="off" minLength={8} value={pw.value} onChange={(e) => setPw({ ...pw, value: e.target.value })} required />
          </label>
          <div className="btn-row">
            <button type="submit" className="btn solid" disabled={busy}>Save password</button>
            <button type="button" className="btn" onClick={() => setPw(null)}>Cancel</button>
          </div>
        </form>
      )}

      <form className="panel-form" onSubmit={add}>
        <h3>Add an account</h3>
        <div className="form-grid">
          <label className="field"><span>Username</span><input className="input" autoCapitalize="none" autoComplete="off" value={form.username} onChange={(e) => setForm({ ...form, username: e.target.value })} required /></label>
          <label className="field"><span>Password (at least 8 characters)</span><input className="input" type="text" autoComplete="off" minLength={8} value={form.password} onChange={(e) => setForm({ ...form, password: e.target.value })} required /></label>
          <label className="field"><span>Role</span>
            <select className="select" value={form.role} onChange={(e) => setForm({ ...form, role: e.target.value })}>{ROLES.map((r) => <option key={r} value={r}>{ROLE_LABEL[r]}</option>)}</select>
          </label>
          <label className="field"><span>Profile (optional)</span><input className="input" list="profile-list" placeholder="Project Manager" value={form.profile} onChange={(e) => setForm({ ...form, profile: e.target.value })} /></label>
        </div>
        <p className="tiny muted">{ROLE_HELP[form.role]} A profile is a label for now. Permission templates will use it to decide who gets Tally, Closeout reports and other restricted tools.</p>
        <div className="btn-row"><button type="submit" className="btn solid" disabled={busy}>Add account</button></div>
      </form>
    </>
  );
}
