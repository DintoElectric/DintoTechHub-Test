import React from 'react';

// A module is a React component. The Hub passes it who is signed in and, when it was opened
// from inside a project, which project. Reuse the Hub's look with the classes in src/styles.css.
//
// To call this module's own back end, add a function at netlify/functions/<id>-<name>.js
// served at /api/m/<id>/<name>, and keep its saved data under keys that start with "<id>:".
// docs/MODULE-CONTRACT.md has the full rules.
export default function ExampleModule({ user, project }) {
  return (
    <div className="content">
      <div className="page-head">
        <div>
          <h1>Example module</h1>
          <p>
            Signed in as {user?.username}
            {project ? `, working in ${project.name}` : ', no project selected'}.
          </p>
        </div>
      </div>
      <div className="card">This is where the module's screens go.</div>
    </div>
  );
}
