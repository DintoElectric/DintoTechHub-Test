import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../api.js';
import { useData } from '../data.jsx';
import { Loading } from '../shell/parts.jsx';
import { localToday, splitToday, tomorrowOf } from './todayLogic.js';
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

// What you need to do today: the open tasks, follow-ups and appointments from your own list (the one the
// Assistant keeps) that are due today or already late. Each one can be ticked off or moved to tomorrow.
export default function TodayTasks() {
  const { projects } = useData();
  const [items, setItems] = useState(null); // null while the first load is running
  const [today, setToday] = useState(localToday);
  const [error, setError] = useState('');
  const [busyId, setBusyId] = useState('');
  const [note, setNote] = useState(null);   // { id, text, fields } while an undo is on offer
  const [showAll, setShowAll] = useState(false);
  const [showUndated, setShowUndated] = useState(false);
  const timer = useRef(null);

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
  useEffect(() => () => clearTimeout(timer.current), []);

  const nameOf = (id) => projects.find((p) => p.id === id)?.name || '';
  const parts = useMemo(() => splitToday(items, today), [items, today]);
  const tomorrow = tomorrowOf(today);

  const offerUndo = (n) => {
    clearTimeout(timer.current);
    setNote(n);
    timer.current = setTimeout(() => setNote(null), 12000);
  };

  // The row changes at once; if the Hub says no, it comes back and the reason is shown.
  const change = async (item, fields, undoFields, text) => {
    const before = items;
    setBusyId(item.id);
    setItems(items.map((x) => (x.id === item.id ? { ...x, ...fields } : x)));
    try {
      const d = await api.put('/api/work', { id: item.id, ...fields });
      setItems(d.items || []);
      setError('');
      offerUndo({ id: item.id, text, fields: undoFields });
    } catch (err) {
      setItems(before);
      setError(err.message);
    } finally {
      setBusyId('');
    }
  };
  const markDone = (i) => change(i, { status: 'done' }, { status: 'open' }, `Marked done: “${i.title}”.`);
  const toTomorrow = (i) => change(i, { due: tomorrow }, { due: i.due }, `Moved “${i.title}” to tomorrow, ${shortLabel(tomorrow)}.`);
  const toToday = (i) => change(i, { due: today }, { due: '' }, `Set “${i.title}” for today.`);

  const undo = async () => {
    if (!note) return;
    const n = note;
    clearTimeout(timer.current);
    setNote(null);
    try {
      setItems((await api.put('/api/work', { id: n.id, ...n.fields })).items || []);
      setError('');
    } catch (err) {
      setError(err.message);
      load();
    }
  };

  const due = [...parts.overdue, ...parts.today];
  const shown = new Set((showAll ? due : due.slice(0, MAX_SHOWN)).map((i) => i.id));
  const groups = [
    { key: 'overdue', label: 'Overdue', rows: parts.overdue.filter((i) => shown.has(i.id)) },
    { key: 'today', label: 'Due today', rows: parts.today.filter((i) => shown.has(i.id)) },
  ].filter((g) => g.rows.length);

  const row = (i, { late = false, undated = false } = {}) => (
    <li key={i.id} className="today-row">
      <input type="checkbox" checked={false} onChange={() => markDone(i)} disabled={busyId === i.id} aria-label={`Mark done: ${i.title}`} />
      <div>
        <div className="today-title">{i.title}</div>
        <div className="tiny muted today-meta">
          {i.time && <span>{clock(i.time)}</span>}
          {late && <span className="today-late">Was due {shortLabel(i.due)}</span>}
          {i.kind !== 'task' && <span className="tag planned">{KIND[i.kind]}</span>}
          {nameOf(i.project) && <span>{nameOf(i.project)}</span>}
        </div>
      </div>
      {undated
        ? <button type="button" className="btn small today-move" onClick={() => toToday(i)} disabled={busyId === i.id}>Do today</button>
        : <button type="button" className="btn small today-move" onClick={() => toTomorrow(i)} disabled={busyId === i.id}>Move to tomorrow</button>}
    </li>
  );

  return (
    <section className="card" aria-labelledby="today-h">
      <div className="card-head">
        <span>
          <h2 id="today-h" style={{ display: 'inline' }}>Today</h2>
          <span className="small muted" style={{ marginLeft: 10 }}>{dayLabel(today)}</span>
        </span>
        <Link to="/assistant" className="small">Open Assistant</Link>
      </div>

      {note && (
        <div className="today-note" role="status">
          <span>{note.text}</span>
          <button type="button" className="today-undo" onClick={undo}>Undo</button>
        </div>
      )}
      {error && <div className="notice error" role="alert" style={{ marginBottom: 12 }}>{error} <button type="button" className="today-undo" onClick={load}>Try again</button></div>}

      {items === null ? <Loading /> : (
        <>
          {due.length === 0 ? (
            <div className="empty" style={{ padding: '20px 16px' }}>
              Nothing is due today. Ask the <Link to="/assistant">Assistant</Link> to add a task and it will show up here.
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
        </>
      )}
    </section>
  );
}
