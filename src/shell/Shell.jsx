import React, { useEffect, useMemo, useState } from 'react';
import { Link, NavLink, Outlet, useLocation, useMatch, useNavigate } from 'react-router-dom';
import { useAuth } from '../auth.jsx';
import { useData } from '../data.jsx';
import { canAccess, isAdmin, projectMenuModules } from '../access.js';
import { Icon } from '../icons.jsx';
import { initial, titleCase, usePopover } from '../hooks.js';
import { CATEGORIES } from '../../shared/catalog.js';
import { ModuleLink } from './parts.jsx';

function ProjectSwitcher() {
  const { projects } = useData();
  const match = useMatch({ path: '/p/:projectId', end: false });
  const { open, setOpen, ref } = usePopover();
  const navigate = useNavigate();
  const current = match ? projects.find((p) => p.id === match.params.projectId) : null;
  const active = projects.filter((p) => p.status !== 'archived');

  return (
    <div className="switcher" ref={ref}>
      <button type="button" className="switcher-btn" aria-haspopup="listbox" aria-expanded={open} onClick={() => setOpen(!open)}>
        <Icon name="building" size={18} />
        <span className="name">{current ? current.name : 'All projects'}</span>
        <Icon name="chevronDown" size={16} />
      </button>
      {open && (
        <div className="popover" role="listbox" aria-label="Choose a project">
          <button type="button" className="row" role="option" aria-selected={!current} onClick={() => { setOpen(false); navigate('/projects'); }}>
            <span>All projects</span>
            {!current && <Icon name="check" size={16} />}
          </button>
          <div className="sep" />
          {active.length === 0 && <div className="cap">No projects yet</div>}
          {active.map((p) => (
            <Link key={p.id} to={`/p/${p.id}`} role="option" aria-selected={current?.id === p.id} onClick={() => setOpen(false)}>
              <span>
                <span style={{ display: 'block' }}>{p.name}</span>
                <span className="sub">{[p.job && `Job ${p.job}`, p.gc].filter(Boolean).join(' · ')}</span>
              </span>
              {current?.id === p.id && <Icon name="check" size={16} />}
            </Link>
          ))}
        </div>
      )}
    </div>
  );
}

function Search() {
  const { user } = useAuth();
  const { modules, projects } = useData();
  const navigate = useNavigate();
  const [q, setQ] = useState('');
  const [open, setOpen] = useState(false);
  const [idx, setIdx] = useState(0);
  const { ref } = usePopover();

  const results = useMemo(() => {
    const term = q.trim().toLowerCase();
    if (!term) return [];
    const out = [];
    projects.filter((p) => p.status !== 'archived').forEach((p) => {
      if (`${p.name} ${p.job} ${p.gc}`.toLowerCase().includes(term)) out.push({ key: `p-${p.id}`, label: p.name, kind: 'Project', to: `/p/${p.id}` });
    });
    modules.forEach((m) => {
      if (m.locked || !canAccess(user, m)) return;
      if (`${m.name} ${m.blurb} ${m.category}`.toLowerCase().includes(term)) {
        out.push({ key: `m-${m.id}`, label: m.name, kind: m.status, mod: m, to: `/m/${m.id}` });
      }
    });
    return out.slice(0, 8);
  }, [q, modules, projects, user]);

  const go = (r) => {
    setOpen(false);
    setQ('');
    if (r.mod && r.mod.embed === 'external' && r.mod.url) window.open(r.mod.url, '_blank', 'noopener');
    else navigate(r.to);
  };

  const onKey = (e) => {
    if (e.key === 'Escape') { setOpen(false); return; }
    if (e.key === 'ArrowDown') { e.preventDefault(); setIdx((i) => Math.min(i + 1, results.length - 1)); }
    if (e.key === 'ArrowUp') { e.preventDefault(); setIdx((i) => Math.max(i - 1, 0)); }
    if (e.key === 'Enter' && results[idx]) { e.preventDefault(); go(results[idx]); }
  };

  return (
    <div className="search" ref={ref} onBlur={(e) => { if (!e.currentTarget.contains(e.relatedTarget)) setOpen(false); }}>
      <label htmlFor="hub-search" className="sr-only">Search the Hub</label>
      <Icon name="search" size={18} />
      <input
        id="hub-search"
        type="search"
        className="input"
        placeholder="Search projects and tools"
        autoComplete="off"
        value={q}
        onChange={(e) => { setQ(e.target.value); setOpen(true); setIdx(0); }}
        onFocus={() => setOpen(true)}
        onKeyDown={onKey}
      />
      {open && q.trim() && (
        <div className="search-results" role="listbox">
          {results.length === 0 && <div className="small muted" style={{ padding: '10px 12px' }}>Nothing matches "{q.trim()}".</div>}
          {results.map((r, i) => (
            <a
              key={r.key}
              href={r.to}
              role="option"
              aria-selected={i === idx}
              className={i === idx ? 'active' : ''}
              onMouseDown={(e) => e.preventDefault()}
              onClick={(e) => { e.preventDefault(); go(r); }}
            >
              <span>{r.label}</span>
              <span className="tag">{r.kind}</span>
            </a>
          ))}
        </div>
      )}
    </div>
  );
}

function UserMenu() {
  const { user, logout } = useAuth();
  const { open, setOpen, ref } = usePopover();
  const navigate = useNavigate();
  const roleLabel = user.role === 'admin' ? 'Admin' : user.role === 'viewer' ? 'Viewer' : '';

  return (
    <div className="switcher" ref={ref}>
      <button type="button" className="user-btn" aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen(!open)}>
        <span className="avatar" aria-hidden="true">{initial(user.username)}</span>
        <span className="uname">{titleCase(user.username)}</span>
        {roleLabel && <span className="tag admin">{roleLabel}</span>}
      </button>
      {open && (
        <div className="popover right" role="menu">
          <div className="cap">Signed in as</div>
          <div style={{ padding: '0 12px 6px' }}>
            <div>{user.username}</div>
            {user.profile && <div className="sub">{user.profile} profile</div>}
          </div>
          <div className="sep" />
          <Link to="/account" role="menuitem" onClick={() => setOpen(false)}><span>Change password</span></Link>
          <button type="button" className="row" role="menuitem" onClick={async () => { setOpen(false); await logout(); navigate('/'); }}>
            <span>Log out</span>
            <Icon name="logout" size={16} />
          </button>
        </div>
      )}
    </div>
  );
}

function TopBar({ onMenu, showMenu, showSwitcher }) {
  const { user } = useAuth();
  const location = useLocation();
  return (
    <header className="topbar">
      {showMenu && (
        <button type="button" className="icon-btn menu-btn" aria-label="Open navigation" onClick={onMenu}>
          <Icon name="menu" />
        </button>
      )}
      <Link to="/" className="brand" aria-label="Dinto Electric Tech Hub home">
        <b>DINTO</b>
        <span>Electric</span>
      </Link>
      <span className="divider" aria-hidden="true" />
      <span className="hub-name">Tech Hub</span>
      {showSwitcher && <ProjectSwitcher />}
      {user && <Search />}
      <div className="top-actions">
        <Link to="/tools" className="icon-btn" aria-label="All tools" title="All tools"><Icon name="grid" /></Link>
        {user ? <UserMenu /> : (
          location.pathname !== '/login' && (
            <Link
              to={location.pathname === '/' ? '/login' : `/login?next=${encodeURIComponent(location.pathname + location.search)}`}
              className="btn primary"
            >Sign in</Link>
          )
        )}
      </div>
    </header>
  );
}

function CompanyNav({ onNavigate }) {
  const { user } = useAuth();
  const items = [
    { to: '/', label: 'Home', icon: 'home', end: true },
    { to: '/projects', label: 'Projects', icon: 'folder' },
    { to: '/tools', label: 'All tools', icon: 'grid' },
    { to: '/calendar', label: 'Calendar', icon: 'calendar' },
    { to: '/assistant', label: 'Assistant', icon: 'chat' },
  ];
  const cls = ({ isActive }) => `nav-link${isActive ? ' active' : ''}`;
  return (
    <>
      {items.map((n) => (
        <NavLink key={n.to} to={n.to} end={n.end} className={cls} onClick={onNavigate}>
          <Icon name={n.icon} />
          <span className="grow">{n.label}</span>
        </NavLink>
      ))}
      {isAdmin(user) && (
        <>
          <div className="nav-label">Admin only</div>
          <NavLink to="/admin" className={cls} onClick={onNavigate}>
            <Icon name="shield" />
            <span className="grow">Admin</span>
          </NavLink>
        </>
      )}
    </>
  );
}

function ProjectNav({ projectId, onNavigate }) {
  const { user } = useAuth();
  const { modules, projects } = useData();
  const project = projects.find((p) => p.id === projectId);
  const menu = useMemo(() => projectMenuModules(modules, user), [modules, user]);
  const groups = CATEGORIES.filter((c) => c !== 'External' && c !== 'Other')
    .map((c) => ({ name: c, items: menu.filter((m) => m.category === c) }))
    .filter((g) => g.items.length);
  const other = menu.filter((m) => m.category === 'Other');
  if (other.length) groups.push({ name: 'Other', items: other });
  const cls = ({ isActive }) => `nav-link${isActive ? ' active' : ''}`;

  return (
    <>
      <Link to="/projects" className="back-link" onClick={onNavigate}>
        <Icon name="arrowLeft" size={16} /> All projects
      </Link>
      <div className="project-head">
        <div className="name">{project ? project.name : 'Project'}</div>
        {project && <div className="tiny muted">{[project.job && `Job ${project.job}`, project.gc].filter(Boolean).join(' · ')}</div>}
      </div>
      <NavLink to={`/p/${projectId}`} end className={cls} onClick={onNavigate}>
        <Icon name="home" />
        <span className="grow">Overview</span>
      </NavLink>
      {groups.map((g, i) => (
        <React.Fragment key={g.name}>
          <div className={`nav-label${i === 0 ? ' first' : ''}`} style={i === 0 ? { marginTop: 12 } : undefined}>{g.name}</div>
          {g.items.map((m) => {
            const dim = m.status === 'Planned' || (!m.url && m.embed !== 'native');
            if (dim) {
              return (
                <span key={m.id} className="nav-link" style={{ opacity: 0.6 }} title={m.status === 'Planned' ? 'Planned' : 'Not connected yet'}>
                  <Icon name={m.icon} />
                  <span className="grow">{m.name}</span>
                  <span className="tag planned">{m.status === 'Planned' ? 'Soon' : 'Pending'}</span>
                </span>
              );
            }
            if (m.embed === 'external') {
              return (
                <ModuleLink key={m.id} mod={m} projectId={projectId} className="nav-link" onClick={onNavigate}>
                  <Icon name={m.icon} />
                  <span className="grow">{m.name}</span>
                  <Icon name="external" size={14} />
                </ModuleLink>
              );
            }
            return (
              <NavLink key={m.id} to={`/p/${projectId}/m/${m.id}`} className={cls} onClick={onNavigate}>
                <Icon name={m.icon} />
                <span className="grow">{m.name}</span>
              </NavLink>
            );
          })}
        </React.Fragment>
      ))}
      {groups.length === 0 && <p className="small muted" style={{ padding: '8px 12px' }}>No tools are set up for projects yet.</p>}
    </>
  );
}

export default function Shell() {
  const { user } = useAuth();
  const location = useLocation();
  const projectMatch = useMatch({ path: '/p/:projectId', end: false });
  const [navOpen, setNavOpen] = useState(false);
  useEffect(() => { setNavOpen(false); }, [location.pathname]);

  const member = !!user && user.role !== 'viewer';
  const inProject = !!user && !!projectMatch;
  const showSidebar = inProject || member;
  const close = () => setNavOpen(false);

  return (
    <div className="shell">
      <TopBar onMenu={() => setNavOpen((o) => !o)} showMenu={showSidebar} showSwitcher={member} />
      <div className="frame">
        {showSidebar && (
          <nav aria-label={inProject ? 'Project' : 'Primary'} className={`sidebar${inProject ? ' project' : ''}${navOpen ? ' open' : ''}`}>
            {inProject ? <ProjectNav projectId={projectMatch.params.projectId} onNavigate={close} /> : <CompanyNav onNavigate={close} />}
          </nav>
        )}
        {showSidebar && navOpen && <div className="backdrop" onClick={close} aria-hidden="true" />}
        <Outlet />
      </div>
    </div>
  );
}
