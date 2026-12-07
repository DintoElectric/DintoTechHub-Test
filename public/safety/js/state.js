// Shared reference data (projects, employees, dropdown lists) loaded once and refreshed on demand.
import { api } from './api.js';

export const state = { me: null, projects: [], employees: [], lists: {}, dirty: false, scopeProject: null };

export async function loadRef() {
  const data = await api('/bootstrap');
  state.projects = data.projects;
  state.employees = data.employees;
  state.lists = data.lists;
  return state;
}

export const activeNames = (list, keep = []) => {
  const items = state.lists[list] || [];
  const names = items.filter((i) => i.active).map((i) => i.name);
  for (const k of keep) if (k && !names.includes(k)) names.push(k);
  return names;
};

export const projectById = (id) => state.projects.find((p) => p.id === Number(id));
export const projectLabel = (p) => (p ? [p.number, p.name].filter(Boolean).join(' - ') : '');
export const employeeById = (id) => state.employees.find((e) => e.id === Number(id));
