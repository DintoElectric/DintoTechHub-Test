import React from 'react';
import { PROFILES } from '../../../shared/catalog.js';
import { useData } from '../../data.jsx';

// Phase 2. Nothing here changes access yet: it shows what the permission templates will replace.
export default function AdminTemplates() {
  const { modules } = useData();
  const restricted = modules.filter((m) => m.visibility === 'restricted');
  return (
    <>
      <div className="notice">
        Permission templates are the next phase. Today, access comes from each account's role and each tool's "Who can open it" setting.
      </div>

      <section className="card">
        <div className="card-head"><h2>Restricted tools today</h2></div>
        {restricted.length === 0 ? <p className="muted small">No tool is marked Restricted.</p> : (
          <ul style={{ margin: 0, paddingLeft: 18 }}>
            {restricted.map((m) => <li key={m.id}><b>{m.name}</b> <span className="muted">is open to Admins only.</span></li>)}
          </ul>
        )}
        <p className="small muted" style={{ marginTop: 12 }}>
          A template will say which profile can open each restricted tool, and at what level (view, edit, admin).
          The Hub already asks one function, canAccess in src/access.js, before showing or opening any tool, so templates only change that function.
        </p>
      </section>

      <section aria-label="Planned templates">
        <div className="group-title"><h2>Profiles to give templates</h2></div>
        <div className="template-grid">
          {PROFILES.map((p) => (
            <div key={p} className="template-card"><b>{p}</b>No template yet</div>
          ))}
        </div>
      </section>
    </>
  );
}
