import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../api.js';
import { useData } from '../data.jsx';
import { Loading } from '../shell/parts.jsx';
import { titleCase } from '../hooks.js';
import { WEEKDAYS, describeRule, nextOn, ordinal } from '../../shared/repeats.js';
import { chainOf, isoOf, linkedIds, localToday, parentTitleOf, splitDone, splitToday, tomorrowOf } from './todayLogic.js';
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
const DAYS_OF_MONTH = Array.from({ length: 31 }, (_, n) => n + 1);

const without = (obj, key) => { const { [key]: _gone, ...rest } = obj; return rest; };

// What you need to do today: the open tasks, follow-ups and appointments from your own list (the one the
// Assistant keeps) that are due today or already late. Each one can be ticked off or moved to tomorrow,
// and each can carry a note (status updates, contact details, anything worth keeping with the task). Tasks
// finished in the last week stay listed underneath, so their notes can still be read and added to.
//
// Tasks can also be given to other people. A task you give goes on their list (they see it, marked "From you", the next
// time they open the Hub) and you follow it under "assigned to others": still open, late, or done, with the notes they
// wrote. A task on your own list can be given to someone else, or sent back to whoever gave it to you.
//
// A task can belong to a project: pick one when adding it, or click the project (or "Add project") on a task to change it.
// The same tasks are listed, with the ones due later too, on each project's own page.
//
// Two more things live here:
//  - A task can repeat: on a day of the month ("the 10th") or a day of the week ("Monday"). The Hub makes a
//    fresh task for each day it applies, so it shows up in this box on that day.
//  - A finished task can have a next step built on it. The steps stay linked, and each task can show the
//    whole chain with what was noted along the way.
export default function TodayTasks() {
  const { projects } = useData();
  const [items, setItems] = useState(null); // null while the first load is running
  const [repeats, setRepeats] = useState([]);
  const [people, setPeople] = useState([]);       // everyone else a task can be given to: { username, profile }
  const [assigned, setAssigned] = useState([]);   // the tasks this person gave to others, with their live status
  const [today, setToday] = useState(localToday);
  const [error, setError] = useState('');
  const [busyId, setBusyId] = useState('');
  const [note, setNote] = useState(null);   // { text, id?, fields?, next? }: a message, with Undo when fields are given
  const [showAll, setShowAll] = useState(false);
  const [showUndated, setShowUndated] = useState(false);
  const [showDone, setShowDone] = useState(false);
  const [showAllDone, setShowAllDone] = useState(false);
  const [showRepeats, setShowRepeats] = useState(false);
  const [showAssigned, setShowAssigned] = useState(false);
  const [openAssignedNotes, setOpenAssignedNotes] = useState({});
  const [assignTo, setAssignTo] = useState('');   // '' keeps a new task on your own list
  const [handFor, setHandFor] = useState('');     // the task being given to someone else
  const [handTo, setHandTo] = useState('');
  const [handBusy, setHandBusy] = useState(false);
  const [confirmStop, setConfirmStop] = useState('');
  const [title, setTitle] = useState('');
  const [addFor, setAddFor] = useState('today');
  const [addProject, setAddProject] = useState(''); // '' = not in a project; kept between tasks so several can go in one project
  const [projFor, setProjFor] = useState('');       // the task whose project is being changed
  const [repeatOn, setRepeatOn] = useState(false);
  const [repType, setRepType] = useState('monthly');
  const [repMonthDay, setRepMonthDay] = useState(() => Number(localToday().slice(8)));
  const [repWeekday, setRepWeekday] = useState(() => new Date().getDay());
  const [adding, setAdding] = useState(false);
  const [openNotes, setOpenNotes] = useState({}); // id -> true while that task's notes are showing
  const [openChain, setOpenChain] = useState({}); // id -> true while that task's chain is showing
  const [drafts, setDrafts] = useState({});       // id -> the text being typed, until it is saved
  const [saved, setSaved] = useState({});         // id -> 'saving' | 'saved' | 'error'
  const [nextFor, setNextFor] = useState('');     // the finished task a next step is being written for
  const [nextTitle, setNextTitle] = useState('');
  const [nextWhen, setNextWhen] = useState('today');
  const [nextDate, setNextDate] = useState('');
  const [nextBusy, setNextBusy] = useState(false);
  const timer = useRef(null);
  const addInput = useRef(null);
  const itemsRef = useRef(items);
  const noteTimers = useRef({});
  const justOpened = useRef('');                  // the task whose notes were just opened, to put the cursor there
  const pending = useRef({});                     // id -> typed text that has not been sent yet
  const queue = useRef(Promise.resolve());
  const edits = useRef(0);                        // counts changes made on this page, so a refresh never undoes one
  itemsRef.current = items;

  // Everything sent to the Hub goes one at a time, in the order it was made. The Hub keeps your whole list in
  // one place, so two requests at once (a note saving as you press Move to tomorrow) could overwrite each other.
  const enqueue = useCallback((fn) => {
    const run = queue.current.then(fn, fn);
    queue.current = run.catch(() => {});
    return run;
  }, []);
  // A change to the list on this page, shown at once.
  const edit = (fn) => { edits.current += 1; setItems(fn); };
  const patch = (id, fields) => edit((prev) => (prev || []).map((x) => (x.id === id ? { ...x, ...fields } : x)));

  const load = useCallback(async function run() {
    const day = localToday();
    setToday(day);
    const before = edits.current;
    try {
      // Sending today's date lets the Hub create any repeating task that has come due before it answers.
      const d = await enqueue(() => api.get(`/api/work?today=${day}`));
      if (edits.current !== before) { run(); return; } // something changed while this was on its way: ask again
      setItems(d.items || []);
      setRepeats(d.repeats || []);
      setError('');
    } catch (err) {
      setError(err.message);
      setItems((prev) => prev || []);
      return;
    }
    try {
      const a = await enqueue(() => api.get('/api/work/assign'));
      setPeople(a.people || []);
      setAssigned(a.assigned || []);
    } catch { /* the rest of the box works without it */ }
  }, [enqueue]);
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
  // Active projects a task can be put in, A to Z.
  const pickable = useMemo(
    () => projects.filter((p) => p.status !== 'archived').sort((a, b) => a.name.localeCompare(b.name)),
    [projects],
  );
  // A task already in an archived project still shows it in its own picker.
  const archivedOf = (id) => {
    const p = projects.find((x) => x.id === id);
    return p && p.status === 'archived' ? p : null;
  };
  const inProject = addProject ? ` in ${nameOf(addProject)}` : '';
  const parts = useMemo(() => splitToday(items, today), [items, today]);
  const linked = useMemo(() => linkedIds(items), [items]);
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
      offerUndo({ id: item.id, text, fields: undoFields, next: fields.status === 'done' ? item.id : '' });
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

  // ---- Adding a task, or a task that repeats ----
  const rule = repType === 'monthly' ? { type: 'monthly', day: Number(repMonthDay) } : { type: 'weekly', day: Number(repWeekday) };
  const addTask = async (e) => {
    e.preventDefault();
    const text = title.trim();
    if (!text || adding) return;
    setAdding(true);
    try {
      if (repeatOn) {
        const d = await enqueue(() => api.post('/api/work/repeats', { title: text, repeat: rule, today, project: addProject }));
        edits.current += 1;
        setItems(d.items || []);
        setRepeats(d.repeats || []);
        const first = nextOn(rule, today);
        offerUndo({ text: `Added “${text}”${inProject}. ${describeRule(rule)}. ${first === today ? 'Today\'s task is already in the list below.' : `The first one will show up on ${shortLabel(first)}.`}` });
        // The next task starts from a clean form: not repeating, monthly, on today's day.
        setRepeatOn(false);
        setRepType('monthly');
        setRepMonthDay(Number(today.slice(8)));
        setRepWeekday(new Date(`${today}T12:00:00`).getDay());
        setShowRepeats(true);
      } else if (assignTo) {
        const due = addFor === 'tomorrow' ? tomorrow : today;
        const d = await enqueue(() => api.post('/api/work/assign', { to: assignTo, title: text, due, project: addProject }));
        setAssigned(d.assigned || []);
        setShowAssigned(true);
        offerUndo({ text: `Gave “${text}”${inProject} to ${titleCase(d.person.username)}, due ${due === today ? 'today' : `tomorrow, ${shortLabel(tomorrow)}`}. It will be on their list the next time they open the Hub.` });
        setAssignTo('');
      } else {
        const due = addFor === 'tomorrow' ? tomorrow : today;
        const d = await enqueue(() => api.post('/api/work', { kind: 'task', title: text, due, project: addProject }));
        edit((prev) => [...(prev || []), d.item]);
        if (due !== today) offerUndo({ text: `Added “${text}”${inProject} for tomorrow, ${shortLabel(tomorrow)}.` });
        else setNote(null);
      }
      if (!assignTo && !repeatOn && parts.overdue.length + parts.today.length >= MAX_SHOWN) setShowAll(true);
      setTitle('');
      setError('');
      addInput.current?.focus();
    } catch (err) {
      setError(err.message);
    } finally {
      setAdding(false);
    }
  };

  const stopRepeat = async (r) => {
    setConfirmStop('');
    try {
      const d = await enqueue(() => api.del('/api/work/repeats', { id: r.id }));
      setRepeats(d.repeats || []);
      setError('');
      offerUndo({ text: `Stopped repeating “${r.title}”. Tasks it already made are still on your list.` });
    } catch (err) {
      setError(err.message);
    }
  };

  // ---- Putting a task in a project, moving it to another, or taking it out ----
  const startProject = (id) => { setProjFor(id); setNote(null); };
  const setProject = (i, value) => {
    setProjFor('');
    if (value === (i.project || '')) return undefined;
    const text = value
      ? `Put “${i.title}” in ${nameOf(value)}.`
      : `Took “${i.title}” out of ${nameOf(i.project) || 'its project'}.`;
    // A task that came from an archived project cannot be put back in it, so there is no Undo for that one.
    return change(i, { project: value }, archivedOf(i.project) ? null : { project: i.project || '' }, text);
  };

  // ---- A next step built on a finished task ----
  const startNext = (id) => {
    setShowDone(true);
    setNextFor(id);
    setNextTitle('');
    setNextWhen('today');
    setNextDate('');
    setNote(null);
  };
  const closeNext = () => setNextFor('');
  useEffect(() => {
    if (nextFor) document.getElementById(`today-next-${nextFor}`)?.scrollIntoView?.({ block: 'nearest' });
  }, [nextFor]);

  const addNext = async (e, parent) => {
    e.preventDefault();
    const text = nextTitle.trim();
    const dueDay = { today, tomorrow, pick: nextDate, none: '' }[nextWhen];
    if (!text || nextBusy || (nextWhen === 'pick' && !nextDate)) return;
    setNextBusy(true);
    try {
      const d = await enqueue(() => api.post('/api/work', { kind: 'task', title: text, due: dueDay, parentId: parent.id }));
      edit((prev) => [...(prev || []), d.item]);
      closeNext();
      setError('');
      if (dueDay === today && parts.overdue.length + parts.today.length >= MAX_SHOWN) setShowAll(true);
      const when = !dueDay ? 'with no date yet (find it under “tasks have no date”)' : dueDay === today ? 'due today' : `due ${shortLabel(dueDay)}`;
      offerUndo({ text: `Added the next step “${text}” after “${parent.title}”, ${when}.` });
    } catch (err) {
      setError(err.message);
    } finally {
      setNextBusy(false);
    }
  };

  // ---- Giving a task from your own list to someone else, or sending it back ----
  const startHand = (id) => { setHandFor(id); setHandTo(''); setNote(null); };
  const closeHand = () => { setHandFor(''); setHandTo(''); };
  const sameName = (a, b) => !!a && !!b && String(a).toLowerCase() === String(b).toLowerCase();
  const handOff = async (e, item) => {
    e.preventDefault();
    if (!handTo || handBusy) return;
    setHandBusy(true);
    try {
      // A note typed a moment ago goes along with the task, so it is sent first.
      if (pending.current[item.id] !== undefined) saveNotes(item.id, pending.current[item.id], true);
      const d = await enqueue(() => api.put('/api/work/assign', { id: item.id, to: handTo }));
      edits.current += 1;
      setItems(d.items || []);
      setAssigned(d.assigned || []);
      closeHand();
      setError('');
      const who = titleCase(d.person.username);
      if (d.sentBack) offerUndo({ text: `Sent “${item.title}” back to ${who}.` });
      else {
        setShowAssigned(true);
        offerUndo({ text: `Gave “${item.title}” to ${who}. It will be on their list the next time they open the Hub.` });
      }
    } catch (err) {
      setError(err.message);
    } finally {
      setHandBusy(false);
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
  const toggleChain = (id) => setOpenChain((o) => (o[id] ? without(o, id) : { ...o, [id]: true }));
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
  // Tasks given to others: the open ones, then the ones finished in the last week.
  const assignedOpen = assigned.filter((a) => a.status !== 'done');
  const assignedShown = [...assignedOpen, ...splitDone(assigned, today)];
  const assignedLate = assignedOpen.filter((a) => a.due && a.due < today).length;
  const assignedStatus = (a) => {
    if (a.status === 'done') {
      const when = new Date(a.completedAt);
      return `Done ${shortLabel(isoOf(when))}, ${when.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' })}`;
    }
    if (a.pending) return `${titleCase(a.to)} has not opened the Hub yet`;
    if (a.due && a.due < today) return `Late: was due ${shortLabel(a.due)}`;
    return a.due ? `Due ${a.due === today ? 'today' : shortLabel(a.due)}` : 'No date';
  };
  const stepLabel = (s) => {
    if (s.missing) return 'An earlier step that is no longer on your list';
    if (s.status === 'done') {
      const when = new Date(s.completedAt);
      return s.completedAt && !Number.isNaN(when.getTime()) ? `Done ${shortLabel(isoOf(when))}` : 'Done';
    }
    return s.due ? `Due ${shortLabel(s.due)}` : 'No date yet';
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
    const after = parentTitleOf(items, i);
    const steps = linked.has(i.id) && openChain[i.id] ? chainOf(items, i.id) : null;
    const chainSize = linked.has(i.id) ? (chainOf(items, i.id) || []).length : 0;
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
            {done ? (
              nameOf(i.project) && <span>{nameOf(i.project)}</span>
            ) : (
              <button
                type="button"
                className={`today-project${i.project && nameOf(i.project) ? ' set' : ''}`}
                aria-expanded={projFor === i.id}
                aria-controls={`today-project-${i.id}`}
                aria-label={`${nameOf(i.project) ? `Project: ${nameOf(i.project)}. Change the project` : 'Put in a project'} for ${i.title}`}
                onClick={() => (projFor === i.id ? setProjFor('') : startProject(i.id))}
              >
                {nameOf(i.project) || 'Add project'}
              </button>
            )}
            {i.repeatLabel && <span className="tag planned" title="This task comes from a repeating task">Repeats · {i.repeatLabel}</span>}
            {i.assignedBy && <span className="tag planned today-from" title={`Given to you by ${titleCase(i.assignedBy)}`}>From {titleCase(i.assignedBy)}{i.passedBy ? `, passed on by ${titleCase(i.passedBy)}` : ''}</span>}
            {i.returnedBy && <span className="tag planned today-from" title={`${titleCase(i.returnedBy)} sent this back to you`}>Sent back by {titleCase(i.returnedBy)}</span>}
            {after && <span className="today-after" title={`Next step after: ${after}`}>After “{after}”</span>}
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
            {chainSize > 1 && (
              <button
                type="button"
                className={`today-notes-toggle${openChain[i.id] ? ' open' : ''}`}
                aria-expanded={!!openChain[i.id]}
                aria-controls={`today-chain-${i.id}`}
                aria-label={`${openChain[i.id] ? 'Hide' : 'Show'} the chain of linked tasks for ${i.title}`}
                onClick={() => toggleChain(i.id)}
              >
                Chain ({chainSize})
              </button>
            )}
            {done && (
              <button
                type="button"
                className="today-notes-toggle today-next-toggle"
                aria-expanded={nextFor === i.id}
                aria-label={`Add a next step after ${i.title}`}
                onClick={() => (nextFor === i.id ? closeNext() : startNext(i.id))}
              >
                Add next step
              </button>
            )}
          </div>
        </div>
        {done ? null : (
          <div className="today-actions">
            {undated
              ? <button type="button" className="btn small today-move" onClick={() => toToday(i)} disabled={busyId === i.id}>Do today</button>
              : <button type="button" className="btn small today-move" onClick={() => toTomorrow(i)} disabled={busyId === i.id}>Move to tomorrow</button>}
            {people.length > 0 && i.kind !== 'appointment' && (
              <button
                type="button"
                className="btn small today-handoff-toggle"
                aria-expanded={handFor === i.id}
                aria-label={`${i.assignedBy ? 'Reassign or send back' : 'Give to someone else'}: ${i.title}`}
                onClick={() => (handFor === i.id ? closeHand() : startHand(i.id))}
              >
                {i.assignedBy ? 'Reassign' : 'Assign'}
              </button>
            )}
          </div>
        )}
        {steps && (
          <div className="today-chain" id={`today-chain-${i.id}`}>
            <ol className="today-chain-list">
              {steps.map((s) => (
                <li key={s.id} className={`today-chain-step${s.current ? ' current' : ''}${s.status === 'done' ? ' finished' : ''}`} style={{ marginLeft: Math.min(s.depth, 5) * 14 }}>
                  <div className="today-chain-title">{s.title}{s.current && <span className="muted"> (this task)</span>}</div>
                  <div className="tiny muted">{stepLabel(s)}</div>
                  {s.notes && !s.current && <div className="tiny today-chain-notes">{s.notes}</div>}
                </li>
              ))}
            </ol>
          </div>
        )}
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
            {i.assignedBy && <div className="tiny muted today-notes-who">{titleCase(i.assignedBy)} can read these notes.</div>}
            <div className="tiny muted today-notes-foot">
              <span className={saved[i.id] === 'error' ? 'today-late' : ''} role="status">{statusText[saved[i.id]] || ''}</span>
              {text.length > MAX_NOTE - 200 && <span>{text.length} of {MAX_NOTE}</span>}
            </div>
          </div>
        )}
        {done && nextFor === i.id && (
          <form className="today-next" id={`today-next-${i.id}`} onSubmit={(e) => addNext(e, i)}>
            <div className="tiny muted">Next step after “{i.title}”</div>
            <input className="input" aria-label="Next step" placeholder="What happens next?" value={nextTitle} maxLength={200} autoFocus onChange={(e) => setNextTitle(e.target.value)} />
            <div className="today-next-row">
              <select className="select" aria-label="When is the next step due" value={nextWhen} onChange={(e) => setNextWhen(e.target.value)}>
                <option value="today">Today</option>
                <option value="tomorrow">Tomorrow</option>
                <option value="pick">Pick a date</option>
                <option value="none">No date yet</option>
              </select>
              {nextWhen === 'pick' && <input className="input" type="date" aria-label="Due date" value={nextDate} min={today} onChange={(e) => setNextDate(e.target.value)} />}
              <button type="submit" className="btn solid small" disabled={!nextTitle.trim() || nextBusy || (nextWhen === 'pick' && !nextDate)}>Add next step</button>
              <button type="button" className="btn small" onClick={closeNext}>Cancel</button>
            </div>
          </form>
        )}
        {!done && projFor === i.id && (
          <div className="today-next today-project-edit" id={`today-project-${i.id}`}>
            <div className="tiny muted">Which project is “{i.title}” for?</div>
            <div className="today-next-row">
              <select className="select" aria-label={`Project for ${i.title}`} value={i.project || ''} autoFocus onChange={(e) => setProject(i, e.target.value)}>
                <option value="">No project</option>
                {archivedOf(i.project) && <option value={i.project}>{archivedOf(i.project).name} (archived)</option>}
                {pickable.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
              </select>
              <button type="button" className="btn small" onClick={() => setProjFor('')}>Close</button>
            </div>
          </div>
        )}
        {!done && handFor === i.id && (
          <form className="today-next today-handoff" id={`today-handoff-${i.id}`} onSubmit={(e) => handOff(e, i)}>
            <div className="tiny muted">{i.assignedBy ? `Pass on or send back “${i.title}”` : `Give “${i.title}” to someone else`}. It leaves your list.</div>
            <div className="today-next-row">
              <select className="select" aria-label="Give it to" value={handTo} autoFocus onChange={(e) => setHandTo(e.target.value)}>
                <option value="">Choose a person</option>
                {people.map((p) => (
                  <option key={p.username} value={p.username}>
                    {titleCase(p.username)}{p.profile ? ` (${p.profile})` : ''}{sameName(p.username, i.assignedBy) ? ' · gave it to you' : ''}
                  </option>
                ))}
              </select>
              <button type="submit" className="btn solid small" disabled={!handTo || handBusy}>{sameName(handTo, i.assignedBy) ? 'Send back' : 'Give'}</button>
              <button type="button" className="btn small" onClick={closeHand}>Cancel</button>
            </div>
          </form>
        )}
      </li>
    );
  };

  const firstOne = nextOn(rule, today);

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
            placeholder={repeatOn ? 'Add a repeating task' : assignTo ? `Give a task to ${titleCase(assignTo)}` : 'Add a task'}
            value={title}
            maxLength={200}
            onChange={(e) => setTitle(e.target.value)}
          />
          <button type="submit" className="btn solid small" disabled={!title.trim() || adding}>Add</button>
          <div className="today-add-options">
            <label className="today-repeat-toggle">
              <input type="checkbox" checked={repeatOn} disabled={!!assignTo} onChange={(e) => { setRepeatOn(e.target.checked); if (e.target.checked) setAssignTo(''); }} />
              <span>Repeats</span>
            </label>
            {!repeatOn && (
              <select className="select" aria-label="Due" value={addFor} onChange={(e) => setAddFor(e.target.value)}>
                <option value="today">Today</option>
                <option value="tomorrow">Tomorrow</option>
              </select>
            )}
            {pickable.length > 0 && (
              <select className="select today-project-pick" aria-label="Project" value={addProject} onChange={(e) => setAddProject(e.target.value)}>
                <option value="">No project</option>
                {pickable.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
              </select>
            )}
            {!repeatOn && people.length > 0 && (
              <select className="select" aria-label="Assign to" value={assignTo} onChange={(e) => setAssignTo(e.target.value)}>
                <option value="">For me</option>
                {people.map((p) => <option key={p.username} value={p.username}>For {titleCase(p.username)}{p.profile ? ` (${p.profile})` : ''}</option>)}
              </select>
            )}
            {repeatOn && (
              <>
                <select className="select" aria-label="How often" value={repType} onChange={(e) => setRepType(e.target.value)}>
                  <option value="monthly">Every month</option>
                  <option value="weekly">Every week</option>
                </select>
                {repType === 'monthly' ? (
                  <label className="today-repeat-day">
                    <span>on day</span>
                    <select className="select" aria-label="Day of the month" value={repMonthDay} onChange={(e) => setRepMonthDay(Number(e.target.value))}>
                      {DAYS_OF_MONTH.map((d) => <option key={d} value={d}>{d}</option>)}
                    </select>
                  </label>
                ) : (
                  <label className="today-repeat-day">
                    <span>on</span>
                    <select className="select" aria-label="Day of the week" value={repWeekday} onChange={(e) => setRepWeekday(Number(e.target.value))}>
                      {WEEKDAYS.map((name, d) => <option key={name} value={d}>{name}</option>)}
                    </select>
                  </label>
                )}
                <span className="tiny muted today-hint">
                  {repType === 'monthly' && repMonthDay >= 29 ? `${ordinal(repMonthDay)} of the month, or the last day of a shorter month. ` : ''}
                  {firstOne === today ? 'First one: today.' : `First one: ${shortLabel(firstOne)}.`}
                </span>
              </>
            )}
          </div>
        </form>
      )}

      {note && (
        <div className="today-note" role="status">
          <span>{note.text}</span>
          <span className="today-note-actions">
            {note.next && <button type="button" className="today-undo" onClick={() => startNext(note.next)}>Add next step</button>}
            {note.fields && <button type="button" className="today-undo" onClick={undo}>Undo</button>}
          </span>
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

          <div className="today-quiet">
            <Link to="/tasks/history" className="today-link">Task history: every finished task, searchable</Link>
          </div>

          {assignedShown.length > 0 && (
            <div className="today-quiet">
              <button type="button" className="today-toggle" aria-expanded={showAssigned} onClick={() => setShowAssigned((v) => !v)}>
                {`${assignedShown.length} assigned to others`}{assignedLate ? ` (${assignedLate} late)` : ''}{showAssigned ? ' (hide)' : ''}
              </button>
              {showAssigned && (
                <ul className="today-list today-assigned" style={{ marginTop: 6 }}>
                  {assignedShown.map((a) => {
                    const late = a.status !== 'done' && !a.pending && a.due && a.due < today;
                    const open = !!openAssignedNotes[a.id];
                    return (
                      <li key={a.id} className={`today-assigned-row${a.status === 'done' ? ' done' : ''}`}>
                        <div className="today-title">{a.title}</div>
                        <div className="tiny muted today-meta">
                          <span>To {titleCase(a.to)}{a.toProfile ? ` (${a.toProfile})` : ''}</span>
                          {nameOf(a.project) && <span>{nameOf(a.project)}</span>}
                          <span className={late ? 'today-late' : ''}>{assignedStatus(a)}</span>
                          {a.passedBy && <span>Passed on by {titleCase(a.passedBy)}</span>}
                          {a.notes && (
                            <button
                              type="button"
                              className={`today-notes-toggle has${open ? ' open' : ''}`}
                              aria-expanded={open}
                              aria-controls={`today-assigned-notes-${a.id}`}
                              aria-label={`${open ? 'Hide' : 'Show'} the notes ${titleCase(a.to)} wrote on ${a.title}`}
                              onClick={() => setOpenAssignedNotes((o) => (o[a.id] ? without(o, a.id) : { ...o, [a.id]: true }))}
                            >
                              Notes
                            </button>
                          )}
                        </div>
                        {a.notes && open && <div className="tiny today-chain-notes" id={`today-assigned-notes-${a.id}`}>{a.notes}</div>}
                      </li>
                    );
                  })}
                </ul>
              )}
            </div>
          )}

          {repeats.length > 0 && (
            <div className="today-quiet">
              <button type="button" className="today-toggle" aria-expanded={showRepeats} onClick={() => setShowRepeats((v) => !v)}>
                {repeats.length === 1 ? '1 repeating task' : `${repeats.length} repeating tasks`}{showRepeats ? ' (hide)' : ''}
              </button>
              {showRepeats && (
                <ul className="today-list today-repeats" style={{ marginTop: 6 }}>
                  {repeats.map((r) => (
                    <li key={r.id} className="today-repeat-row">
                      <div>
                        <div className="today-title">{r.title}</div>
                        <div className="tiny muted today-meta">
                          <span>{describeRule(r.rule)}</span>
                          <span>Next: {shortLabel(nextOn(r.rule, tomorrow))}</span>
                          {nameOf(r.project) && <span>{nameOf(r.project)}</span>}
                        </div>
                      </div>
                      {confirmStop === r.id ? (
                        <span className="today-confirm">
                          <span className="tiny">Stop repeating?</span>
                          <button type="button" className="btn small danger" onClick={() => stopRepeat(r)}>Stop repeating</button>
                          <button type="button" className="btn small" onClick={() => setConfirmStop('')}>Keep it</button>
                        </span>
                      ) : (
                        <button type="button" className="btn small" onClick={() => setConfirmStop(r.id)} aria-label={`Stop repeating ${r.title}`}>Stop repeating</button>
                      )}
                    </li>
                  ))}
                </ul>
              )}
            </div>
          )}
        </>
      )}
    </section>
  );
}
