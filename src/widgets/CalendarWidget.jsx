import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { api } from '../api.js';
import { useAuth } from '../auth.jsx';
import { Icon } from '../icons.jsx';

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const pad = (n) => String(n).padStart(2, '0');
const iso = (y, m, d) => `${y}-${pad(m + 1)}-${pad(d)}`;
const clock = (t) => {
  if (!/^\d{2}:\d{2}$/.test(t || '')) return '';
  const [h, m] = t.split(':').map(Number);
  return `${h % 12 === 0 ? 12 : h % 12}:${pad(m)} ${h >= 12 ? 'PM' : 'AM'}`;
};

// Private calendar: events belong to the signed-in account. Visitors see the grid without events.
export default function CalendarWidget({ large = false }) {
  const { user } = useAuth();
  const today = new Date();
  const [year, setYear] = useState(today.getFullYear());
  const [month, setMonth] = useState(today.getMonth());
  const [selected, setSelected] = useState(iso(today.getFullYear(), today.getMonth(), today.getDate()));
  const [events, setEvents] = useState([]);
  const [title, setTitle] = useState('');
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    if (!user) { setEvents([]); return; }
    try {
      const d = await api.get('/api/events');
      setEvents(d.events || []);
    } catch (err) {
      setError(err.message);
    }
  }, [user]);
  useEffect(() => { load(); }, [load]);

  const byDate = useMemo(() => {
    const map = {};
    events.forEach((e) => { (map[e.date] = map[e.date] || []).push(e); });
    return map;
  }, [events]);

  const cells = useMemo(() => {
    const first = new Date(year, month, 1).getDay();
    const days = new Date(year, month + 1, 0).getDate();
    const out = [];
    for (let i = 0; i < first; i += 1) out.push(null);
    for (let d = 1; d <= days; d += 1) out.push(d);
    return out;
  }, [year, month]);

  const step = (delta) => {
    const d = new Date(year, month + delta, 1);
    setYear(d.getFullYear());
    setMonth(d.getMonth());
  };

  const addEvent = async (e) => {
    e.preventDefault();
    if (!title.trim()) return;
    try {
      const d = await api.post('/api/events', { date: selected, title: title.trim() });
      setEvents(d.events || []);
      setTitle('');
      setError('');
    } catch (err) { setError(err.message); }
  };

  const removeEvent = async (id) => {
    try {
      const d = await api.del('/api/events', { id });
      setEvents(d.events || []);
    } catch (err) { setError(err.message); }
  };

  const todayIso = iso(today.getFullYear(), today.getMonth(), today.getDate());
  const dayEvents = byDate[selected] || [];
  const selLabel = new Date(`${selected}T12:00:00`).toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric' });

  return (
    <section className="card" aria-labelledby="cal-h" style={{ padding: 18 }}>
      <div className="card-head" style={{ marginBottom: 10 }}>
        <h2 id="cal-h">{MONTHS[month]} {year}</h2>
        <span className="cal-nav">
          <button type="button" className="icon-btn small" aria-label="Previous month" onClick={() => step(-1)}>
            <Icon name="chevronRight" size={16} style={{ transform: 'rotate(180deg)' }} />
          </button>
          <button type="button" className="icon-btn small" aria-label="Next month" onClick={() => step(1)}>
            <Icon name="chevronRight" size={16} />
          </button>
        </span>
      </div>

      <div className="cal-grid" role="grid" aria-label={`${MONTHS[month]} ${year}`} style={{ marginBottom: 4 }}>
        {['Su', 'Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa'].map((d) => <span key={d} className="dow">{d}</span>)}
      </div>
      <div className="cal-grid">
        {cells.map((d, i) => {
          if (d === null) return <span key={`b${i}`} className="cal-cell blank" />;
          const key = iso(year, month, d);
          const classes = ['cal-cell', key === todayIso ? 'today' : '', key === selected ? 'selected' : ''].join(' ');
          return (
            <button
              type="button"
              key={key}
              className={classes}
              style={large ? { minHeight: 48 } : undefined}
              aria-label={`${MONTHS[month]} ${d}${byDate[key] ? `, ${byDate[key].length} event${byDate[key].length > 1 ? 's' : ''}` : ''}`}
              aria-pressed={key === selected}
              onClick={() => setSelected(key)}
            >
              {d}
              {byDate[key] && <span className="dot" aria-hidden="true" />}
            </button>
          );
        })}
      </div>

      <div style={{ marginTop: 14, display: 'flex', flexDirection: 'column', gap: 8 }}>
        <div className="small" style={{ fontWeight: 600 }}>{selLabel}</div>
        {dayEvents.length === 0 && <div className="tiny muted">{user ? 'Nothing scheduled.' : 'Sign in to keep a private calendar.'}</div>}
        {dayEvents.map((ev) => (
          <div key={ev.id} className="event-line">
            <span>{ev.time ? `${clock(ev.time)} · ` : ''}{ev.title}</span>
            <button type="button" className="note-line x" style={{ background: 'transparent', border: 0, color: 'var(--muted)' }} aria-label={`Delete ${ev.title}`} onClick={() => removeEvent(ev.id)}>×</button>
          </div>
        ))}
        {user && (
          <form onSubmit={addEvent} style={{ display: 'flex', gap: 8 }}>
            <label className="sr-only" htmlFor="ev-title">Add an event</label>
            <input id="ev-title" className="input" placeholder="Add an event" value={title} onChange={(e) => setTitle(e.target.value)} />
            <button type="submit" className="btn" disabled={!title.trim()}>Add</button>
          </form>
        )}
        {error && <div className="tiny" style={{ color: 'var(--danger)' }} role="alert">{error}</div>}
        {user && <div className="tiny muted">Private to you</div>}
      </div>
    </section>
  );
}
