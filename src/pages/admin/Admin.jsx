import React from 'react';
import { NavLink, Navigate, Route, Routes } from 'react-router-dom';
import { useTitle } from '../../hooks.js';
import AdminModules from './AdminModules.jsx';
import AdminUsers from './AdminUsers.jsx';
import AdminProjects from './AdminProjects.jsx';
import AdminTemplates from './AdminTemplates.jsx';
import AdminAssistant from './AdminAssistant.jsx';

const TABS = [
  { to: 'modules', label: 'Tools and modules' },
  { to: 'users', label: 'Users' },
  { to: 'projects', label: 'Projects' },
  { to: 'assistant', label: 'Assistant' },
  { to: 'templates', label: 'Permission templates' },
];

export default function Admin() {
  useTitle('Admin');
  return (
    <div className="content">
      <div className="page-head">
        <div>
          <h1>Admin</h1>
          <p>Who can sign in, which tools exist, and which projects are listed.</p>
        </div>
      </div>
      <nav className="tabs" aria-label="Admin sections">
        {TABS.map((t) => (
          <NavLink key={t.to} to={`/admin/${t.to}`} className={({ isActive }) => `tab${isActive ? ' on' : ''}`}>{t.label}</NavLink>
        ))}
      </nav>
      <Routes>
        <Route index element={<Navigate to="modules" replace />} />
        <Route path="modules" element={<AdminModules />} />
        <Route path="users" element={<AdminUsers />} />
        <Route path="projects" element={<AdminProjects />} />
        <Route path="assistant" element={<AdminAssistant />} />
        <Route path="templates" element={<AdminTemplates />} />
        <Route path="*" element={<Navigate to="modules" replace />} />
      </Routes>
    </div>
  );
}
