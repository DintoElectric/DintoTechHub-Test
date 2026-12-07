import React from 'react';
import { Icon } from '../../icons.jsx';
import { Crumbs } from '../../shell/parts.jsx';

// Drawings is a self-contained page served by the Hub at /drawings/ (public/drawings/). This wrapper
// shows it inside the Hub's layout. Both use the same Hub sign-in, so there is no second login.
// Opened from a Hub project, it goes straight to that project's drawing set.
// Who may open it is decided on the server: Admin, Tools and modules, Drawings.
export default function Drawings({ project }) {
  const params = new URLSearchParams({ embed: '1' });
  if (project) params.set('hubProject', project.id);
  const src = `/drawings/?${params.toString()}`;
  const crumbs = project
    ? [{ label: 'Projects', to: '/projects' }, { label: project.name, to: `/p/${project.id}` }, { label: 'Drawings' }]
    : [{ label: 'All tools', to: '/tools' }, { label: 'Drawings' }];
  return (
    <div className="host">
      <div className="host-bar">
        <Crumbs items={crumbs} />
        <h1 className="sr-only">Drawings</h1>
        <div className="spacer">
          <a className="btn small" href="/drawings/" target="_blank" rel="noopener noreferrer">
            <Icon name="external" size={16} /> Open full screen (for tablets)
          </a>
        </div>
      </div>
      <div className="host-frame">
        <iframe
          key={src}
          title="Drawings"
          src={src}
          allow="fullscreen; clipboard-write"
        />
      </div>
    </div>
  );
}
