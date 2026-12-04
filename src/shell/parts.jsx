import React from 'react';
import { Link } from 'react-router-dom';
import { Icon } from '../icons.jsx';
import { hasNative } from '../modules/registry.js';

export const logoSrc = (logo) => {
  if (!logo) return '';
  return /^(https?:|\/|data:)/i.test(logo) ? logo : `/${logo}`;
};

// Can this module actually be opened today? Planned and Proposed ones, and any module
// with no address and no code in this repo, are shown but not clickable.
export function isOpenable(mod) {
  if (!mod || mod.locked) return false;
  if (mod.status === 'Planned' || mod.status === 'Proposed') return false;
  return !!mod.url || (mod.embed === 'native' && hasNative(mod.id));
}

export function tagFor(mod) {
  if (mod.locked || mod.visibility === 'restricted') return { label: 'Restricted', cls: 'restricted' };
  if (mod.embed === 'external') return { label: 'External', cls: 'external' };
  return { label: mod.status, cls: String(mod.status).toLowerCase() };
}

export function Tag({ mod }) {
  const t = tagFor(mod);
  return <span className={`tag ${t.cls}`}>{t.label}</span>;
}

export function Glyph({ mod, size = 40 }) {
  const src = logoSrc(mod.logo);
  return (
    <span className="glyph" style={{ width: size, height: size }}>
      {src ? <img className={mod.logoFit === 'cover' ? 'cover' : 'contain'} src={src} alt="" /> : <Icon name={mod.icon} size={Math.round(size * 0.55)} />}
    </span>
  );
}

// Where does clicking a module go? Inside a project, the module opens with that project's context.
export function moduleTarget(mod, projectId) {
  if (mod.embed === 'external' && mod.url && !mod.locked) return { kind: 'external', href: mod.url };
  return { kind: 'internal', to: projectId ? `/p/${projectId}/m/${mod.id}` : `/m/${mod.id}` };
}

export function ModuleLink({ mod, projectId, className, children, onClick }) {
  const t = moduleTarget(mod, projectId);
  if (t.kind === 'external') {
    return <a className={className} href={t.href} target="_blank" rel="noopener noreferrer" onClick={onClick}>{children}</a>;
  }
  return <Link className={className} to={t.to} onClick={onClick}>{children}</Link>;
}

export function Loading({ label = 'Loading…' }) {
  return <div className="empty" role="status">{label}</div>;
}

export function Crumbs({ items }) {
  return (
    <nav className="crumbs" aria-label="Breadcrumb">
      {items.map((it, i) => (
        <React.Fragment key={`${it.label}-${i}`}>
          {i > 0 && <Icon name="chevronRight" size={14} />}
          {it.to ? <Link to={it.to}>{it.label}</Link> : <span>{it.label}</span>}
        </React.Fragment>
      ))}
    </nav>
  );
}

// A directory tile: used by the Tools page and the viewer and public home pages.
export function ToolTile({ mod, projectId }) {
  const open = isOpenable(mod);
  const note = mod.locked
    ? 'Needs a permission template. Ask an admin.'
    : mod.status === 'Planned' ? 'On the list, not built yet.'
      : mod.status === 'Proposed' ? 'Suggested Procore replacement.'
        : !open ? 'Not connected yet.' : '';
  const body = (
    <>
      <span className="top">
        <Glyph mod={mod} />
        <Tag mod={mod} />
      </span>
      <span className="name">{mod.name}</span>
      <span className="blurb">{mod.blurb}</span>
      {note && <span className="foot"><span>{mod.locked && <Icon name="lock" size={12} style={{ marginRight: 4, verticalAlign: '-1px' }} />}{note}</span></span>}
    </>
  );
  if (!open) return <div className="tile dim">{body}</div>;
  return <ModuleLink mod={mod} projectId={projectId} className="tile">{body}</ModuleLink>;
}

