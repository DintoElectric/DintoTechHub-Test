import React from 'react';
import { Icon } from '../../icons.jsx';
import { Crumbs } from '../../shell/parts.jsx';

// Safety is a self-contained page served by the Hub at /safety/ (public/safety/). This wrapper shows
// it inside the Hub's layout. Both use the same Hub sign-in, so there is no second login.
// Who may open it is decided on the server: Admin, Tools and modules, Safety.
export default function Safety({ project }) {
  const params = new URLSearchParams({ embed: '1' });
  if (project) params.set('hubProject', project.id);
  const src = `/safety/?${params.toString()}`;
  const crumbs = project
    ? [{ label: 'Projects', to: '/projects' }, { label: project.name, to: `/p/${project.id}` }, { label: 'Safety' }]
    : [{ label: 'All tools', to: '/tools' }, { label: 'Safety' }];
  return (
    <div className="host">
      <div className="host-bar">
        <Crumbs items={crumbs} />
        <h1 className="sr-only">Safety</h1>
        <div className="spacer">
          <a className="btn small" href="/safety/" target="_blank" rel="noopener noreferrer">
            <Icon name="external" size={16} /> Open full screen (for phones)
          </a>
        </div>
      </div>
      <div className="host-frame">
        <iframe
          key={src}
          title="Safety"
          src={src}
          allow="camera; fullscreen; clipboard-write"
        />
      </div>
    </div>
  );
}
