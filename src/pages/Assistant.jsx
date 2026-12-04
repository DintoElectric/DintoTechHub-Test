import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../api.js';
import { useAuth } from '../auth.jsx';
import { useData } from '../data.jsx';
import { useTitle } from '../hooks.js';
import { Icon } from '../icons.jsx';
import { isAdmin, isViewer } from '../access.js';
import { startersFor } from '../../shared/assistant.js';

const pad = (n) => String(n).padStart(2, '0');
const localToday = () => { const d = new Date(); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; };
const addDays = (iso, n) => { const d = new Date(`${iso}T12:00:00`); d.setDate(d.getDate() + n); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; };
const dateLabel = (iso) => new Date(`${iso}T12:00:00`).toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' });
const clock = (t) => {
  if (!/^\d{2}:\d{2}$/.test(t || '')) return '';
  const [h, m] = t.split(':').map(Number);
  return `${h % 12 === 0 ? 12 : h % 12}:${pad(m)} ${h >= 12 ? 'PM' : 'AM'}`;
};
const shortDate = (iso) => new Date(iso).toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
const KIND_LABEL = { task: 'Task', followup: 'Follow-up', appointment: 'Appointment' };

// ---- My list ---------------------------------------------------------------------------

function MyList({ items, setItems, projects }) {
  const [title, setTitle] = useState('');
  const [due, setDue] = useState('');
  const [kind, setKind] = useState('task');
  const [error, setError] = useState('');
  const today = localToday();
  const nameOf = (id) => projects.find((p) => p.id === id)?.name || '';

  const groups = useMemo(() => {
    const open = items.filter((i) => i.status !== 'done');
    const by = (a, b) => (a.due || '9999').localeCompare(b.due || '9999') || (a.time || '').localeCompare(b.time || '');
    const weekEnd = addDays(today, 7);
    return [
      { key: 'overdue', label: 'Overdue', rows: open.filter((i) => i.due && i.due < today).sort(by) },
      { key: 'week', label: 'Today and the next 7 days', rows: open.filter((i) => i.due && i.due >= today && i.due <= weekEnd).sort(by) },
      { key: 'later', label: 'Later', rows: open.filter((i) => i.due && i.due > weekEnd).sort(by) },
      { key: 'none', label: 'No date', rows: open.filter((i) => !i.due) },
      { key: 'done', label: 'Done recently', rows: items.filter((i) => i.status === 'done').sort((a, b) => String(b.completedAt).localeCompare(String(a.completedAt))).slice(0, 6) },
    ].filter((g) => g.rows.length);
  }, [items, today]);

  const call = async (fn) => {
    try { const d = await fn(); setItems(d.items || []); setError(''); return true; } catch (err) { setError(err.message); return false; }
  };
  const add = async (e) => {
    e.preventDefault();
    if (!title.trim()) return;
    const ok = await call(() => api.post('/api/work', { kind, title: title.trim(), due }));
    if (ok) { setTitle(''); setDue(''); }
  };
  // Ticks instantly, then confirms with the server; if the server says no, the tick is undone.
  const toggle = async (i) => {
    const status = i.status === 'done' ? 'open' : 'done';
    const before = items;
    setItems(items.map((x) => (x.id === i.id ? { ...x, status, completedAt: status === 'done' ? new Date().toISOString() : undefined } : x)));
    try { setItems((await api.put('/api/work', { id: i.id, status })).items || []); setError(''); } catch (err) { setItems(before); setError(err.message); }
  };
  const remove = (i) => call(() => api.del('/api/work', { id: i.id }));
  const openCount = items.filter((i) => i.status !== 'done').length;

  return (
    <section className="card mylist" aria-labelledby="mylist-h">
      <div className="card-head">
        <h2 id="mylist-h">My list</h2>
        <span className="tiny muted">{openCount} open</span>
      </div>

      <form onSubmit={add} className="mylist-add">
        <label className="sr-only" htmlFor="mylist-title">Add to your list</label>
        <input id="mylist-title" className="input" placeholder="Add to your list" value={title} onChange={(e) => setTitle(e.target.value)} maxLength={200} />
        <div className="mylist-add-row">
          <select className="select" aria-label="Kind" value={kind} onChange={(e) => setKind(e.target.value)}>
            <option value="task">Task</option>
            <option value="followup">Follow-up</option>
            <option value="appointment">Appointment</option>
          </select>
          <input className="input" type="date" aria-label="Due date" value={due} onChange={(e) => setDue(e.target.value)} />
          <button type="submit" className="btn solid small" disabled={!title.trim() || (kind === 'appointment' && !due)}>Add</button>
        </div>
      </form>
      {error && <div className="tiny" style={{ color: 'var(--danger)' }} role="alert">{error}</div>}

      {groups.length === 0 && <div className="empty small" style={{ marginTop: 14 }}>Nothing on your list yet. Add something here, or ask the assistant.</div>}
      {groups.map((g) => (
        <div key={g.key} className="mylist-group">
          <h3 className={`mylist-label${g.key === 'overdue' ? ' overdue' : ''}`}>{g.label}</h3>
          {g.rows.map((i) => (
            <div key={i.id} className={`mylist-row${i.status === 'done' ? ' done' : ''}`}>
              <input type="checkbox" checked={i.status === 'done'} onChange={() => toggle(i)} aria-label={`${i.status === 'done' ? 'Reopen' : 'Mark done'}: ${i.title}`} />
              <div className="mylist-main">
                <div className="mylist-title">{i.title}</div>
                <div className="tiny muted mylist-meta">
                  {i.due && <span className={g.key === 'overdue' ? 'overdue' : ''}>{dateLabel(i.due)}{i.time ? ` · ${clock(i.time)}` : ''}</span>}
                  {i.kind !== 'task' && <span className="tag planned">{KIND_LABEL[i.kind]}</span>}
                  {i.project && nameOf(i.project) && <span>{nameOf(i.project)}</span>}
                </div>
              </div>
              <button type="button" className="icon-btn small" aria-label={`Delete ${i.title}`} onClick={() => remove(i)}><Icon name="trash" size={15} /></button>
            </div>
          ))}
        </div>
      ))}
    </section>
  );
}

// ---- The conversation ------------------------------------------------------------------

function Message({ m }) {
  return (
    <div className={`msg ${m.role}`}>
      <div className="bubble">{m.text}</div>
      {m.actions && m.actions.length > 0 && (
        <div className="actions">
          {m.actions.map((a, i) => (
            <span key={i} className={`chip-action${a.ok ? '' : ' fail'}`}><Icon name={a.ok ? 'check' : 'close'} size={13} />{a.label}</span>
          ))}
        </div>
      )}
    </div>
  );
}

export default function Assistant() {
  useTitle('Assistant');
  const { user } = useAuth();
  const { projects } = useData();
  const [loaded, setLoaded] = useState(false);
  const [configured, setConfigured] = useState(true);
  const [chats, setChats] = useState([]);
  const [active, setActive] = useState(null);     // the open chat, with messages; null = a new chat
  const [items, setItems] = useState([]);
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [canRetry, setCanRetry] = useState(false);
  const scroller = useRef(null);
  const box = useRef(null);

  const refreshItems = useCallback(async () => {
    try { setItems((await api.get('/api/work')).items || []); } catch { /* keep what is shown */ }
  }, []);
  const refreshChats = useCallback(async () => {
    const d = await api.get('/api/chat');
    setConfigured(d.configured !== false);
    setChats(d.conversations || []);
    return d.conversations || [];
  }, []);

  useEffect(() => {
    if (isViewer(user)) return;
    Promise.all([refreshChats(), refreshItems()]).catch((err) => setError(err.message)).finally(() => setLoaded(true));
  }, [user, refreshChats, refreshItems]);

  useEffect(() => {
    if (scroller.current) scroller.current.scrollTop = scroller.current.scrollHeight;
  }, [active, busy]);

  if (isViewer(user)) {
    return (
      <div className="content">
        <div className="page-head"><div><h1>Assistant</h1><p>The assistant is for staff accounts. Viewer accounts do not have it.</p></div></div>
      </div>
    );
  }

  const open = async (id) => {
    setError(''); setCanRetry(false);
    try { setActive((await api.get(`/api/chat?id=${encodeURIComponent(id)}`)).chat); } catch (err) { setError(err.message); }
  };
  const startNew = () => { setActive(null); setError(''); setCanRetry(false); setText(''); setTimeout(() => box.current && box.current.focus(), 0); };
  const removeChat = async (c) => {
    if (!window.confirm(`Delete the chat "${c.title}"?`)) return;
    try {
      await api.del('/api/chat', { id: c.id });
      if (active && active.id === c.id) setActive(null);
      refreshChats();
    } catch (err) { setError(err.message); }
  };

  // One request is one step. While the assistant is still working with the list, ask for the next step.
  const run = async (first) => {
    setError(''); setCanRetry(false); setBusy(true);
    try {
      let d = await api.post('/api/chat', { ...first, today: localToday() });
      for (;;) {
        setActive(d.chat);
        if (d.changed) refreshItems();
        if (d.done) break;
        d = await api.post('/api/chat', { id: d.chat.id, continue: true, today: localToday() });
      }
      refreshChats();
    } catch (err) {
      const data = err.data || {};
      if (data.chat) setActive(data.chat);
      if (err.status === 504 || err.status === 502 || err.status === 500 || !err.status) {
        setError(err.status === 504 || !err.status
          ? 'The assistant took too long to answer. Your message was kept. Try again, or ask an administrator to check the assistant settings.'
          : err.message);
        setCanRetry(true);
        // Pick up whatever the server saved before the failure.
        const list = await refreshChats().catch(() => []);
        if (!data.chat) {
          const id = (active && active.id) || (first.id) || (list[0] && list[0].id);
          if (id) open(id);
        }
      } else {
        setError(err.message);
        setCanRetry(!!data.retry);
      }
      refreshItems();
    } finally {
      setBusy(false);
    }
  };

  const send = async (message) => {
    const t = (message ?? text).trim();
    if (!t || busy) return;
    setText('');
    setActive((prev) => ({ ...(prev || { id: null, title: 'New chat', source: 'hub', readOnly: false }), messages: [...((prev && prev.messages) || []), { role: 'user', text: t }] }));
    await run({ id: active && active.id ? active.id : undefined, message: t });
  };
  const retry = () => {
    const id = active && active.id;
    if (id) run({ id, continue: true });
  };

  const onKey = (e) => {
    if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); send(); }
  };

  const messages = (active && active.messages) || [];
  const readOnly = !!(active && active.readOnly);
  const profile = user.profile || (isAdmin(user) ? 'Administrator' : '');

  return (
    <div className="content assistant-page">
      <div className="page-head">
        <div>
          <h1>Assistant</h1>
          <p>Ask it to keep track of tasks, follow-ups and appointments. Only you can see your chats and your list.</p>
        </div>
      </div>

      <div className="assistant-grid">
        <aside className="card convos" aria-label="Your chats">
          <button type="button" className="btn solid" onClick={startNew}><Icon name="plus" size={16} /> New chat</button>
          <div className="convo-list">
            {loaded && chats.length === 0 && <div className="tiny muted" style={{ padding: '6px 4px' }}>No chats yet.</div>}
            {chats.map((c) => (
              <div key={c.id} className={`convo${active && active.id === c.id ? ' on' : ''}`}>
                <button type="button" className="convo-open" onClick={() => open(c.id)}>
                  <span className="convo-title">{c.title}</span>
                  <span className="tiny muted">{shortDate(c.updatedAt)}{c.source !== 'hub' && <> · <span className="tag planned">From {c.source}</span></>}</span>
                </button>
                <button type="button" className="icon-btn small convo-del" aria-label={`Delete chat ${c.title}`} onClick={() => removeChat(c)}><Icon name="trash" size={14} /></button>
              </div>
            ))}
          </div>
        </aside>

        <section className="card chat" aria-label="Conversation">
          <div className="chat-scroll" ref={scroller} aria-live="polite">
            {messages.length === 0 && (
              <div className="chat-empty">
                <h2>How can I help{user.username ? `, ${user.username}` : ''}?</h2>
                <p className="muted">I can add, change and complete things on your list, put appointments on your calendar, and tell you what is coming up. I cannot see inside the other tools yet, but I can point you to the right one.</p>
                {configured && (
                  <div className="starters">
                    {startersFor(profile).map((s) => <button key={s} type="button" className="starter" onClick={() => send(s)} disabled={busy}>{s}</button>)}
                  </div>
                )}
              </div>
            )}
            {messages.map((m, i) => <Message key={i} m={m} />)}
            {busy && <div className="msg assistant"><div className="bubble thinking" aria-label="The assistant is working"><span /><span /><span /></div></div>}
          </div>

          {error && (
            <div className="notice error chat-error" role="alert">
              <span>{error}</span>
              {canRetry && <button type="button" className="btn small" onClick={retry} disabled={busy}>Try again</button>}
            </div>
          )}

          {!configured ? (
            <div className="notice warn chat-error">
              {isAdmin(user)
                ? <>The assistant is not switched on yet. Add <b>ANTHROPIC_API_KEY</b> in Netlify and redeploy, then check it under <Link to="/admin/assistant">Admin, Assistant</Link>.</>
                : 'The assistant has not been switched on yet. Ask an administrator.'}
            </div>
          ) : readOnly ? (
            <div className="notice chat-error">This chat came from {active.source}, so it is read-only here. The assistant can still search it when you ask about it in a new chat.</div>
          ) : (
            <form className="composer" onSubmit={(e) => { e.preventDefault(); send(); }}>
              <label className="sr-only" htmlFor="assistant-input">Message</label>
              <textarea id="assistant-input" ref={box} className="textarea" rows={2} placeholder="Ask or tell the assistant something" value={text} onChange={(e) => setText(e.target.value)} onKeyDown={onKey} maxLength={4000} disabled={busy} />
              <button type="submit" className="btn solid" disabled={busy || !text.trim()}>Send</button>
            </form>
          )}
        </section>

        <MyList items={items} setItems={setItems} projects={projects} />
      </div>
    </div>
  );
}
