import React, { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { useAuth } from '../auth.jsx';
import { useData } from '../data.jsx';
import { isAdmin } from '../access.js';
import { useTitle } from '../hooks.js';
import { CATEGORIES } from '../../shared/catalog.js';
import { Loading, ToolTile } from '../shell/parts.jsx';

export default function Tools() {
  useTitle('All tools');
  const { user } = useAuth();
  const { modules, loading } = useData();
  const [q, setQ] = useState('');
  const [cat, setCat] = useState('All');

  const present = useMemo(() => CATEGORIES.filter((c) => modules.some((m) => m.category === c)), [modules]);
  const sections = useMemo(() => {
    const term = q.trim().toLowerCase();
    return present
      .filter((c) => cat === 'All' || cat === c)
      .map((c) => ({
        name: c,
        items: modules.filter((m) => m.category === c && (!term || `${m.name} ${m.blurb}`.toLowerCase().includes(term))),
      }))
      .filter((s) => s.items.length);
  }, [modules, present, q, cat]);

  return (
    <div className="content">
      <div className="page-head">
        <div>
          <h1>All tools</h1>
          <p>Every Dinto app in one place. Open a tool from inside a project to land in that project's data.</p>
        </div>
        {isAdmin(user) && <Link to="/admin/modules" className="btn primary">+ Add app</Link>}
      </div>

      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10, alignItems: 'center' }}>
        <label style={{ flex: '1 1 240px', maxWidth: 320 }}>
          <span className="sr-only">Filter tools</span>
          <input type="search" className="input surface-input" placeholder="Filter tools" value={q} onChange={(e) => setQ(e.target.value)} />
        </label>
        <div className="filters" role="group" aria-label="Category">
          {['All', ...present].map((c) => (
            <button key={c} type="button" className={`chip${cat === c ? ' on' : ''}`} aria-pressed={cat === c} onClick={() => setCat(c)}>{c}</button>
          ))}
        </div>
      </div>

      <div style={{ display: 'flex', flexWrap: 'wrap', gap: '8px 24px', fontSize: 12, color: 'var(--muted)' }}>
        <span><span className="tag live">Live</span> Open to everyone, including QR links</span>
        <span><span className="tag beta">Beta</span> Signed-in users only</span>
        <span><span className="tag planned">Planned</span> On your list</span>
        <span><span className="tag proposed">Proposed</span> Suggested Procore replacement</span>
      </div>

      {loading ? <Loading /> : sections.length === 0 ? (
        <div className="empty">{q ? `No tools match "${q}".` : 'No tools yet.'}</div>
      ) : sections.map((s) => (
        <section key={s.name} aria-label={s.name}>
          <div className="group-title"><h2>{s.name}</h2><span className="tiny muted">{s.items.length}</span></div>
          <div className="tiles">{s.items.map((m) => <ToolTile key={m.id} mod={m} />)}</div>
        </section>
      ))}
    </div>
  );
}
