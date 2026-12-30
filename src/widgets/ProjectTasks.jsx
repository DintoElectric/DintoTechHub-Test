import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../api.js';
import { useData } from '../data.jsx';
import { Loading } from '../shell/parts.jsx';
import { titleCase } from '../hooks.js';
import { isoOf, localToday, splitProject, tomorrowOf } from './todayLogic.js';
import './today.css';

const shortLabel = (iso) => new Date(`${iso}T12:00:00`).toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' });
const clock = (t) => {
  if (!/^\d{2}:\d{2}$/.test(t || '')) return '';
  const [h, m] = t.split(':').map(Number);
  return `${h % 12 === 0 ? 12 : h % 12}:${String(m).padStart(2, '0')} ${h >= 12 ? 'PM' : 'AM'}`;
};
const KIND = { followup: 'Follow-up', appointment: 'Appointment' };
const MAX_NOTE = 2000; // the same limit the Hub enforces on saving
const MAX_SHOWN = 12;

const without = (obj, key) => { const { [key]: _gone, ...rest } = obj; return rest; };

// A project's own page lists the signed-in person's tasks in that project: everything open, soonest first
// (including tasks due later, which the Today box does not show), then the ones finished in the last week. It is
// the same list the Today box and the Assistant keep, so a change here shows up there and the other way round.
// Nobody else sees these: each person's list is their own, and tasks given to someone are on that person's list.
export default function ProjectTasks({ project }) {
  const { projects } = useData();
  const archived = project.status === 'archived';
  const [items, setItems] = useState(null); // null while the first load is running
  const [today, setToday] = useState(localToday);
  const [error, setError] = useState('');
  const [note, setNote] = useState(null);   // { text, id?, fields? }: a message, with Undo when fields are given
  const [title, setTitle] = useState('');
  const [when, setWhen] = useState('today');
  const [date, setDate] = useState('');
  const [adding, setAdding] = useState(false);
  const [busyId, setBusyId] = useState('');
  const [showAll, setShowAll] = useState(false);
  const [showDone, setShowDone] = useState(false);
  const [openNotes, setOpenNotes] = useState({});
  const [drafts, setDrafts] = useState({});
  const [saved, setSaved] = useState({});
  const [projFor, setProjFor] = useState('');
  const timer = useRef(null);
  const addInput = useRef(null);
  const itemsRef = useRef(items);
  const queue = useRef(Promise.resolve());
  const pending = useRef({});  // id -> typed text that has not been sent yet
  const edits = useRef(0);     // counts changes made on this page, so a refresh never undoes one
  itemsRef.current = items;

  // Everything sent to the Hub goes one at a time, in the order it was made: the Hub keeps the whole list in one place.
  const enqueue = useCallback((fn) => {
    const run = queue.current.then(fn, fn);
    queue.current = run.catch(() => {});
    return run;
  }, []);
  const edit = (fn) => { edits.current += 1; setItems(fn); };
  const patch = (id, fields) => edit((prev) => (prev || []).map((x) => (x.id === id ? { ...x, ...fields } : x)));

  const load = useCallback(async function run() {
    setToday(localToday());
    const before = edits.current;
    try {
      const d = await enqueue(() => api.get('/api/work'));
      if (edits.current !== before) { run(); return; }
      setItems(d.items || []);
      setError('');
    } catch (err) {
      setError(err.message);
      setItems((prev) => prev || []);
    }
  }, [enqueue]);
  useEffect(() => { load(); }, [load]);

  // Pick up anything added in the Today box or the Assistant, and a new day.
  useEffect(() => {
    const again = () => { if (document.visibilityState === 'visible') load(); };
    document.addEventListener('visibilitychange', again);
    window.addEventListener('focus', again);
    return () => { document.removeEventListener('visibilitychange', again); window.removeEventListener('focus', again); };
  }, [load]);

  // Leaving the page with a note half-typed still saves it.
  useEffect(() => () => {
    clearTimeout(timer.current);
    Object.entries(pending.current).forEach(([id, text]) => { api.put('/api/work', { id, notes: text.trim() }).catch(() => {}); });
  }, []);

  const tomorrow = tomorrowOf(today);
  const parts = useMemo(() => splitProject(items, project.id, today), [items, project.id, today]);
  const nameOf = (id) => projects.find((p) => p.id === id)?.name || '';
  const pickable = useMemo(
    () => projects.filter((p) => p.status !== 'archived').sort((a, b) => a.name.localeCompare(b.name)),
    [projects],
  );

  const offerUndo = (n) => {
    clearTimeout(timer.current);
    setNote(n);
    timer.current = setTimeout(() => setNote(null), 12000);
  };

  // The row changes at once; if the Hub says no, it goes back and the reason is shown.
  const change = async (item, fields, undoFields, text, local = {}) => {
    const shownNow = { ...fields, ...local };
    const original = {};
    Object.keys(shownNow).forEach((k) => { original[k] = item[k]; });
    setBusyId(item.id);
    patch(item.id, shownNow);
    try {
      await enqueue(() => api.put('/api/work', { id: item.id, ...fields }));
      setError('');
      offerUndo({ id: item.id, text, fields: undoFields });
    } catch (err) {
      patch(item.id, original);
      setError(err.message);
    } finally {
      setBusyId('');
    }
  };
  const markDone = (i) => {
    setShowDone(true);
    return change(i, { status: 'done' }, { status: 'open' }, `Marked done: “${i.title}”.`, { completedAt: new Date().toISOString() });
  };
  const reopen = (i) => change(i, { status: 'open' }, { status: 'done' }, `Reopened “${i.title}”.`, { completedAt: undefined });
  const moveTo = (i, value) => {
    setProjFor('');
    if (value === project.id) return undefined;
    const text = value ? `Moved “${i.title}” to ${nameOf(value)}.` : `Took “${i.title}” out of ${project.name}.`;
    // An archived project cannot take a task back, so there is no Undo for a move out of one.
    return change(i, { project: value }, archived ? null : { project: project.id }, text);
  };

  const undo = async () => {
    if (!note || !note.fields) return;
    const n = note;
    clearTimeout(timer.current);
    setNote(null);
    patch(n.id, { ...n.fields, ...(n.fields.status === 'open' ? { completedAt: undefined } : {}), ...(n.fields.status === 'done' ? { completedAt: new Date().toISOString() } : {}) });
    try {
      await enqueue(() => api.put('/api/work', { id: n.id, ...n.fields }));
      setError('');
    } catch (err) {
      setError(err.message);
      load();
    }
  };

  const dueDay = { today, tomorrow, pick: date, none: '' }[when];
  const addTask = async (e) => {
    e.preventDefault();
    const text = title.trim();
    if (!text || adding || (when === 'pick' && !date)) return;
    setAdding(true);
    try {
      const d = await enqueue(() => api.post('/api/work', { kind: 'task', title: text, due: dueDay, project: project.id }));
      edit((prev) => [...(prev || []), d.item]);
      setTitle('');
      setNote(null);
      setError('');
      setShowAll(true);
      addInput.current?.focus();
    } catch (err) {
      setError(err.message);
    } finally {
      setAdding(false);
    }
  };

  // ---- Notes ----
  const mark = (id, state) => setSaved((s) => ({ ...s, [id]: state }));
  const saveNotes = (id, text) => {
    delete pending.current[id];
    const clean = text.trim();
    const current = itemsRef.current?.find((x) => x.id === id);
    if (!current) return;
    const before = current.notes || '';
    if (clean === before) { setDrafts((d) => without(d, id)); return; }
    mark(id, 'saving');
    patch(id, { notes: clean });
    enqueue(() => api.put('/api/work', { id, notes: clean })).then(
      () => {
        mark(id, 'saved');
        setDrafts((d) => (d[id] !== undefined && d[id].trim() === clean ? without(d, id) : d));
      },
      (err) => {
        patch(id, { notes: before });
        mark(id, 'error');
        setError(err.message);
      },
    );
  };
  const typeNote = (id, text) => {
    setDrafts((d) => ({ ...d, [id]: text }));
    pending.current[id] = text;
    mark(id, '');
  };
  const toggleNotes = (id) => {
    if (openNotes[id]) {
      if (pending.current[id] !== undefined) saveNotes(id, pending.current[id]);
      setOpenNotes((o) => without(o, id));
      setSaved((s) => without(s, id));
    } else {
      setOpenNotes((o) => ({ ...o, [id]: true }));
    }
  };
  const statusText = { saving: 'Saving…', saved: 'Saved', error: 'Not saved. Your text is still here.' };

  const dueText = (i) => {
    if (!i.due) return 'No date';
    if (i.due < today) return `Late: was due ${shortLabel(i.due)}`;
    if (i.due === today) return 'Due today';
    if (i.due === tomorrow) return `Due tomorrow, ${shortLabel(i.due)}`;
    return `Due ${shortLabel(i.due)}`;
  };
  const doneText = (i) => {
    const t = new Date(i.completedAt);
    return Number.isNaN(t.getTime()) ? 'Done' : `Done ${shortLabel(isoOf(t))}`;
  };

  const row = (i, { done = false } = {}) => {
    const hasNotes = !!(i.notes && i.notes.trim());
    const isOpen = !!openNotes[i.id];
    const text = drafts[i.id] ?? i.notes ?? '';
    const late = !done && i.due && i.due < today;
    return (
      <li key={i.id} className={`today-row plain${done ? ' done' : ''}`}>
        <input type="checkbox" checked={done} onChange={() => (done ? reopen(i) : markDone(i))} disabled={busyId === i.id} aria-label={`${done ? 'Reopen' : 'Mark done'}: ${i.title}`} />
        <div>
          <div className="today-title">{i.title}</div>
          <div className="tiny muted today-meta">
            {done ? <span>{doneText(i)}</span> : <span className={late ? 'today-late' : ''}>{dueText(i)}</span>}
            {!done && i.time && <span>{clock(i.time)}</span>}
            {i.kind !== 'task' && <span className="tag planned">{KIND[i.kind]}</span>}
            {i.assignedBy && <span className="tag planned today-from" title={`Given to you by ${titleCase(i.assignedBy)}`}>From {titleCase(i.assignedBy)}</span>}
            <button
              type="button"
              className={`today-notes-toggle${hasNotes ? ' has' : ''}${isOpen ? ' open' : ''}`}
              aria-expanded={isOpen}
              aria-controls={`ptask-notes-${i.id}`}
              aria-label={`${isOpen ? 'Hide' : 'Show'} notes for ${i.title}${hasNotes ? ' (has notes)' : ''}`}
              onClick={() => toggleNotes(i.id)}
            >
              {hasNotes ? 'Notes' : 'Add notes'}
            </button>
            {!done && (
              <button
                type="button"
                className="today-project"
                aria-expanded={projFor === i.id}
                aria-controls={`ptask-project-${i.id}`}
                aria-label={`Move ${i.title} to another project`}
                onClick={() => setProjFor(projFor === i.id ? '' : i.id)}
              >
                Change project
              </button>
            )}
          </div>
        </div>
        {isOpen && (
          <div className="today-notes" id={`ptask-notes-${i.id}`}>
            <textarea
              className="textarea"
              aria-label={`Notes for ${i.title}`}
              placeholder="Status updates, contacts, anything to keep with this task"
              maxLength={MAX_NOTE}
              value={text}
              onChange={(e) => typeNote(i.id, e.target.value)}
              onBlur={(e) => saveNotes(i.id, e.target.value)}
            />
            {i.assignedBy && <div className="tiny muted today-notes-who">{titleCase(i.assignedBy)} can read these notes.</div>}
            <div className="tiny muted today-notes-foot">
              <span className={saved[i.id] === 'error' ? 'today-late' : ''} role="status">{statusText[saved[i.id]] || ''}</span>
              {text.length > MAX_NOTE - 200 && <span>{text.length} of {MAX_NOTE}</span>}
            </div>
          </div>
        )}
        {!done && projFor === i.id && (
          <div className="today-next today-project-edit" id={`ptask-project-${i.id}`}>
            <div className="tiny muted">Move “{i.title}” to another project, or take it out of this one.</div>
            <div className="today-next-row">
              <select className="select" aria-label={`Project for ${i.title}`} value={project.id} autoFocus onChange={(e) => moveTo(i, e.target.value)}>
                <option value={project.id}>{project.name}{archived ? ' (archived)' : ''}</option>
                <option value="">No project</option>
                {pickable.filter((p) => p.id !== project.id).map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
              </select>
              <button type="button" className="btn small" onClick={() => setProjFor('')}>Close</button>
            </div>
          </div>
        )}
      </li>
    );
  };

  const shown = showAll ? parts.open : parts.open.slice(0, MAX_SHOWN);

  return (
    <section className="card" aria-labelledby="ptasks-h">
      <div className="card-head">
        <span>
          <h2 id="ptasks-h" style={{ display: 'inline' }}>Your tasks in this project</h2>
          {items !== null && <span className="small muted" style={{ marginLeft: 10, whiteSpace: 'nowrap' }}>{parts.open.length === 1 ? '1 open' : `${parts.open.length} open`}</span>}
        </span>
        <span className="tiny muted">Only you see your own list</span>
      </div>

      {items !== null && (archived ? (
        <p className="small muted" style={{ margin: '0 0 12px' }}>This project is archived, so new tasks cannot be added to it.</p>
      ) : (
        <form className="today-add" onSubmit={addTask}>
          <label className="sr-only" htmlFor="ptasks-add-title">Add a task to {project.name}</label>
          <input
            id="ptasks-add-title"
            ref={addInput}
            className="input"
            placeholder={`Add a task to ${project.name}`}
            value={title}
            maxLength={200}
            onChange={(e) => setTitle(e.target.value)}
          />
          <button type="submit" className="btn solid small" disabled={!title.trim() || adding || (when === 'pick' && !date)}>Add</button>
          <div className="today-add-options">
            <select className="select" aria-label="Due" value={when} onChange={(e) => setWhen(e.target.value)}>
              <option value="today">Today</option>
              <option value="tomorrow">Tomorrow</option>
              <option value="pick">Pick a date</option>
              <option value="none">No date yet</option>
            </select>
            {when === 'pick' && <input className="input" style={{ width: 'auto' }} type="date" aria-label="Due date" value={date} min={today} onChange={(e) => setDate(e.target.value)} />}
          </div>
        </form>
      ))}

      {note && (
        <div className="today-note" role="status">
          <span>{note.text}</span>
          <span className="today-note-actions">
            {note.fields && <button type="button" className="today-undo" onClick={undo}>Undo</button>}
          </span>
        </div>
      )}
      {error && <div className="notice error" role="alert" style={{ marginBottom: 12 }}>{error} <button type="button" className="today-undo" onClick={load}>Try again</button></div>}

      {items === null ? <Loading /> : (
        <>
          {parts.open.length === 0 ? (
            <div className="empty" style={{ padding: '20px 16px' }}>
              No open tasks in this project. {archived ? '' : 'Add one above, or ask the Assistant to add a task for it.'}
            </div>
          ) : (
            <ul className="today-list">{shown.map((i) => row(i))}</ul>
          )}
          {parts.open.length > MAX_SHOWN && (
            <div className="today-more">
              <button type="button" className="btn small" onClick={() => setShowAll((v) => !v)}>{showAll ? 'Show fewer' : `Show all ${parts.open.length}`}</button>
            </div>
          )}

          {parts.done.length > 0 && (
            <div className="today-quiet">
              <button type="button" className="today-toggle" aria-expanded={showDone} onClick={() => setShowDone((v) => !v)}>
                {`${parts.done.length} done recently`}{showDone ? ' (hide)' : ''}
              </button>
              {showDone && <ul className="today-list" style={{ marginTop: 6 }}>{parts.done.map((i) => row(i, { done: true }))}</ul>}
            </div>
          )}

          <div className="today-quiet">
            <Link to={`/tasks/history?project=${encodeURIComponent(project.id)}`} className="today-link">All finished tasks in this project</Link>
          </div>
        </>
      )}
    </section>
  );
}
