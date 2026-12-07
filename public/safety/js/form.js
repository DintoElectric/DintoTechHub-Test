// Builds form controls from the field definitions in schema.js.
import { h, icon } from './ui.js';
import { state, activeNames, employeeById } from './state.js';
import { employeeName, EMPLOYEE_FIELDS } from './schema.js';
import { openEmployeeModal } from './employee.js';

// store = { get(key), set(key, value) }
export function makeField(f, store, { onChange } = {}) {
  const change = (v) => { store.set(f.key, v); onChange?.(f.key, v); };
  const label = h('label', { class: 'lbl' }, f.label, f.required ? h('span', { class: 'req' }, ' *') : null);
  const help = f.help ? h('div', { class: 'help' }, f.help) : null;
  const wrap = (control, full) => h('div', { class: full ? 'full' : '' }, label, help, control);
  const val = store.get(f.key);

  switch (f.type) {
    case 'textarea': {
      const ta = h('textarea', { maxlength: f.max || null, rows: f.rows || 3, value: val ?? '' });
      const counter = f.max ? h('div', { class: 'counter' }) : null;
      const upd = () => { if (counter) counter.textContent = `You have ${f.max - ta.value.length} characters remaining.`; };
      ta.addEventListener('input', () => { change(ta.value); upd(); });
      upd();
      return wrap([ta, counter], true);
    }
    case 'number': {
      const inp = h('input', { type: 'number', min: 0, step: 1, inputmode: 'numeric', value: val ?? '' });
      inp.addEventListener('input', () => change(inp.value === '' ? undefined : Number(inp.value)));
      return wrap(inp);
    }
    case 'date':
    case 'time': {
      const inp = h('input', { type: f.type, value: val ?? '' });
      inp.addEventListener('input', () => change(inp.value || undefined));
      return wrap(inp);
    }
    case 'bool': {
      const yes = h('button', { type: 'button' }, 'Yes');
      const no = h('button', { type: 'button' }, 'No');
      const paint = () => { const v = store.get(f.key); yes.classList.toggle('on', v === true); no.classList.toggle('on', v === false); };
      const set = (v) => { change(store.get(f.key) === v ? undefined : v); paint(); };
      yes.onclick = () => set(true);
      no.onclick = () => set(false);
      paint();
      return wrap(h('div', { class: 'seg', role: 'group' }, yes, no));
    }
    case 'check': {
      const cb = h('input', { type: 'checkbox', checked: !!val });
      cb.addEventListener('change', () => change(cb.checked || undefined));
      return h('div', null, h('label', { class: 'row', style: { gap: '8px', cursor: 'pointer', fontWeight: 600 } }, cb, f.label));
    }
    case 'select': {
      const names = f.list ? activeNames(f.list, [val]) : f.options;
      const sel = h('select', null, h('option', { value: '' }, 'Select...'), names.map((n) => h('option', { value: n, selected: n === val }, n)));
      sel.addEventListener('change', () => change(sel.value || undefined));
      return wrap(sel);
    }
    case 'multi': {
      const names = activeNames(f.list, store.get(f.key) || []);
      const box = h('div', { class: 'chips' });
      const paint = () => {
        const cur = store.get(f.key) || [];
        box.querySelectorAll('button').forEach((b) => b.classList.toggle('on', cur.includes(b.dataset.name)));
      };
      for (const n of names) {
        box.appendChild(h('button', {
          type: 'button', class: 'chip', 'data-name': n, onclick: () => {
            const cur = store.get(f.key) || [];
            change(cur.includes(n) ? cur.filter((x) => x !== n) : [...cur, n]);
            paint();
          },
        }, n));
      }
      paint();
      return wrap(box, true);
    }
    case 'people': {
      const list = h('div', { class: 'chips', style: { marginBottom: '8px' } });
      const input = h('input', { type: 'text', placeholder: 'Type a name and press Enter', list: 'people-names' });
      const paint = () => {
        list.replaceChildren(...(store.get(f.key) || []).map((n) => h('span', { class: 'chip on' }, n,
          h('button', { type: 'button', 'aria-label': `Remove ${n}`, style: { background: 'none', border: 0, color: '#fff', cursor: 'pointer', padding: 0, display: 'inline-flex' }, onclick: () => { change((store.get(f.key) || []).filter((x) => x !== n)); paint(); } }, icon('x', 14)))));
      };
      const add = () => {
        const v = input.value.trim().replace(/,$/, '');
        if (v) { const cur = store.get(f.key) || []; if (!cur.includes(v)) change([...cur, v]); }
        input.value = '';
        paint();
      };
      input.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ',') { e.preventDefault(); add(); } });
      input.addEventListener('blur', add);
      paint();
      return wrap([list, input, peopleDatalist()], true);
    }
    case 'employee': return employeeField(f, store, change, label, help);
    default: {
      const inp = h('input', { type: 'text', maxlength: f.max || null, value: val ?? '' });
      inp.addEventListener('input', () => change(inp.value));
      return wrap(inp);
    }
  }
}

function peopleDatalist() {
  let dl = document.getElementById('people-names');
  if (!dl) { dl = h('datalist', { id: 'people-names' }); document.body.appendChild(dl); }
  dl.replaceChildren(...state.employees.filter((e) => e.active).map((e) => h('option', { value: employeeName(e) })));
  return h('span');
}

function employeeField(f, store, change, label, help) {
  const card = h('div');
  const sel = h('select');
  const fill = () => {
    const cur = store.get(f.key);
    const emps = state.employees.filter((e) => e.active || e.id === cur);
    sel.replaceChildren(h('option', { value: '' }, 'Select employee...'),
      ...emps.map((e) => h('option', { value: e.id, selected: e.id === cur }, employeeName(e))));
    const e = employeeById(cur);
    card.replaceChildren();
    if (e) {
      const dl = h('dl', { class: 'emp-card' });
      for (const [lab, get] of EMPLOYEE_FIELDS) { const v = get(e); if (v) dl.append(h('dt', null, lab), h('dd', null, v)); }
      card.append(dl, h('button', { type: 'button', class: 'btn sm', style: { marginTop: '8px' }, onclick: () => openEmployeeModal(e, () => fill()) }, 'Edit employee info'));
    }
  };
  sel.addEventListener('change', () => { change(sel.value ? Number(sel.value) : undefined); fill(); });
  fill();
  return h('div', { class: 'full' }, label, help,
    h('div', { class: 'row' }, h('div', { class: 'grow' }, sel),
      h('button', { type: 'button', class: 'btn', onclick: () => openEmployeeModal(null, (emp) => { change(emp.id); fill(); }) }, icon('plus', 16), 'New employee')),
    card);
}
