import React, { useCallback, useEffect, useState } from 'react';
import { api } from '../api.js';
import { useAuth } from '../auth.jsx';

// Private notes: each account sees only its own.
export default function Notes() {
  const { user } = useAuth();
  const [notes, setNotes] = useState([]);
  const [text, setText] = useState('');
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    if (!user) { setNotes([]); return; }
    try {
      const d = await api.get('/api/notes');
      setNotes(d.notes || []);
    } catch (err) { setError(err.message); }
  }, [user]);
  useEffect(() => { load(); }, [load]);

  const add = async (e) => {
    e.preventDefault();
    if (!text.trim()) return;
    try {
      const d = await api.post('/api/notes', { text });
      setNotes(d.notes || []);
      setText('');
      setError('');
    } catch (err) { setError(err.message); }
  };

  const remove = async (id) => {
    try {
      const d = await api.del('/api/notes', { id });
      setNotes(d.notes || []);
    } catch (err) { setError(err.message); }
  };

  if (!user) return null;

  return (
    <section className="card" aria-labelledby="notes-h" style={{ padding: 18 }}>
      <div className="card-head" style={{ marginBottom: 10 }}>
        <h2 id="notes-h">Notes</h2>
        <span className="tiny muted">Private to you</span>
      </div>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
        {notes.map((n) => (
          <div key={n.id} className="note-line">
            <span>{n.text}</span>
            <button type="button" className="x" aria-label="Delete note" onClick={() => remove(n.id)}>×</button>
          </div>
        ))}
      </div>
      <form onSubmit={add} style={{ marginTop: 10 }}>
        <label className="sr-only" htmlFor="note-add">Add a note</label>
        <input id="note-add" className="input" placeholder="Add a note and press Enter" value={text} onChange={(e) => setText(e.target.value)} />
      </form>
      {error && <p className="tiny" style={{ color: 'var(--danger)', marginTop: 8 }} role="alert">{error}</p>}
    </section>
  );
}
