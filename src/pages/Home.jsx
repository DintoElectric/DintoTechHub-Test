import React, { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { useAuth } from '../auth.jsx';
import { useData } from '../data.jsx';
import { canAccess, isAdmin } from '../access.js';
import { useTitle, titleCase } from '../hooks.js';
import { Glyph, Loading, ModuleLink, Tag, ToolTile, isOpenable } from '../shell/parts.jsx';
import Weather from '../widgets/Weather.jsx';
import CalendarWidget from '../widgets/CalendarWidget.jsx';
import Notes from '../widgets/Notes.jsx';
import TodayTasks from '../widgets/TodayTasks.jsx';

const PREFERRED = ['drawings', 'as-built-viewer', 'delivery', 'manpower', 'tally', 'procore'];
const MAX_PINS = 6;

function greeting() {
  const h = new Date().getHours();
  if (h < 12) return 'Good morning';
  if (h < 18) return 'Good afternoon';
  return 'Good evening';
}

function ProjectRows({ projects }) {
  if (projects.length === 0) return <div className="empty">No projects yet.</div>;
  return (
    <div className="stack">
      {projects.map((p) => (
        <Link key={p.id} to={`/p/${p.id}`} className="project-row">
          <div className="main">
            <div className="title">{p.name}</div>
            <div className="small muted">{[p.job && `Job ${p.job}`, p.gc].filter(Boolean).join(' · ')}</div>
          </div>
          <span className="tag beta">{p.phase}</span>
        </Link>
      ))}
    </div>
  );
}

function PinCard({ mod }) {
  return (
    <ModuleLink mod={mod} className="pin">
      <span className="top">
        <Glyph mod={mod} />
        <Tag mod={mod} />
      </span>
      <span className="name">{mod.name}</span>
      <span className="sub">{mod.embed === 'external' ? 'Opens in a new tab' : mod.blurb}</span>
    </ModuleLink>
  );
}

function MemberHome() {
  const { user } = useAuth();
  const { modules, projects, pins, savePins, loading } = useData();
  const [editing, setEditing] = useState(false);

  const usable = useMemo(() => modules.filter((m) => canAccess(user, m) && isOpenable(m)), [modules, user]);
  const pinned = useMemo(() => {
    if (Array.isArray(pins)) return pins.map((id) => usable.find((m) => m.id === id)).filter(Boolean);
    const first = PREFERRED.map((id) => usable.find((m) => m.id === id)).filter(Boolean);
    const rest = usable.filter((m) => !first.includes(m));
    return [...first, ...rest].slice(0, MAX_PINS);
  }, [pins, usable]);

  const active = projects.filter((p) => p.status !== 'archived');
  const toggle = (id) => {
    const ids = pinned.map((m) => m.id);
    const next = ids.includes(id) ? ids.filter((x) => x !== id) : [...ids, id].slice(0, MAX_PINS);
    savePins(next);
  };

  const profileLine = `${user.profile ? `${user.profile} profile. ` : ''}Showing ${active.length === 1 ? 'your 1 active project' : `your ${active.length} active projects`}.`;

  return (
    <div className="content">
      <div className="page-head">
        <div>
          <h1>{greeting()}, {titleCase(user.username)}</h1>
          <p>{profileLine}</p>
        </div>
        <div className="btn-row">
          <button type="button" className="btn" aria-pressed={editing} onClick={() => setEditing((e) => !e)}>{editing ? 'Done' : 'Customize home'}</button>
          {isAdmin(user) && <Link to="/admin/projects" className="btn primary">+ New project</Link>}
        </div>
      </div>

      <section aria-labelledby="pins-h">
        <div className="card-head" style={{ marginBottom: 12 }}>
          <h2 id="pins-h" style={{ fontSize: 15, fontWeight: 600 }}>Quick launch</h2>
          <Link to="/tools" className="small">All tools</Link>
        </div>
        {loading ? <Loading /> : (
          <>
            {pinned.length === 0 ? <div className="empty">No tools are pinned. Choose Customize home to add some.</div> : (
              <div className="pins">{pinned.map((m) => <PinCard key={m.id} mod={m} />)}</div>
            )}
            {editing && (
              <div className="panel-form" style={{ marginTop: 14 }}>
                <h3>Choose up to {MAX_PINS} tools for quick launch</h3>
                <div className="form-grid">
                  {usable.map((m) => {
                    const on = pinned.some((p) => p.id === m.id);
                    return (
                      <label key={m.id} className="check">
                        <input type="checkbox" checked={on} disabled={!on && pinned.length >= MAX_PINS} onChange={() => toggle(m.id)} />
                        <span>{m.name}</span>
                      </label>
                    );
                  })}
                </div>
                <p className="tiny muted">Only tools that are connected and open to you are listed. Your choice is saved to your account.</p>
              </div>
            )}
          </>
        )}
      </section>

      <div className="home-cols">
        <div className="home-main">
          <section className="card" aria-labelledby="proj-h">
            <div className="card-head">
              <h2 id="proj-h">Your projects</h2>
              <Link to="/projects" className="small">View all projects</Link>
            </div>
            {loading ? <Loading /> : <ProjectRows projects={active} />}
          </section>
          <TodayTasks />
        </div>
        <aside className="home-rail" aria-label="Widgets">
          <Weather />
          <CalendarWidget />
          <Notes />
        </aside>
      </div>
    </div>
  );
}

function ViewerHome() {
  const { user } = useAuth();
  const { modules, projects, loading } = useData();
  const active = projects.filter((p) => p.status !== 'archived');
  const apps = modules.filter((m) => canAccess(user, m) && m.status !== 'Proposed');

  return (
    <div className="content" style={{ maxWidth: 1280, width: '100%', margin: '0 auto' }}>
      <div className="page-head">
        <div>
          <h1 style={{ fontWeight: 600 }}>Dinto Technologies</h1>
          <p>All apps, including Beta releases. Viewers can open and read, not edit.</p>
        </div>
      </div>

      <section aria-labelledby="vp-h">
        <div className="card-head" style={{ marginBottom: 10 }}><h2 id="vp-h">Projects shared with you</h2></div>
        {loading ? <Loading /> : <ProjectRows projects={active} />}
      </section>

      <section aria-labelledby="va-h">
        <div className="card-head" style={{ marginBottom: 10 }}>
          <h2 id="va-h">Apps</h2>
          <span className="tiny muted">Tap to open.</span>
        </div>
        <div className="tiles">{apps.map((m) => <ToolTile key={m.id} mod={m} />)}</div>
        <p className="tiny muted" style={{ marginTop: 10 }}>Restricted tools such as Tally and Closeout reports are hidden from viewer accounts.</p>
      </section>

      <div className="home-cols">
        <div style={{ flex: '1 1 320px', display: 'flex' }}><div style={{ width: '100%' }}><Weather /></div></div>
        <div style={{ flex: '1 1 320px' }}><CalendarWidget /></div>
        <div style={{ flex: '1 1 320px' }}><Notes /></div>
      </div>
    </div>
  );
}

function PublicHome() {
  const { modules, loading } = useData();
  return (
    <div className="content" style={{ maxWidth: 1100, width: '100%', margin: '0 auto' }}>
      <div className="page-head">
        <div>
          <h1 style={{ fontWeight: 600 }}>Dinto Technologies</h1>
          <p>Apps open to everyone. Use Sign in at the top right to see projects and the rest of the tools.</p>
        </div>
      </div>
      {loading ? <Loading /> : modules.length === 0 ? (
        <div className="empty">No public apps are available.</div>
      ) : (
        <div className="tiles">{modules.map((m) => <ToolTile key={m.id} mod={m} />)}</div>
      )}
      <div className="home-cols"><div style={{ flex: '1 1 320px', maxWidth: 380 }}><Weather /></div></div>
    </div>
  );
}

export default function Home() {
  const { user } = useAuth();
  useTitle('Home');
  if (!user) return <PublicHome />;
  if (user.role === 'viewer') return <ViewerHome />;
  return <MemberHome />;
}
