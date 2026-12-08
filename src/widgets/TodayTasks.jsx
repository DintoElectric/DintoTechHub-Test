import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../api.js';
import { useData } from '../data.jsx';
import { Loading } from '../shell/parts.jsx';
import { isoOf, localToday, splitDone, splitToday, tomorrowOf } from './todayLogic.js';
import './today.css';

const dayLabel = (iso) => new Date(`${iso}T12:00:00`).toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric' });
const shortLabel = (iso) => new Date(`${iso}T12:00:00`).toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' });
const clock = (t) => {
  if (!/^\d{2}:\d{2}$/.test(t || '')) return '';
  const [h, m] = t.split(':').map(Number);
  return `${h % 12 === 0 ? 12 : h % 12}:${String(m).padStart(2, '0')} ${h >= 12 ? 'PM' : 'AM'}`;
};
const KIND = { followup: 'Follow-up', appointment: 'Appointment' };
const MAX_SHOWN = 8;
const MAX_DONE = 8;
const MAX_NOTE = 2000;   // the same limit the Hub enforces on saving
const NOTE_PAUSE = 1200; // a note saves this long after you stop typing, and when you click away

const without = (obj, key) => { const { [key]: _gone, ...rest } = obj; return rest; };

// What you need to do today: the open tasks, follow-ups and appointments from your own list (the one the
// Assistant keeps) that are due today or already late. Each one can be ticked off or moved to tomorrow,
// and each can carry a note (status updates, contact details, anything worth keeping with the task). Tasks
// finished in the last week stay listed underneath, so their notes can still be read and added to.
export default function TodayTasks() {
  const { projects } = useData();
  const [items, setItems] = useState(null); // null while the first load is running
  const [today, setToday] = useState(localToday);
  const [error, setError] = useState('');
  const [busyId, setBusyId] = useState('');
  const [note, setNote] = useState(null);   // { text, id?, fields? }: a message, with Undo when fields are given
  const [showAll, setShowAll] = useState(false);
  const [showUndated, setShowUndated] = useState(false);
  const [showDone, setShowDone] = useState(false);
  const [showAllDone, setShowAllDone] = useState(false);
  const [title, setTitle] = useState('');
  const [addFor, setAddFor] = useState('today');
  const [adding, setAdding] = useState(false);
  const [openNotes, setOpenNotes] = useState({}); // id -> true while that task's notes are showing
  const [drafts, setDrafts] = useState({});       // id -> the text being typed, until it is saved
  const [saved, setSaved] = useState({});         // id -> 'saving' | 'saved' | 'error'
  const timer = useRef(null);
  const addInput = useRef(null);
  const itemsRef = useRef(items);
  const noteTimers = useRef({});
  const justOpened = useRef('');                  // the task whose notes were just opened, to put the cursor there
  const pending = useRef({});                     // id -> typed text that has not been sent yet
  const queue = useRef(Promise.resolve());
  itemsRef.current = items;

  // Changes go to the Hub one at a time, in the order they were made. The Hub keeps your whole list in one
  // place, so two requests at once (a note saving as you press Move to tomorrow) could overwrite each other.
  const enqueue = (fn) => {
    const run = queue.current.then(fn, fn);
    queue.current = run.catch(() => {});
    return run;
  };
  const patch = (id, fields) => setItems((prev) => (prev || []).map((x) => (x.id === id ? { ...x, ...fields } : x)));

  const load = useCallback(async () => {
    setToday(localToday());
    try {
      setItems((await api.get('/api/work')).items || []);
      setError('');
    } catch (err) {
      setError(err.message);
      setItems((prev) => prev || []);
    }
  }, []);
  useEffect(() => { load(); }, [load]);

  // Pick up anything added in the Assistant (here or on another device), and a new day.
  useEffect(() => {
    const again = () => { if (document.visibilityState === 'visible') load(); };
    document.addEventListener('visibilitychange', again);
    window.addEventListener('focus', again);
    return () => { document.removeEventListener('visibilitychange', again); window.removeEventListener('focus', again); };
  }, [load]);

  // Leaving the page with a note half-typed still saves it.
  useEffect(() => () => {
    clearTimeout(timer.current);
    Object.values(noteTimers.current).forEach(clearTimeout);
    Object.entries(pending.current).forEach(([id, text]) => { api.put('/api/work', { id, notes: text.trim() }).catch(() => {}); });
  }, []);

  const nameOf = (id) => projects.find((p) => p.id === id)?.name || '';
  const parts = useMemo(() => splitToday(items, today), [items, today]);
  const tomorrow = tomorrowOf(today);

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
    setShowDone(true); // so the finished task can be seen landing in the list below, notes and all
    return change(i, { status: 'done' }, { status: 'open' }, `Marked done: “${i.title}”.`, { completedAt: new Date().toISOString() });
  };
  const reopen = (i) => change(i, { status: 'open' }, { status: 'done' }, `Reopened “${i.title}”.`, { completedAt: undefined });
  const toTomorrow = (i) => change(i, { due: tomorrow }, { due: i.due }, `Moved “${i.title}” to tomorrow, ${shortLabel(tomorrow)}.`);
  const toToday = (i) => change(i, { due: today }, { due: '' }, `Set “${i.title}” for today.`);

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

  // ---- Adding a task ----
  const addTask = async (e) => {
    e.preventDefault();
    const text = title.trim();
    if (!text || adding) return;
    const due = addFor === 'tomorrow' ? tomorrow : today;
    setAdding(true);
    try {
      const d = await enqueue(() => api.post('/api/work', { kind: 'task', title: text, due }));
      setItems((prev) => [...(prev || []), d.item]);
      setTitle('');
      setError('');
      if (parts.overdue.length + parts.today.length >= MAX_SHOWN) setShowAll(true);
      if (due !== today) offerUndo({ text: `Added “${text}” for tomorrow, ${shortLabel(tomorrow)}.` });
      else setNote(null);
      addInput.current?.focus();
    } catch (err) {
      setError(err.message);
    } finally {
      setAdding(false);
    }
  };

  // ---- Notes ----
  const mark = (id, state) => setSaved((s) => ({ ...s, [id]: state }));
  // Sends the text to the Hub. `final` is true when you have clicked away, so the typed text can be dropped
  // in favor of the saved copy; while you are still typing it stays, so the cursor never jumps.
  const saveNotes = (id, text, final) => {
    clearTimeout(noteTimers.current[id]);
    delete noteTimers.current[id];
    delete pending.current[id];
    const clean = text.trim();
    const current = itemsRef.current?.find((x) => x.id === id);
    if (!current) return;
    const before = current.notes || '';
    if (clean === before) {
      if (final) setDrafts((d) => without(d, id));
      return;
    }
    mark(id, 'saving');
    patch(id, { notes: clean });
    enqueue(() => api.put('/api/work', { id, notes: clean })).then(
      () => {
        mark(id, 'saved');
        if (final) setDrafts((d) => (d[id] !== undefined && d[id].trim() === clean ? without(d, id) : d));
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
    clearTimeout(noteTimers.current[id]);
    noteTimers.current[id] = setTimeout(() => saveNotes(id, text, false), NOTE_PAUSE);
  };
  const toggleNotes = (id) => {
    if (openNotes[id]) {
      setOpenNotes((o) => without(o, id));
      setDrafts((d) => without(d, id));
      setSaved((s) => without(s, id));
    } else {
      justOpened.current = id;
      setOpenNotes((o) => ({ ...o, [id]: true }));
    }
  };
  // Opening a note puts the cursor after the existing text, ready to add the next update. Only a click on the
  // toggle does this: a note that merely reappears (a task moving between lists) never grabs the cursor.
  useEffect(() => {
    const id = justOpened.current;
    if (!id) return;
    justOpened.current = '';
    const el = document.querySelector(`#today-notes-${id} textarea`);
    if (el) { el.focus(); el.setSelectionRange(el.value.length, el.value.length); }
  }, [openNotes]);

  const doneRecent = useMemo(() => splitDone(items, today), [items, today]);
  const doneShown = showAllDone ? doneRecent : doneRecent.slice(0, MAX_DONE);
  const doneLabel = (i) => {
    const when = new Date(i.completedAt);
    if (isoOf(when) === today) return `Done today, ${when.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' })}`;
    return `Done ${shortLabel(isoOf(when))}`;
  };

  const due = [...parts.overdue, ...parts.today];
  const shown = new Set((showAll ? due : due.slice(0, MAX_SHOWN)).map((i) => i.id));
  const groups = [
    { key: 'overdue', label: 'Overdue', rows: parts.overdue.filter((i) => shown.has(i.id)) },
    { key: 'today', label: 'Due today', rows: parts.today.filter((i) => shown.has(i.id)) },
  ].filter((g) => g.rows.length);

  const statusText = { saving: 'Saving…', saved: 'Saved', error: 'Not saved. Your text is still here.' };

  const row = (i, { late = false, undated = false, done = false } = {}) => {
    const hasNotes = !!(i.notes && i.notes.trim());
    const isOpen = !!openNotes[i.id];
    const text = drafts[i.id] ?? i.notes ?? '';
    return (
      <li key={i.id} className={`today-row${done ? ' done' : ''}`}>
        <input type="checkbox" checked={done} onChange={() => (done ? reopen(i) : markDone(i))} disabled={busyId === i.id} aria-label={`${done ? 'Reopen' : 'Mark done'}: ${i.title}`} />
        <div>
          <div className="today-title">{i.title}</div>
          <div className="tiny muted today-meta">
            {done && i.completedAt && <span>{doneLabel(i)}</span>}
            {!done && i.time && <span>{clock(i.time)}</span>}
            {late && <span className="today-late">Was due {shortLabel(i.due)}</span>}
            {i.kind !== 'task' && <span className="tag planned">{KIND[i.kind]}</span>}
            {nameOf(i.project) && <span>{nameOf(i.project)}</span>}
            <button
              type="button"
              className={`today-notes-toggle${hasNotes ? ' has' : ''}${isOpen ? ' open' : ''}`}
              aria-expanded={isOpen}
              aria-controls={`today-notes-${i.id}`}
              aria-label={`${isOpen ? 'Hide' : 'Show'} notes for ${i.title}${hasNotes ? ' (has notes)' : ''}`}
              onClick={() => toggleNotes(i.id)}
            >
              {hasNotes ? 'Notes' : 'Add notes'}
            </button>
          </div>
        </div>
        {done ? null : undated
          ? <button type="button" className="btn small today-move" onClick={() => toToday(i)} disabled={busyId === i.id}>Do today</button>
          : <button type="button" className="btn small today-move" onClick={() => toTomorrow(i)} disabled={busyId === i.id}>Move to tomorrow</button>}
        {isOpen && (
          <div className="today-notes" id={`today-notes-${i.id}`}>
            <textarea
              className="textarea"
              aria-label={`Notes for ${i.title}`}
              placeholder="Status updates, contacts, anything to keep with this task"
              maxLength={MAX_NOTE}
              value={text}
              onChange={(e) => typeNote(i.id, e.target.value)}
              onBlur={(e) => saveNotes(i.id, e.target.value, true)}
            />
            <div className="tiny muted today-notes-foot">
              <span className={saved[i.id] === 'error' ? 'today-late' : ''} role="status">{statusText[saved[i.id]] || ''}</span>
              {text.length > MAX_NOTE - 200 && <span>{text.length} of {MAX_NOTE}</span>}
            </div>
          </div>
        )}
      </li>
    );
  };

  return (
    <section className="card" aria-labelledby="today-h">
      <div className="card-head">
        <span>
          <h2 id="today-h" style={{ display: 'inline' }}>Today</h2>
          <span className="small muted" style={{ marginLeft: 10 }}>{dayLabel(today)}</span>
        </span>
        <Link to="/assistant" className="small">Open Assistant</Link>
      </div>

      {items !== null && (
        <form className="today-add" onSubmit={addTask}>
          <label className="sr-only" htmlFor="today-add-title">Add a task</label>
          <input
            id="today-add-title"
            ref={addInput}
            className="input"
            placeholder="Add a task"
            value={title}
            maxLength={200}
            onChange={(e) => setTitle(e.target.value)}
          />
          <select className="select" aria-label="Due" value={addFor} onChange={(e) => setAddFor(e.target.value)}>
            <option value="today">Today</option>
            <option value="tomorrow">Tomorrow</option>
          </select>
          <button type="submit" className="btn solid small" disabled={!title.trim() || adding}>Add</button>
        </form>
      )}

      {note && (
        <div className="today-note" role="status">
          <span>{note.text}</span>
          {note.fields && <button type="button" className="today-undo" onClick={undo}>Undo</button>}
        </div>
      )}
      {error && <div className="notice error" role="alert" style={{ marginBottom: 12 }}>{error} <button type="button" className="today-undo" onClick={load}>Try again</button></div>}

      {items === null ? <Loading /> : (
        <>
          {due.length === 0 ? (
            <div className="empty" style={{ padding: '20px 16px' }}>
              Nothing is due today. Add a task above, or ask the <Link to="/assistant">Assistant</Link> to add one.
            </div>
          ) : (
            groups.map((g) => (
              <div key={g.key} className="today-group">
                <h3 className={`today-label${g.key === 'overdue' ? ' late' : ''}`}>{g.label}</h3>
                <ul className="today-list">{g.rows.map((i) => row(i, { late: g.key === 'overdue' }))}</ul>
              </div>
            ))
          )}

          {due.length > MAX_SHOWN && (
            <div className="today-more">
              <button type="button" className="btn small" onClick={() => setShowAll((v) => !v)}>{showAll ? 'Show fewer' : `Show all ${due.length}`}</button>
            </div>
          )}

          {parts.undated.length > 0 && (
            <div className="today-quiet">
              <button type="button" className="today-toggle" aria-expanded={showUndated} onClick={() => setShowUndated((v) => !v)}>
                {parts.undated.length === 1 ? '1 task has no date' : `${parts.undated.length} tasks have no date`}{showUndated ? ' (hide)' : ''}
              </button>
              {showUndated && (
                <ul className="today-list" style={{ marginTop: 6 }}>{parts.undated.map((i) => row(i, { undated: true }))}</ul>
              )}
            </div>
          )}

          {doneRecent.length > 0 && (
            <div className="today-quiet">
              <button type="button" className="today-toggle" aria-expanded={showDone} onClick={() => setShowDone((v) => !v)}>
                {`${doneRecent.length} done recently`}{showDone ? ' (hide)' : ''}
              </button>
              {showDone && (
                <>
                  <ul className="today-list" style={{ marginTop: 6 }}>{doneShown.map((i) => row(i, { done: true }))}</ul>
                  {doneRecent.length > MAX_DONE && (
                    <div className="today-more">
                      <button type="button" className="btn small" onClick={() => setShowAllDone((v) => !v)}>{showAllDone ? 'Show fewer' : `Show all ${doneRecent.length}`}</button>
                    </div>
                  )}
                </>
              )}
            </div>
          )}
        </>
      )}
    </section>
  );
}
