// Tasks on a calendar. Corrective-action due dates from records show up here too.
import { h, mount, icon, toast, today } from '../ui.js';
import { api } from '../api.js';
import { state, projectLabel } from '../state.js';
import { fmtDate, fmtTime } from '../schema.js';

const iso = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const DOW = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

export default async function render(root) {
  let month = new Date(); month.setDate(1);
  let selected = today();
  let tasks = []; let fixes = [];
  const calBox = h('div'); const sideBox = h('div');

  const gridRange = () => {
    const start = new Date(month); start.setDate(1 - start.getDay());
    const end = new Date(start); end.setDate(start.getDate() + 41);
    return { start, end };
  };

  async function load() {
    const { end } = gridRange();
    const res = await api(`/tasks?to=${iso(end)}`);
    tasks = res.tasks; fixes = res.correctiveDue;
    paint();
  }

  function paint() {
    const { start } = gridRange();
    const days = [];
    for (let i = 0; i < 42; i++) {
      const d = new Date(start); d.setDate(start.getDate() + i);
      const key = iso(d);
      const ts = tasks.filter((t) => t.due_date === key);
      const fs = fixes.filter((x) => x.corrective_due === key);
      const total = ts.length + fs.length;
      const evs = [...fs.map((x) => ({ t: x.title || x.case_no, cls: 'fix' })), ...ts.map((t) => ({ t: t.title, cls: t.done ? 'done' : '' }))];
      days.push(h('button', { class: `day${d.getMonth() !== month.getMonth() ? ' other' : ''}${key === today() ? ' today' : ''}${key === selected ? ' sel' : ''}`, onclick: () => { selected = key; paint(); } },
        h('span', { class: 'n' }, d.getDate()), total ? h('span', { class: 'dot' }, total) : null,
        evs.slice(0, 3).map((e) => h('span', { class: `ev ${e.cls}` }, e.t)), evs.length > 3 ? h('span', { class: 'small muted' }, `+${evs.length - 3} more`) : null));
    }
    mount(calBox,
      h('div', { class: 'row', style: { marginBottom: '10px' } },
        h('button', { class: 'icon-btn', 'aria-label': 'Previous month', onclick: () => { month.setMonth(month.getMonth() - 1); load(); } }, icon('back')),
        h('h2', { style: { minWidth: '160px', textAlign: 'center' } }, month.toLocaleDateString([], { month: 'long', year: 'numeric' })),
        h('button', { class: 'icon-btn', 'aria-label': 'Next month', onclick: () => { month.setMonth(month.getMonth() + 1); load(); } }, icon('chevron')),
        h('button', { class: 'btn sm', onclick: () => { month = new Date(); month.setDate(1); selected = today(); load(); } }, 'Today')),
      h('div', { class: 'cal' }, DOW.map((d) => h('div', { class: 'dow' }, d)), days));
    paintSide();
  }

  const taskRow = (t) => h('div', { class: `task${t.done ? ' done' : ''}` },
    h('input', { type: 'checkbox', checked: t.done, 'aria-label': `Mark ${t.title} done`, onchange: async (e) => {
      try { const s = await api(`/tasks/${t.id}`, { method: 'PUT', body: { ...t, done: e.target.checked } }); Object.assign(t, s); paint(); } catch (err) { toast(err.message, 'err'); }
    } }),
    h('div', { class: 't' }, h('b', null, t.title), h('div', { class: 'small muted' }, [t.due_time ? fmtTime(t.due_time) : '', t.due_date && t.due_date !== selected ? fmtDate(t.due_date) : ''].filter(Boolean).join('  |  '))),
    h('button', { class: 'icon-btn', 'aria-label': 'Delete task', onclick: async () => { await api(`/tasks/${t.id}`, { method: 'DELETE' }); tasks = tasks.filter((x) => x.id !== t.id); paint(); } }, icon('trash', 16)));

  function paintSide() {
    const dayTasks = tasks.filter((t) => t.due_date === selected);
    const dayFixes = fixes.filter((x) => x.corrective_due === selected);
    const overdue = tasks.filter((t) => !t.done && t.due_date && t.due_date < today());
    const undated = tasks.filter((t) => !t.done && !t.due_date);
    const title = h('input', { type: 'text', placeholder: 'Add a task for this day', maxlength: 200 });
    const time = h('input', { type: 'time', style: { width: '130px' } });
    const proj = h('select', null, h('option', { value: '' }, 'No project'), state.projects.filter((p) => p.active).map((p) => h('option', { value: p.id }, projectLabel(p))));
    const add = async (e) => {
      e?.preventDefault();
      if (!title.value.trim()) return;
      try {
        const t = await api('/tasks', { method: 'POST', body: { title: title.value, due_date: selected, due_time: time.value || null, project_id: proj.value || null } });
        tasks.push(t); paint();
      } catch (err) { toast(err.message, 'err'); }
    };
    mount(sideBox,
      h('div', { class: 'card' },
        h('h2', { style: { marginBottom: '10px' } }, new Date(`${selected}T12:00`).toLocaleDateString([], { weekday: 'long', month: 'long', day: 'numeric' })),
        dayFixes.map((x) => h('div', { class: 'task' }, h('span', { class: 'chip static' }, 'Corrective action'), h('a', { class: 't', href: `#/records/${x.id}` }, h('b', null, x.case_no), ` ${x.title || ''}`))),
        dayTasks.map(taskRow),
        !dayTasks.length && !dayFixes.length ? h('p', { class: 'muted small' }, 'Nothing scheduled.') : null,
        h('form', { onsubmit: add, style: { marginTop: '12px', display: 'grid', gap: '8px' } }, title, h('div', { class: 'row' }, time, h('div', { class: 'grow' }, proj)), h('button', { class: 'btn primary', type: 'submit' }, icon('plus', 16), 'Add task'))),
      overdue.length ? h('div', { class: 'card' }, h('h3', { style: { marginBottom: '8px' } }, 'Overdue'), overdue.map(taskRow)) : null,
      undated.length ? h('div', { class: 'card' }, h('h3', { style: { marginBottom: '8px' } }, 'No date'), undated.map(taskRow)) : null);
  }

  mount(root, h('div', { class: 'page-head' }, h('div', null, h('h1', null, 'Tasks & calendar'), h('div', { class: 'sub' }, 'Red items are corrective actions due on safety records.'))),
    h('div', { class: 'cal-wrap' }, calBox, sideBox));
  await load();
}
