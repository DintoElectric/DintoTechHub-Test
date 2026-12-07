import React, { useEffect, useRef, useState } from 'react';
import { api } from '../../api.js';
import { useData } from '../../data.jsx';
import { Icon } from '../../icons.jsx';
import { CATEGORIES, EMBEDS, ICONS, STATUSES, VISIBILITIES, isHidden, normalizeModule } from '../../../shared/catalog.js';
import { nativeModules } from '../../modules/registry.js';
import { Glyph, Tag } from '../../shell/parts.jsx';

const VIS_LABEL = {
  public: 'Public (no sign-in)',
  'signed-in': 'Signed-in users',
  restricted: 'Restricted (admins and the people you pick)',
};
const EMBED_LABEL = {
  iframe: 'Shown inside the Hub',
  external: 'Opens in a new tab',
  native: 'Code in this repo',
};

// The people an admin can pick for a restricted tool: accounts that are not viewers.
function usePickableUsers(enabled) {
  const [users, setUsers] = useState([]);
  useEffect(() => {
    if (!enabled) return;
    let live = true;
    api.get('/api/users').then((r) => { if (live) setUsers((r.users || r || []).filter((u) => u.role !== 'viewer' && u.role !== 'admin')); }).catch(() => {});
    return () => { live = false; };
  }, [enabled]);
  return users;
}

const blank = () => normalizeModule({ name: '', status: 'Beta', category: 'Other', visibility: 'signed-in', embed: 'iframe', icon: 'grid', projectMenu: true });

export default function AdminModules() {
  // `modules` is the list the Hub shows (no Proposed tools); `allModules` adds the Proposed ones, which are
  // listed in their own section below the table and are never reordered.
  const { modules, allModules, setModules } = useData();
  const proposed = allModules.filter(isHidden);
  const [form, setForm] = useState(null); // null = closed
  const [isNew, setIsNew] = useState(false);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [frame, setFrame] = useState(null);
  const [dragId, setDragId] = useState('');
  const [overId, setOverId] = useState('');
  const formRef = useRef(null);
  const formKey = form ? (isNew ? 'new' : form.id) : '';
  const pickable = usePickableUsers(form?.visibility === 'restricted');
  useEffect(() => {
    if (formKey && formRef.current) {
      formRef.current.scrollIntoView({ block: 'start', behavior: 'smooth' });
      const first = formRef.current.querySelector('input');
      if (first) first.focus({ preventScroll: true });
    }
  }, [formKey]);

  const set = (k, v) => setForm((f) => ({ ...f, [k]: v }));
  const open = (m) => { setForm({ ...m }); setIsNew(false); setError(''); setFrame(null); };
  const openNew = (seed) => { setForm({ ...blank(), ...(seed || {}) }); setIsNew(true); setError(''); setFrame(null); };
  const close = () => { setForm(null); setError(''); setFrame(null); };

  const run = async (fn) => {
    setBusy(true);
    setError('');
    try { return await fn(); } catch (err) { setError(err.message); return null; } finally { setBusy(false); }
  };

  const save = async (e) => {
    e.preventDefault();
    const res = await run(() => (isNew ? api.post('/api/modules', form) : api.put('/api/modules', form)));
    if (res) { setModules(res.modules); close(); }
  };

  const remove = async (m) => {
    if (!window.confirm(`Remove "${m.name}" from the Hub? The app itself is not touched.`)) return;
    const res = await run(() => api.del('/api/modules', { id: m.id }));
    if (res) { setModules(res.modules); if (form && form.id === m.id) close(); }
  };

  // `shownIds` is the order of the tools the Hub shows. Proposed tools keep their place after them.
  const reorder = async (shownIds) => {
    const before = allModules;
    const byId = new Map(allModules.map((m) => [m.id, m]));
    const next = [...shownIds.map((id) => byId.get(id)).filter(Boolean), ...allModules.filter(isHidden)];
    setModules(next);
    const res = await run(() => api.put('/api/modules', { order: next.map((m) => m.id) }));
    if (res) setModules(res.modules); else setModules(before);
  };

  const move = (idx, delta) => {
    const ids = modules.map((m) => m.id);
    const j = idx + delta;
    if (j < 0 || j >= ids.length) return;
    [ids[idx], ids[j]] = [ids[j], ids[idx]];
    reorder(ids);
  };

  const drop = (targetId) => {
    if (!dragId || dragId === targetId) { setDragId(''); setOverId(''); return; }
    const ids = modules.map((m) => m.id).filter((id) => id !== dragId);
    ids.splice(ids.indexOf(targetId), 0, dragId);
    setDragId(''); setOverId('');
    reorder(ids);
  };

  const checkFrame = async () => {
    setFrame({ pending: true });
    try {
      setFrame(await api.post('/api/framecheck', { url: form.url }));
    } catch (err) {
      setFrame({ error: err.message });
    }
  };

  // One table row. Rows in the main table can be dragged to reorder; Proposed rows cannot.
  const renderRow = (m, i, sortable) => (
      <tr
        key={m.id}
        className={sortable && overId === m.id && dragId ? 'drop' : ''}
        draggable={sortable}
        onDragStart={sortable ? () => setDragId(m.id) : undefined}
        onDragOver={sortable ? (e) => { e.preventDefault(); setOverId(m.id); } : undefined}
        onDrop={sortable ? (e) => { e.preventDefault(); drop(m.id); } : undefined}
        onDragEnd={sortable ? () => { setDragId(''); setOverId(''); } : undefined}
        style={dragId === m.id ? { opacity: 0.5 } : undefined}
      >
        <td>
          {sortable && <span style={{ display: 'inline-flex', alignItems: 'center', gap: 2 }}>
            <span className="grip" aria-hidden="true"><Icon name="grip" size={18} /></span>
            <button type="button" className="icon-btn small" aria-label={`Move ${m.name} up`} disabled={i === 0} onClick={() => move(i, -1)} style={{ border: 0, width: 24 }}>
              <Icon name="chevronDown" size={14} style={{ transform: 'rotate(180deg)' }} />
            </button>
            <button type="button" className="icon-btn small" aria-label={`Move ${m.name} down`} disabled={i === modules.length - 1} onClick={() => move(i, 1)} style={{ border: 0, width: 24 }}>
              <Icon name="chevronDown" size={14} />
            </button>
          </span>}
        </td>
        <td>
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 10 }}>
            <Glyph mod={m} size={32} />
            <span>
              <span style={{ display: 'block', fontWeight: 600 }}>{m.name}</span>
              <span className="tiny muted" style={{ display: 'block', maxWidth: 280, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{m.url || (m.embed === 'native' ? 'Code in this repo' : 'No address yet')}</span>
            </span>
          </span>
        </td>
        <td>{m.category}</td>
        <td><Tag mod={{ ...m, visibility: 'signed-in', locked: false, embed: 'iframe' }} /></td>
        <td>{VIS_LABEL[m.visibility]}</td>
        <td>{EMBED_LABEL[m.embed]}</td>
        <td>
          <span className="row-actions">
            <button type="button" className="icon-btn small" aria-label={`Edit ${m.name}`} onClick={() => open(m)}><Icon name="edit" size={16} /></button>
            <button type="button" className="icon-btn small" aria-label={`Remove ${m.name}`} onClick={() => remove(m)}><Icon name="trash" size={16} /></button>
          </span>
        </td>
      </tr>
  );

  const registered = new Set(allModules.map((m) => m.id));
  const unregistered = nativeModules.filter((n) => !registered.has(n.id));

  return (
    <>
      <div className="btn-row" style={{ justifyContent: 'space-between' }}>
        <p className="small muted" style={{ maxWidth: 640 }}>
          Every tool in the Hub is listed here. Change the order, who can open each one, and where it opens.
          Removing a tool here only removes it from the Hub. Tools with the Proposed status are kept apart at the
          bottom of this page and are hidden from everyone.
        </p>
        <button type="button" className="btn primary" onClick={() => openNew()}>+ Add app</button>
      </div>

      {error && !form && <div className="notice error" role="alert">{error}</div>}

      <div className="table-wrap">
        <table className="grid">
          <thead>
            <tr>
              <th style={{ width: 70 }}><span className="sr-only">Order</span></th>
              <th>Tool</th><th>Category</th><th>Status</th><th>Who can open</th><th>Opens</th><th><span className="sr-only">Actions</span></th>
            </tr>
          </thead>
          <tbody>
            {modules.map((m, i) => renderRow(m, i, true))}
            {modules.length === 0 && <tr><td colSpan={7} className="muted">No tools yet.</td></tr>}
          </tbody>
        </table>
      </div>

      <section aria-label="Proposed tools" style={{ marginTop: 28 }}>
        <div className="group-title"><h2>Proposed</h2><span className="tiny muted">{proposed.length}</span></div>
        <p className="small muted" style={{ maxWidth: 640, marginBottom: 10 }}>
          Hidden from everyone, admins included: they do not appear in menus, All tools, search or the Assistant, and a
          direct link does not open them. Only this page shows them. To bring one back, edit it and change its status.
        </p>
        <div className="table-wrap">
          <table className="grid">
            <thead>
              <tr>
                <th style={{ width: 70 }}><span className="sr-only">Order</span></th>
                <th>Tool</th><th>Category</th><th>Status</th><th>Who can open</th><th>Opens</th><th><span className="sr-only">Actions</span></th>
              </tr>
            </thead>
            <tbody>
              {proposed.map((m, i) => renderRow(m, i, false))}
              {proposed.length === 0 && <tr><td colSpan={7} className="muted">None. A tool set to the Proposed status is listed here.</td></tr>}
            </tbody>
          </table>
        </div>
      </section>

      {unregistered.length > 0 && (
        <div className="panel-form">
          <h3>Found in this repo, not listed yet</h3>
          {unregistered.map((n) => (
            <div key={n.id} className="btn-row" style={{ justifyContent: 'space-between' }}>
              <span><b>{n.name}</b> <span className="muted small">{n.blurb}</span></span>
              <button type="button" className="btn small" onClick={() => openNew({ ...normalizeModule({ ...n, embed: 'native' }), id: n.id })}>Add to the Hub</button>
            </div>
          ))}
        </div>
      )}

      {form && (
        <form ref={formRef} className="panel-form" onSubmit={save} aria-label={isNew ? 'Add a tool' : `Edit ${form.name}`}>
          <h3>{isNew ? 'Add a tool' : `Edit ${form.name}`}</h3>
          <div className="form-grid">
            <label className="field"><span>Name</span><input className="input" value={form.name} onChange={(e) => set('name', e.target.value)} required /></label>
            <label className="field"><span>Category</span>
              <select className="select" value={form.category} onChange={(e) => set('category', e.target.value)}>{CATEGORIES.map((c) => <option key={c}>{c}</option>)}</select>
            </label>
            <label className="field wide"><span>Short description</span><input className="input" value={form.blurb} onChange={(e) => set('blurb', e.target.value)} /></label>
            <label className="field wide"><span>Address (https://…)</span><input className="input" type="url" placeholder="https://example.netlify.app/" value={form.url} onChange={(e) => set('url', e.target.value)} /></label>
            <label className="field"><span>Status</span>
              <select className="select" value={form.status} onChange={(e) => set('status', e.target.value)}>{STATUSES.map((s) => <option key={s}>{s}</option>)}</select>
            </label>
            {isHidden(form) && (
              <p className="tiny muted wide" style={{ margin: 0 }}>
                Proposed tools are hidden from everyone, admins included. After you save, this one is listed under Proposed at the bottom of this page.
              </p>
            )}
            <label className="field"><span>Who can open it</span>
              <select className="select" value={form.visibility} onChange={(e) => set('visibility', e.target.value)}>{VISIBILITIES.map((v) => <option key={v} value={v}>{VIS_LABEL[v]}</option>)}</select>
            </label>
            <label className="field"><span>How it opens</span>
              <select className="select" value={form.embed} onChange={(e) => set('embed', e.target.value)}>{EMBEDS.map((v) => <option key={v} value={v}>{EMBED_LABEL[v]}</option>)}</select>
            </label>
            <label className="field"><span>Icon</span>
              <select className="select" value={form.icon} onChange={(e) => set('icon', e.target.value)}>{ICONS.map((v) => <option key={v}>{v}</option>)}</select>
            </label>
            <label className="field"><span>Logo image (optional)</span><input className="input" placeholder="procore-icon.png or a full address" value={form.logo} onChange={(e) => set('logo', e.target.value)} /></label>
            <label className="field"><span>Logo fit</span>
              <select className="select" value={form.logoFit} onChange={(e) => set('logoFit', e.target.value)}><option value="contain">Contain</option><option value="cover">Cover</option></select>
            </label>
            {form.visibility === 'restricted' && (
              <fieldset className="field wide" style={{ border: 0, padding: 0, margin: 0 }}>
                <legend style={{ padding: 0 }}><span>Accounts that can open it (admins always can)</span></legend>
                {pickable.length === 0 && <p className="small muted">No user accounts to pick from yet. Add one under Admin, Users.</p>}
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: '6px 18px', marginTop: 6 }}>
                  {pickable.map((u) => {
                    const name = u.username.toLowerCase();
                    const on = (form.allowedUsers || []).includes(name);
                    return (
                      <label key={u.username} className="check">
                        <input
                          type="checkbox"
                          checked={on}
                          onChange={(e) => set('allowedUsers', e.target.checked ? [...(form.allowedUsers || []), name] : (form.allowedUsers || []).filter((n) => n !== name))}
                        />
                        <span>{u.username}{u.profile ? <span className="muted"> ({u.profile})</span> : null}</span>
                      </label>
                    );
                  })}
                </div>
                {(form.allowedUsers || []).filter((n) => !pickable.some((u) => u.username.toLowerCase() === n)).length > 0 && (
                  <p className="tiny muted" style={{ marginTop: 6 }}>Also listed, but no longer an account that can use it: {(form.allowedUsers || []).filter((n) => !pickable.some((u) => u.username.toLowerCase() === n)).join(', ')}</p>
                )}
              </fieldset>
            )}
            <label className="check wide"><input type="checkbox" checked={form.projectMenu} onChange={(e) => set('projectMenu', e.target.checked)} /><span>Show in each project's tool menu</span></label>
          </div>

          {form.embed === 'iframe' && form.url && (
            <div>
              <button type="button" className="btn small" onClick={checkFrame} disabled={frame?.pending}>{frame?.pending ? 'Checking…' : 'Check that it can be shown inside the Hub'}</button>
              {frame && !frame.pending && (
                <div className={`notice ${frame.error ? 'error' : frame.canEmbed ? '' : 'warn'}`} style={{ marginTop: 10 }} role="status">
                  {frame.error || frame.reason}
                  {frame.canEmbed === false && ' Choose "Opens in a new tab", or see docs/MIGRATION.md for the one-line change in that app.'}
                </div>
              )}
            </div>
          )}

          {error && <div className="notice error" role="alert">{error}</div>}
          <div className="btn-row">
            <button type="submit" className="btn solid" disabled={busy || !form.name.trim()}>{isNew ? 'Add tool' : 'Save changes'}</button>
            <button type="button" className="btn" onClick={close}>Cancel</button>
          </div>
        </form>
      )}
    </>
  );
}
