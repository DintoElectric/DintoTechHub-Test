import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { api } from './api.js';
import { useAuth } from './auth.jsx';

// Loads the modules, projects and personal pins once per sign-in and shares them
// with every page. Admin pages call the setters to keep the lists in step after a change.
const DataContext = createContext(null);

export function DataProvider({ children }) {
  const { user, ready } = useAuth();
  const [modules, setModules] = useState([]);
  const [projects, setProjects] = useState([]);
  const [pins, setPinsState] = useState(null); // null = use the default pins
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const mods = await api.get('/api/modules');
      setModules(mods.modules || []);
      if (user) {
        const [pr, pf] = await Promise.all([api.get('/api/projects'), api.get('/api/prefs')]);
        setProjects(pr.projects || []);
        setPinsState(pf.prefs?.pins ?? null);
      } else {
        setProjects([]);
        setPinsState(null);
      }
    } catch (err) {
      setError(err.message || 'Could not load the Hub');
    } finally {
      setLoading(false);
    }
  }, [user]);

  useEffect(() => {
    if (!ready) return;
    load();
  }, [ready, load]);

  const savePins = useCallback(async (next) => {
    setPinsState(next);
    try { await api.put('/api/prefs', { pins: next }); } catch { /* keep the local choice */ }
  }, []);

  const value = useMemo(() => ({
    modules, setModules, projects, setProjects, pins, savePins, loading, error, reload: load,
    moduleById: (id) => modules.find((m) => m.id === id),
    projectById: (id) => projects.find((p) => p.id === id),
  }), [modules, projects, pins, savePins, loading, error, load]);

  return <DataContext.Provider value={value}>{children}</DataContext.Provider>;
}

export const useData = () => useContext(DataContext);
