// Add / edit an employee (the fields the OSHA forms need).
import { h, modal, toast } from './ui.js';
import { api } from './api.js';
import { state } from './state.js';
import { employeeName } from './schema.js';

const GENDERS = ['Male', 'Female', 'Other'];

export function openEmployeeModal(emp, onSaved) {
  const e = emp ? { ...emp } : { active: true };
  const inp = (key, type = 'text', extra = {}) => {
    const i = h('input', { type, value: e[key] ?? '', ...extra });
    i.addEventListener('input', () => { e[key] = i.value; });
    return i;
  };
  const fld = (label, control, full) => h('div', { class: full ? 'full' : '' }, h('label', { class: 'lbl' }, label), control);
  const gender = h('select', null, h('option', { value: '' }, 'Select gender...'), GENDERS.map((g) => h('option', { value: g, selected: e.gender === g }, g)));
  gender.addEventListener('change', () => { e.gender = gender.value; });
  const active = h('input', { type: 'checkbox', checked: e.active !== false });
  active.addEventListener('change', () => { e.active = active.checked; });
  const err = h('p', { class: 'notice err hidden' });
  const supervisors = h('datalist', { id: 'supervisor-names' }, state.employees.map((x) => h('option', { value: employeeName(x) })));

  const body = h('div', { class: 'fgrid' },
    fld('First name *', inp('first_name', 'text', { autofocus: true })), fld('Last name *', inp('last_name')),
    fld('Middle name', inp('middle_name')), fld('Job title', inp('job_title')),
    fld('Street address', inp('street'), true),
    fld('City', inp('city')), fld('State / province', inp('state')),
    fld('ZIP', inp('zip')), fld('Gender', gender),
    fld('Birth date', inp('birth_date', 'date')), fld('Hire date', inp('hire_date', 'date')),
    fld('Employee\'s supervisor', inp('supervisor', 'text', { list: 'supervisor-names' }), true),
    emp ? h('div', { class: 'full' }, h('label', { class: 'row', style: { gap: '8px', cursor: 'pointer' } }, active, 'Active employee')) : null,
    err, supervisors);

  const close = modal(emp ? 'Edit employee' : 'New employee', body, {
    wide: true,
    actions: [
      h('button', { class: 'btn', onclick: () => close() }, 'Cancel'),
      h('button', {
        class: 'btn primary', onclick: async (ev) => {
          ev.target.disabled = true;
          try {
            const saved = await api(emp ? `/employees/${emp.id}` : '/employees', { method: emp ? 'PUT' : 'POST', body: e });
            const idx = state.employees.findIndex((x) => x.id === saved.id);
            if (idx >= 0) state.employees[idx] = saved; else state.employees.push(saved);
            state.employees.sort((a, b) => (b.active - a.active) || a.last_name.localeCompare(b.last_name));
            close();
            toast('Employee saved.');
            onSaved?.(saved);
          } catch (ex) {
            err.textContent = ex.message;
            err.classList.remove('hidden');
            ev.target.disabled = false;
          }
        },
      }, 'Save employee'),
    ],
  });
}
