import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { api } from '../api.js';
import { useData } from '../data.jsx';
import { useTitle, titleCase } from '../hooks.js';
import { Crumbs, Loading } from '../shell/parts.jsx';
import '../widgets/today.css';

const KIND = { task: 'Task', followup: 'Follow-up', appointment: 'Appointment' };
const PAGE = 30;
const zone = (() => { try { return Intl.DateTimeFormat().resolvedOptions().timeZone || ''; } catch { return ''; } })();

const when = (iso) => {
  const t = new Date(iso);
  if (Number.isNaN(t.getTime())) return '';
  return `${t.toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' })}, ${t.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' })}`;
};
const monthLabel = (iso) => {
  const t = new Date(iso);
  return Number.isNaN(t.getTime()) ? 'Earlier' : t.toLocaleDateString('en-US', { month: 'long', year: 'numeric' });
};

// Every task the signed-in person has finished, kept permanently, plus the ones they deleted. Search by words, project,
// type and date; open the notes; bring one back. Private: the Hub only ever returns the signed-in person's own.
export default function TaskHistory() {
  useTitle('Task history');
  const { projects } = useData();
  const [params, setParams] = useSearchParams();
  const [view, setView] = useState(params.get('view') === 'deleted' ? 'deleted' : 'done');
  const [q, setQ] = useState('');
  const [project, setProject] = useState(params.get('project') || '');
  const [kind, setKind] = useState('');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [items, setItems] = useState(null); // null while the first page loads
  const [more, setMore] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState('');
  const [note, setNote] = useState('');
  const [busyId, setBusyId] = useState('');
  const [openNotes, setOpenNotes] = useState({});
  const seq = useRef(0);

  const nameOf = useCallback((id) => projects.find((p) => p.id === id)?.name || '', [projects]);
  const projectList = useMemo(() => [...projects].sort((a, b) => a.name.localeCompare(b.name)), [projects]);

  const query = useCallback((offset) => {
    const p = new URLSearchParams({ view, limit: String(PAGE), offset: String(offset) });
    if (q.trim()) p.set('q', q.trim());
    if (project) p.set('project', project);
    if (kind) p.set('kind', kind);
    if (from) p.set('from', from);
    if (to) p.set('to', to);
    if (zone) p.set('tz', zone);
    return `/api/work/history?${p}`;
  }, [view, q, project, kind, from, to]);

  // Searching runs a moment after the last keystroke; an answer to an older search is ignored.
  useEffect(() => {
    const mine = ++seq.current;
    setError('');
    const t = setTimeout(async () => {
      try {
        const r = await api.get(query(0));
        if (mine !== seq.current) return;
        setItems(r.items || []);
        setMore(!!r.more);
      } catch (e) {
        if (mine === seq.current) { setItems([]); setMore(false); setError(e.message || 'Could not load the history.'); }
      }
    }, q ? 250 : 0);
    return () => clearTimeout(t);
  }, [query, q]);

  const readOn = async () => {
    const mine = seq.current;
    setLoadingMore(true);
    try {
      const r = await api.get(query((items || []).length));
      if (mine !== seq.current) return;
      setItems((prev) => {
        const have = new Set((prev || []).map((i) => i.id));
        return [...(prev || []), ...(r.items || []).filter((i) => !have.has(i.id))];
      });
      setMore(!!r.more);
    } catch (e) {
      setError(e.message || 'Could not load more.');
    } finally {
      setLoadingMore(false);
    }
  };

  const bringBack = async (i) => {
    setBusyId(i.id);
    setError('');
    try {
      await api.put('/api/work', { id: i.id, status: 'open' });
      setItems((prev) => (prev || []).filter((x) => x.id !== i.id));
      setNote(`${view === 'deleted' ? 'Restored' : 'Reopened'} “${i.title}”. It is back on your list.`);
    } catch (e) {
      setError(e.message || 'Could not bring it back.');
    } finally {
      setBusyId('');
    }
  };

  const switchView = (v) => {
    if (v === view) return;
    setView(v);
    setItems(null);
    setNote('');
    setOpenNotes({});
    const next = new URLSearchParams(params);
    if (v === 'deleted') next.set('view', 'deleted'); else next.delete('view');
    setParams(next, { replace: true });
  };
  const clearFilters = () => { setQ(''); setProject(''); setKind(''); setFrom(''); setTo(''); };
  const filtered = !!(q || project || kind || from || to);
  const stamp = view === 'deleted' ? 'deletedAt' : 'completedAt';

  const groups = useMemo(() => {
    const out = [];
    for (const i of items || []) {
      const label = monthLabel(i[stamp]);
      if (!out.length || out[out.length - 1].label !== label) out.push({ label, rows: [] });
      out[out.length - 1].rows.push(i);
    }
    return out;
  }, [items, stamp]);

  return (
    <div className="content">
      <Crumbs items={[{ label: 'Home', to: '/' }, { label: 'Task history' }]} />
      <div className="page-head">
        <div>
          <h1>Task history</h1>
          <p>Every task you have finished is kept here, however long ago. Only you can see these.</p>
        </div>
      </div>

      <section className="card" aria-label="Task history">
        <div className="tabs" role="group" aria-label="Which tasks">
          <button type="button" className={`tab${view === 'done' ? ' on' : ''}`} aria-pressed={view === 'done'} onClick={() => switchView('done')}>Finished</button>
          <button type="button" className={`tab${view === 'deleted' ? ' on' : ''}`} aria-pressed={view === 'deleted'} onClick={() => switchView('deleted')}>Deleted</button>
        </div>

        <div className="hist-filters">
          <label className="field hist-search"><span>Search titles and notes</span>
            <input className="input" type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="cut sheets, panel schedule…" />
          </label>
          <label className="field"><span>Project</span>
            <select className="select" value={project} onChange={(e) => setProject(e.target.value)}>
              <option value="">All projects</option>
              {projectList.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
            </select>
          </label>
          <label className="field"><span>Type</span>
            <select className="select" value={kind} onChange={(e) => setKind(e.target.value)}>
              <option value="">Any type</option>
              <option value="task">Tasks</option>
              <option value="followup">Follow-ups</option>
              <option value="appointment">Appointments</option>
            </select>
          </label>
          <label className="field"><span>{view === 'deleted' ? 'Deleted from' : 'Finished from'}</span>
            <input className="input" type="date" value={from} max={to || undefined} onChange={(e) => setFrom(e.target.value)} />
          </label>
          <label className="field"><span>{view === 'deleted' ? 'Deleted to' : 'Finished to'}</span>
            <input className="input" type="date" value={to} min={from || undefined} onChange={(e) => setTo(e.target.value)} />
          </label>
          {filtered && <button type="button" className="btn small hist-clear" onClick={clearFilters}>Clear filters</button>}
        </div>

        {view === 'deleted' && <p className="tiny muted" style={{ margin: '0 0 10px' }}>The last 200 tasks you deleted. Restore one to put it back on your list.</p>}
        {note && (
          <div className="today-note" role="status">
            <span>{note} <Link to="/" className="today-undo">Go to your list</Link></span>
          </div>
        )}
        {error && <div className="notice error" role="alert" style={{ marginBottom: 12 }}>{error}</div>}

        {items === null ? <Loading /> : items.length === 0 ? (
          <div className="empty" style={{ padding: '20px 16px' }}>
            {filtered ? 'Nothing matches those filters.' : view === 'deleted' ? 'You have not deleted any tasks.' : 'No finished tasks yet. When you tick one off it is kept here.'}
          </div>
        ) : (
          <>
            {groups.map((g) => (
              <div key={g.label} className="today-group">
                <h3 className="today-label">{g.label}</h3>
                <ul className="today-list">
                  {g.rows.map((i) => {
                    const open = !!openNotes[i.id];
                    return (
                      <li key={i.id} className="today-row plain hist-row">
                        <div>
                          <div className="today-title">{i.title}</div>
                          <div className="tiny muted today-meta">
                            <span>{view === 'deleted' ? 'Deleted' : 'Finished'} {when(i[stamp])}</span>
                            {nameOf(i.project) && <span>{nameOf(i.project)}</span>}
                            {i.kind !== 'task' && <span className="tag planned">{KIND[i.kind]}</span>}
                            {i.due && <span>Was due {new Date(`${i.due}T12:00:00`).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' })}</span>}
                            {i.assignedBy && <span className="tag planned today-from">From {titleCase(i.assignedBy)}</span>}
                            {i.parentTitle && <span>Followed “{i.parentTitle}”</span>}
                            {i.notes && (
                              <button
                                type="button"
                                className={`today-notes-toggle has${open ? ' open' : ''}`}
                                aria-expanded={open}
                                aria-controls={`hist-notes-${i.id}`}
                                aria-label={`${open ? 'Hide' : 'Show'} notes for ${i.title}`}
                                onClick={() => setOpenNotes((o) => ({ ...o, [i.id]: !o[i.id] }))}
                              >
                                Notes
                              </button>
                            )}
                          </div>
                          {i.notes && open && <div className="tiny today-chain-notes" id={`hist-notes-${i.id}`}>{i.notes}</div>}
                        </div>
                        <div className="hist-action">
                          <button type="button" className="btn small" disabled={busyId === i.id} onClick={() => bringBack(i)} aria-label={`${view === 'deleted' ? 'Restore' : 'Reopen'}: ${i.title}`}>
                            {view === 'deleted' ? 'Restore' : 'Reopen'}
                          </button>
                        </div>
                      </li>
                    );
                  })}
                </ul>
              </div>
            ))}
            {more && (
              <div className="today-more">
                <button type="button" className="btn small" disabled={loadingMore} onClick={readOn}>{loadingMore ? 'Loading…' : 'Show more'}</button>
              </div>
            )}
            {!more && <p className="tiny muted" style={{ marginTop: 14 }}>{`${items.length} ${items.length === 1 ? 'task' : 'tasks'}${filtered ? ' match' : ''}.`}</p>}
          </>
        )}
      </section>
    </div>
  );
}
