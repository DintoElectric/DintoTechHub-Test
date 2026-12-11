import React, { useMemo } from 'react';
import { Link, useParams } from 'react-router-dom';
import { useAuth } from '../auth.jsx';
import { useData } from '../data.jsx';
import { isAdmin, projectMenuModules } from '../access.js';
import { useTitle } from '../hooks.js';
import { Crumbs, Loading, ToolTile } from '../shell/parts.jsx';
import ProjectTasks from '../widgets/ProjectTasks.jsx';

export default function ProjectOverview() {
  const { projectId } = useParams();
  const { user } = useAuth();
  const { projects, modules, loading } = useData();
  const project = projects.find((p) => p.id === projectId);
  useTitle(project ? project.name : 'Project');
  const tools = useMemo(() => projectMenuModules(modules, user), [modules, user]);

  if (loading) return <div className="content"><Loading /></div>;
  if (!project) {
    return (
      <div className="content">
        <div className="page-head"><div><h1>Project not found</h1><p>It may have been removed.</p></div></div>
        <div><Link to="/projects" className="btn">All projects</Link></div>
      </div>
    );
  }

  const details = [
    ['Job number', project.job || 'Not set'],
    ['General contractor', project.gc || 'Not set'],
    ['Phase', project.phase],
    ['Status', project.status === 'archived' ? 'Archived' : 'Active'],
  ];

  return (
    <div className="content">
      <Crumbs items={[{ label: 'Projects', to: '/projects' }, { label: project.name }]} />
      <div className="page-head">
        <div>
          <h1>{project.name}</h1>
          <p>{[project.job && `Job ${project.job}`, project.gc].filter(Boolean).join(' · ')}</p>
        </div>
        <div className="btn-row">
          <span className="tag beta">{project.phase}</span>
          {isAdmin(user) && <Link to="/admin/projects" className="btn small">Edit project</Link>}
        </div>
      </div>

      <section aria-labelledby="tools-h">
        <div className="card-head" style={{ marginBottom: 10 }}>
          <h2 id="tools-h">Tools in this project</h2>
          <span className="tiny muted">Tools open with this project selected</span>
        </div>
        {tools.length === 0 ? <div className="empty">No tools are set up for projects yet.</div> : (
          <div className="tiles">{tools.map((m) => <ToolTile key={m.id} mod={m} projectId={project.id} />)}</div>
        )}
      </section>

      {user && user.role !== 'viewer' && <ProjectTasks key={project.id} project={project} />}

      <section className="card" aria-labelledby="det-h">
        <div className="card-head"><h2 id="det-h">Project details</h2></div>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: '14px 40px' }}>
          {details.map(([k, v]) => (
            <div key={k} className="stat"><div className="k">{k}</div><div className="v">{v}</div></div>
          ))}
        </div>
        <p className="small muted" style={{ marginTop: 16 }}>
          RFIs, drawing sets, crew and look-ahead will show here as each tool is connected to project records.
        </p>
      </section>
    </div>
  );
}
