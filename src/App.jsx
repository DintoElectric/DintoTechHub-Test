import React from 'react';
import { Navigate, Route, Routes, useLocation } from 'react-router-dom';
import { useAuth } from './auth.jsx';
import { isAdmin } from './access.js';
import Shell from './shell/Shell.jsx';
import { Loading } from './shell/parts.jsx';
import Login from './pages/Login.jsx';
import Home from './pages/Home.jsx';
import Projects from './pages/Projects.jsx';
import ProjectOverview from './pages/ProjectOverview.jsx';
import Tools from './pages/Tools.jsx';
import ModuleHost from './pages/ModuleHost.jsx';
import CalendarPage from './pages/CalendarPage.jsx';
import Account from './pages/Account.jsx';
import Assistant from './pages/Assistant.jsx';
import TaskHistory from './pages/TaskHistory.jsx';
import Admin from './pages/admin/Admin.jsx';
import NotFound from './pages/NotFound.jsx';

function RequireAuth({ children }) {
  const { user, ready } = useAuth();
  const location = useLocation();
  if (!ready) return <div className="content"><Loading /></div>;
  if (!user) return <Navigate to={`/login?next=${encodeURIComponent(location.pathname + location.search)}`} replace />;
  return children;
}

function RequireAdmin({ children }) {
  const { user } = useAuth();
  if (!isAdmin(user)) {
    return (
      <div className="content">
        <div className="notice warn">This page is for administrators.</div>
      </div>
    );
  }
  return children;
}

export default function App() {
  const { ready } = useAuth();
  if (!ready) return <div className="login-wrap"><Loading /></div>;

  return (
    <Routes>
      <Route path="/login" element={<Login />} />
      <Route element={<Shell />}>
        <Route index element={<Home />} />
        <Route path="tools" element={<Tools />} />
        <Route path="m/:moduleId" element={<ModuleHost />} />
        <Route path="projects" element={<RequireAuth><Projects /></RequireAuth>} />
        <Route path="p/:projectId" element={<RequireAuth><ProjectOverview /></RequireAuth>} />
        <Route path="p/:projectId/m/:moduleId" element={<RequireAuth><ModuleHost /></RequireAuth>} />
        <Route path="calendar" element={<RequireAuth><CalendarPage /></RequireAuth>} />
        <Route path="assistant" element={<RequireAuth><Assistant /></RequireAuth>} />
        <Route path="tasks/history" element={<RequireAuth><TaskHistory /></RequireAuth>} />
        <Route path="account" element={<RequireAuth><Account /></RequireAuth>} />
        <Route path="admin/*" element={<RequireAuth><RequireAdmin><Admin /></RequireAdmin></RequireAuth>} />
        <Route path="*" element={<NotFound />} />
      </Route>
    </Routes>
  );
}
