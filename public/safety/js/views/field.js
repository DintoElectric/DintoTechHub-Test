import { h, mount, icon, toast, canCapture } from '../ui.js';
import { api } from '../api.js';
import { state } from '../state.js';
import { today } from '../ui.js';
import { fmtTime } from '../schema.js';

export default async function render(root) {
  const [drafts, tasks] = await Promise.all([
    api('/records?status=draft&limit=200'),
    api(`/tasks?to=${today()}`).catch(() => ({ tasks: [] })),
  ]);
  const due = tasks.tasks.filter((t) => !t.done && t.due_date && t.due_date <= today());
  const tile = (href, ic, title, sub, pill, cls = '') => h('a', { class: `field-tile ${cls}`, href },
    h('div', { class: 'ic' }, icon(ic, 26)), h('b', null, title), sub ? h('span', null, sub) : null, pill ? h('span', { class: 'pill' }, pill) : null);

  const dueList = h('div');
  const paintDue = () => {
    mount(dueList, due.length ? h('div', { class: 'card', style: { marginTop: '14px' } }, h('div', { class: 'card-head' }, h('h2', null, 'Due today')),
      due.map((t) => h('div', { class: 'task' }, h('input', { type: 'checkbox', onchange: async (e) => {
        try { await api(`/tasks/${t.id}`, { method: 'PUT', body: { ...t, done: e.target.checked } }); due.splice(due.indexOf(t), 1); paintDue(); toast('Done.'); } catch (err) { toast(err.message, 'err'); e.target.checked = false; }
      } }), h('div', { class: 't' }, h('b', null, t.title), t.due_time ? h('div', { class: 'small muted' }, fmtTime(t.due_time)) : null)))) : null);
  };
  paintDue();

  mount(root,
    h('div', { class: 'page-head' }, h('div', null, h('h1', null, 'Field'), h('div', { class: 'sub' }, `Hi ${state.me.name || ''}. Capture it now, finalize it at your desk.`))),
    h('div', { class: 'field-tiles' },
      canCapture() ? tile('#/field/capture', 'camera', 'Quick capture', 'Photos + a quick note become a draft observation', null, 'hero') : null,
      tile('#/records?status=draft', 'file', 'Drafts', 'Finish on the desktop', drafts.records.length || null),
      tile('#/records/new', 'plus', 'Full report', 'Start a complete record'),
      tile('#/notes', 'note', 'Notes', 'Like the Notes app'),
      tile('#/tasks', 'calendar', 'Tasks', 'Calendar and to-dos', due.length || null),
      tile('#/checklists', 'checklist', 'Checklists', 'Tick things off on site'),
      tile('#/records', 'list', 'All records', 'Search and review'),
      tile('#/', 'home', 'Dashboard', 'Numbers at a glance'),
      tile('#/settings', 'gear', 'Settings', 'Projects, people, lists')),
    dueList);
}
