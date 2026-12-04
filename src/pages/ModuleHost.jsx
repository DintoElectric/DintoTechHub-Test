import React, { Suspense, useMemo } from 'react';
import { Link, useParams } from 'react-router-dom';
import { useAuth } from '../auth.jsx';
import { useData } from '../data.jsx';
import { isAdmin } from '../access.js';
import { useTitle } from '../hooks.js';
import { Icon } from '../icons.jsx';
import { getNativeComponent } from '../modules/registry.js';
import { Crumbs, Glyph, Loading, Tag, isOpenable } from '../shell/parts.jsx';

// Adds the project to the app's address so an app can open on that project's data.
// Apps that do not look for these parameters simply ignore them.
function frameUrl(url, project) {
  try {
    const u = new URL(url);
    if (project) {
      u.searchParams.set('hubProject', project.id);
      if (project.job) u.searchParams.set('hubJob', project.job);
    }
    return u.toString();
  } catch {
    return url;
  }
}

function Message({ title, children, actions }) {
  return (
    <div className="host-help">
      <h1 style={{ fontSize: 22, fontWeight: 500 }}>{title}</h1>
      <div className="muted">{children}</div>
      {actions && <div className="btn-row">{actions}</div>}
    </div>
  );
}

export default function ModuleHost() {
  const { moduleId, projectId } = useParams();
  const { user } = useAuth();
  const { modules, projects, loading } = useData();
  const mod = modules.find((m) => m.id === moduleId);
  const project = projectId ? projects.find((p) => p.id === projectId) : null;
  useTitle(mod ? mod.name : 'Tool');
  const src = useMemo(() => (mod && mod.url ? frameUrl(mod.url, project) : ''), [mod, project]);

  if (loading) return <div className="content"><Loading /></div>;

  if (!mod) {
    return (
      <Message
        title={user ? 'Tool not found' : 'Sign in to open this tool'}
        actions={user ? <Link to="/tools" className="btn">All tools</Link> : <Link to={`/login?next=${encodeURIComponent(`/m/${moduleId}`)}`} className="btn solid">Sign in</Link>}
      >
        {user ? 'That tool is not in the Hub, or you do not have access to it.' : 'This tool is not open to the public.'}
      </Message>
    );
  }

  if (mod.locked) {
    return (
      <Message title={`${mod.name} is restricted`} actions={<Link to="/tools" className="btn">All tools</Link>}>
        This tool needs a permission template, and yours does not include it yet. Ask an admin for access.
      </Message>
    );
  }

  const crumbs = project
    ? [{ label: 'Projects', to: '/projects' }, { label: project.name, to: `/p/${project.id}` }, { label: mod.name }]
    : [{ label: 'All tools', to: '/tools' }, { label: mod.name }];

  // Code that lives in this repo.
  if (mod.embed === 'native') {
    const Native = getNativeComponent(mod.id);
    if (Native) {
      return (
        <Suspense fallback={<div className="content"><Loading /></div>}>
          <Native user={user} project={project} module={mod} />
        </Suspense>
      );
    }
  }

  if (!isOpenable(mod)) {
    const planned = mod.status === 'Planned' || mod.status === 'Proposed';
    return (
      <div className="content">
        <Crumbs items={crumbs} />
        <div style={{ display: 'flex', gap: 14, alignItems: 'center' }}>
          <Glyph mod={mod} size={48} />
          <div>
            <h1 style={{ fontSize: 24, fontWeight: 500 }}>{mod.name}</h1>
            <p className="muted">{mod.blurb}</p>
          </div>
          <Tag mod={mod} />
        </div>
        <div className="empty" style={{ textAlign: 'left' }}>
          {planned
            ? `${mod.name} is ${mod.status === 'Planned' ? 'planned' : 'proposed'} and has not been built yet.`
            : `${mod.name} is not connected yet. It needs an address or module code.`}
          {isAdmin(user) && <> <Link to="/admin/modules">Set it up in Admin</Link>.</>}
        </div>
      </div>
    );
  }

  return (
    <div className="host">
      <div className="host-bar">
        <Crumbs items={crumbs} />
        <h1 className="sr-only">{mod.name}</h1>
        <div className="spacer">
          <a className="btn small" href={src} target="_blank" rel="noopener noreferrer">
            <Icon name="external" size={16} /> Open in new tab
          </a>
        </div>
      </div>
      {mod.embed === 'external' ? (
        <Message title={`${mod.name} opens in a new tab`} actions={<a className="btn solid" href={src} target="_blank" rel="noopener noreferrer">Open {mod.name}</a>}>
          This app is set to open outside the Hub.
        </Message>
      ) : (
        <div className="host-frame">
          <iframe
            key={src}
            title={mod.name}
            src={src}
            allow="camera; microphone; clipboard-read; clipboard-write; fullscreen; geolocation"
          />
        </div>
      )}
    </div>
  );
}
