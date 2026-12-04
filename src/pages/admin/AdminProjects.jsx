import React, { useEffect, useRef, useState } from 'react';
import { api } from '../../api.js';
import { useData } from '../../data.jsx';
import { Icon } from '../../icons.jsx';
import { PHASES } from '../../../shared/catalog.js';

const blank = { name: '', job: '', gc: '', phase: 'Construction', status: 'active' };

export default function AdminProjects() {
  const { projects, setProjects } = useData();
  const [form, setForm] = useState(null);
  const [isNew, setIsNew] = useState(false);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const set = (k, v) => setForm((f) => ({ ...f, [k]: v }));
  const formRef = useRef(null);
  const formKey = form ? (isNew ? 'new' : form.id) : '';
  useEffect(() => {
    if (formKey && formRef.current) {
      formRef.current.scrollIntoView({ block: 'start', behavior: 'smooth' });
      const first = formRef.current.querySelector('input');
      if (first) first.focus({ preventScroll: true });
    }
  }, [formKey]);

  const run = async (fn) => {
    setBusy(true); setError('');
    try { const res = await fn(); setProjects(res.projects); return true; } catch (err) { setError(err.message); return false; } finally { setBusy(false); }
  };

  const save = async (e) => {
    e.preventDefault();
    if (await run(() => (isNew ? api.post('/api/projects', form) : api.put('/api/projects', form)))) setForm(null);
  };
  const remove = (p) => {
    if (!window.confirm(`Delete "${p.name}"? Archive it instead to keep it on record.`)) return;
    run(() => api.del('/api/projects', { id: p.id }));
  };

  return (
    <>
      <div className="btn-row" style={{ justifyContent: 'space-between' }}>
        <p className="small muted" style={{ maxWidth: 640 }}>Projects listed here appear in the project switcher and on Home. Archive a finished project to hide it without losing it.</p>
        <button type="button" className="btn primary" onClick={() => { setForm({ ...blank }); setIsNew(true); setError(''); }}>+ New project</button>
      </div>

      <div className="table-wrap">
        <table className="grid">
          <thead><tr><th>Project</th><th>Job</th><th>General contractor</th><th>Phase</th><th>Status</th><th><span className="sr-only">Actions</span></th></tr></thead>
          <tbody>
            {projects.length === 0 && <tr><td colSpan={6} className="muted">No projects yet.</td></tr>}
            {projects.map((p) => (
              <tr key={p.id}>
                <td style={{ fontWeight: 600 }}>{p.name}</td>
                <td>{p.job}</td>
                <td>{p.gc}</td>
                <td>{p.phase}</td>
                <td>{p.status === 'archived' ? <span className="tag">Archived</span> : <span className="tag live">Active</span>}</td>
                <td>
                  <span className="row-actions">
                    <button type="button" className="icon-btn small" aria-label={`Edit ${p.name}`} onClick={() => { setForm({ ...p }); setIsNew(false); setError(''); }}><Icon name="edit" size={16} /></button>
                    <button type="button" className="icon-btn small" aria-label={`Delete ${p.name}`} onClick={() => remove(p)}><Icon name="trash" size={16} /></button>
                  </span>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {form && (
        <form ref={formRef} className="panel-form" onSubmit={save} aria-label={isNew ? 'New project' : `Edit ${form.name}`}>
          <h3>{isNew ? 'New project' : `Edit ${form.name}`}</h3>
          <div className="form-grid">
            <label className="field wide"><span>Project name</span><input className="input" value={form.name} onChange={(e) => set('name', e.target.value)} required /></label>
            <label className="field"><span>Job number</span><input className="input" value={form.job} onChange={(e) => set('job', e.target.value)} /></label>
            <label className="field"><span>General contractor</span><input className="input" value={form.gc} onChange={(e) => set('gc', e.target.value)} /></label>
            <label className="field"><span>Phase</span>
              <select className="select" value={form.phase} onChange={(e) => set('phase', e.target.value)}>{PHASES.map((p) => <option key={p}>{p}</option>)}</select>
            </label>
            <label className="field"><span>Status</span>
              <select className="select" value={form.status} onChange={(e) => set('status', e.target.value)}><option value="active">Active</option><option value="archived">Archived</option></select>
            </label>
          </div>
          {error && <div className="notice error" role="alert">{error}</div>}
          <div className="btn-row">
            <button type="submit" className="btn solid" disabled={busy || !form.name.trim()}>{isNew ? 'Add project' : 'Save changes'}</button>
            <button type="button" className="btn" onClick={() => setForm(null)}>Cancel</button>
          </div>
        </form>
      )}
      {error && !form && <div className="notice error" role="alert">{error}</div>}
    </>
  );
}
