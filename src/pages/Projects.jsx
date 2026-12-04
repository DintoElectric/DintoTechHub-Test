import React, { useState } from 'react';
import { Link } from 'react-router-dom';
import { useAuth } from '../auth.jsx';
import { useData } from '../data.jsx';
import { isAdmin } from '../access.js';
import { useTitle } from '../hooks.js';
import { Loading } from '../shell/parts.jsx';

export default function Projects() {
  useTitle('Projects');
  const { user } = useAuth();
  const { projects, loading } = useData();
  const [showArchived, setShowArchived] = useState(false);
  const shown = projects.filter((p) => showArchived || p.status !== 'archived');
  const archivedCount = projects.filter((p) => p.status === 'archived').length;

  return (
    <div className="content">
      <div className="page-head">
        <div>
          <h1>Projects</h1>
          <p>{loading ? 'Loading…' : `${projects.filter((p) => p.status !== 'archived').length} active`}</p>
        </div>
        <div className="btn-row">
          {archivedCount > 0 && isAdmin(user) && (
            <button type="button" className="btn" aria-pressed={showArchived} onClick={() => setShowArchived((s) => !s)}>
              {showArchived ? 'Hide archived' : `Show archived (${archivedCount})`}
            </button>
          )}
          {isAdmin(user) && <Link to="/admin/projects" className="btn primary">+ New project</Link>}
        </div>
      </div>
      {loading ? <Loading /> : shown.length === 0 ? (
        <div className="empty">No projects yet.{isAdmin(user) ? ' Add one from Admin.' : ''}</div>
      ) : (
        <div className="stack">
          {shown.map((p) => (
            <Link key={p.id} to={`/p/${p.id}`} className="project-row" style={p.status === 'archived' ? { opacity: 0.65 } : undefined}>
              <div className="main">
                <div className="title">{p.name}</div>
                <div className="small muted">{[p.job && `Job ${p.job}`, p.gc].filter(Boolean).join(' · ')}</div>
              </div>
              {p.status === 'archived' && <span className="tag">Archived</span>}
              <span className="tag beta">{p.phase}</span>
            </Link>
          ))}
        </div>
      )}
    </div>
  );
}
