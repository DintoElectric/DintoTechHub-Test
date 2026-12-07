import { h, mount, icon, toast, confirmBox, modal } from '../ui.js';
import { api } from '../api.js';
import { state, loadRef } from '../state.js';
import { LISTS, employeeName, fmtDate } from '../schema.js';
import { openEmployeeModal } from '../employee.js';

export default async function render(root, { query }) {
  let tab = query.tab || 'projects';
  const body = h('div');
  const tabs = h('div', { class: 'seg', style: { marginBottom: '18px', flexWrap: 'wrap' } });

  const paintTabs = () => mount(tabs, [['projects', 'Projects'], ['employees', 'Employees'], ['lists', 'Dropdown lists'], ['account', 'Account']].map(([k, l]) =>
    h('button', { class: tab === k ? 'on' : '', onclick: () => { tab = k; paintTabs(); paintBody(); } }, l)));

  // ----- projects -----
  function projectModal(p) {
    const e = p ? { ...p } : { active: true };
    const input = (key, label, extra) => h('div', null, h('label', { class: 'lbl' }, label), h('input', { type: 'text', value: e[key] ?? '', oninput: (ev) => { e[key] = ev.target.value; }, ...extra }));
    const active = h('input', { type: 'checkbox', checked: e.active !== false, onchange: (ev) => { e.active = ev.target.checked; } });
    const close = modal(p ? 'Edit project' : 'New project', h('div', { class: 'fgrid' }, input('number', 'Project number'), input('name', 'Project name *'), h('div', { class: 'full' }, input('location', 'Location')),
      p ? h('label', { class: 'row full', style: { gap: '8px', cursor: 'pointer' } }, active, 'Active project') : null), {
      actions: [h('button', { class: 'btn', onclick: () => close() }, 'Cancel'), h('button', { class: 'btn primary', onclick: async () => {
        try { await api(p ? `/projects/${p.id}` : '/projects', { method: p ? 'PUT' : 'POST', body: e }); await loadRef(); close(); toast('Project saved.'); paintBody(); } catch (err) { toast(err.message, 'err'); }
      } }, 'Save')],
    });
  }

  async function syncFromHub(e) {
    const btn = e.currentTarget; btn.disabled = true;
    try {
      const r = await api('/projects/sync', { method: 'POST', body: {} });
      await loadRef(); paintBody();
      toast(`Hub projects copied: ${r.added} added, ${r.updated} updated.`);
    } catch (err) { toast(err.message, 'err'); btn.disabled = false; }
  }

  function paintProjects() {
    const admin = state.me.isAdmin;
    mount(body, h('div', { class: 'row', style: { marginBottom: '12px' } }, h('p', { class: 'muted grow', style: { margin: 0 } }, 'Projects appear in every record. Mark a finished job inactive instead of deleting it. "Sync from the Hub" copies the Tech Hub project list here so records are filed against the same jobs.'),
      admin ? h('button', { class: 'btn', onclick: syncFromHub }, icon('building', 16), 'Sync from the Hub') : null,
      h('button', { class: 'btn primary', onclick: () => projectModal(null) }, icon('plus', 16), 'New project')),
    h('div', { class: 'table-wrap' }, state.projects.length ? h('table', null, h('thead', null, h('tr', null, ['Number', 'Name', 'Location', 'Status'].map((t) => h('th', null, t)))),
      h('tbody', null, state.projects.map((p) => h('tr', { class: 'link', onclick: () => projectModal(p) },
        h('td', { 'data-label': 'Number' }, p.number), h('td', null, h('b', null, p.name)), h('td', { 'data-label': 'Location' }, p.location),
        h('td', null, h('span', { class: `badge ${p.active ? 'open' : 'closed'}` }, p.active ? 'Active' : 'Inactive')))))) : h('div', { class: 'empty' }, 'No projects yet. Add your first project.')));
  }

  // ----- employees -----
  function paintEmployees() {
    mount(body, h('div', { class: 'row', style: { marginBottom: '12px' } }, h('p', { class: 'muted grow', style: { margin: 0 } }, 'Employee details (including birth date and address) are stored for OSHA reports and are visible only to the authorized accounts.'),
      h('button', { class: 'btn primary', onclick: () => openEmployeeModal(null, paintBody) }, icon('plus', 16), 'New employee')),
    h('div', { class: 'table-wrap' }, state.employees.length ? h('table', null, h('thead', null, h('tr', null, ['Name', 'Job title', 'Supervisor', 'Hire date', 'Status'].map((t) => h('th', null, t)))),
      h('tbody', null, state.employees.map((e) => h('tr', { class: 'link', onclick: () => openEmployeeModal(e, paintBody) },
        h('td', null, h('b', null, employeeName(e))), h('td', { 'data-label': 'Title' }, e.job_title), h('td', { 'data-label': 'Supervisor' }, e.supervisor), h('td', { 'data-label': 'Hired' }, fmtDate(e.hire_date)),
        h('td', null, h('span', { class: `badge ${e.active ? 'open' : 'closed'}` }, e.active ? 'Active' : 'Inactive')))))) : h('div', { class: 'empty' }, 'No employees yet.')));
  }

  // ----- lists -----
  let listKey = 'violation_category';
  function paintLists() {
    const admin = state.me.isAdmin;
    const sel = h('select', { style: { maxWidth: '360px' } }, Object.entries(LISTS).map(([k, l]) => h('option', { value: k, selected: k === listKey }, l)));
    sel.addEventListener('change', () => { listKey = sel.value; paintLists(); });
    const items = state.lists[listKey] || [];
    const add = h('input', { type: 'text', placeholder: 'Add an item', maxlength: 120 });
    const addFn = async (e) => {
      e.preventDefault();
      if (!add.value.trim()) return;
      try { await api('/lists', { method: 'POST', body: { list: listKey, name: add.value } }); await loadRef(); paintLists(); } catch (err) { toast(err.message, 'err'); }
    };
    mount(body,
      !admin ? h('div', { class: 'notice' }, 'Only an admin can change the dropdown lists.') : null,
      h('div', { class: 'row', style: { marginBottom: '12px' } }, sel),
      h('div', { class: 'card' },
        items.map((it) => h('div', { class: 'task' },
          h('input', { type: 'text', value: it.name, disabled: !admin, style: { flex: 1 }, onchange: async (e) => { try { await api(`/lists/${it.id}`, { method: 'PUT', body: { ...it, name: e.target.value } }); await loadRef(); toast('Saved.'); } catch (err) { toast(err.message, 'err'); } } }),
          h('label', { class: 'row small', style: { gap: '6px', cursor: 'pointer' } }, h('input', { type: 'checkbox', checked: it.active, disabled: !admin, onchange: async (e) => { await api(`/lists/${it.id}`, { method: 'PUT', body: { ...it, active: e.target.checked } }); await loadRef(); } }), 'Active'),
          admin ? h('button', { class: 'icon-btn', 'aria-label': `Delete ${it.name}`, onclick: async () => { if (await confirmBox(`Delete "${it.name}" from this list? Existing records keep their text.`)) { await api(`/lists/${it.id}`, { method: 'DELETE' }); await loadRef(); paintLists(); } } }, icon('trash', 16)) : null)),
        admin ? h('form', { class: 'row', style: { marginTop: '12px' }, onsubmit: addFn }, h('div', { class: 'grow' }, add), h('button', { class: 'btn primary', type: 'submit' }, icon('plus', 16), 'Add')) : null));
  }

  function paintAccount() {
    mount(body, h('div', { class: 'card' },
      h('h2', { style: { marginBottom: '10px' } }, 'Your account'),
      h('p', null, 'Signed in as ', h('b', null, state.me.username), state.me.isAdmin ? ' (admin: can delete records and edit dropdown lists).' : ' (safety manager).'),
      h('p', { class: 'muted small' }, 'You sign in once, to the Tech Hub. Only the accounts an admin named for this tool (Tech Hub, Admin, Tools and modules, Safety) can open it or read any of its data. Passwords are changed on the Tech Hub Account page.')));
  }

  function paintBody() {
    if (tab === 'projects') paintProjects();
    else if (tab === 'employees') paintEmployees();
    else if (tab === 'lists') paintLists();
    else paintAccount();
  }

  mount(root, h('div', { class: 'page-head' }, h('h1', null, 'Settings')), tabs, body);
  paintTabs();
  paintBody();
}
