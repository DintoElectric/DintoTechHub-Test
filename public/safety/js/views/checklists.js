// Checklists for site walks and inspections. Save one as a template and reuse it each time.
import { h, mount, icon, toast, confirmBox, modal } from '../ui.js';
import { api } from '../api.js';
import { state, projectLabel } from '../state.js';

export default async function render(root) {
  let lists = (await api('/checklists')).checklists;
  let openId = null;
  const box = h('div');
  const reload = async () => { lists = (await api('/checklists')).checklists; paint(); };
  const prog = (l) => { const done = l.items.filter((i) => i.done).length; return { done, total: l.items.length, pct: l.items.length ? (done / l.items.length) * 100 : 0 }; };

  function paint() { if (openId) paintDetail(lists.find((l) => l.id === openId)); else paintList(); }

  function useTemplate(t) {
    const title = h('input', { type: 'text', value: `${t.title} - ${new Date().toLocaleDateString()}` });
    const proj = h('select', null, h('option', { value: '' }, 'No project'), state.projects.filter((p) => p.active).map((p) => h('option', { value: p.id }, projectLabel(p))));
    const close = modal('Start checklist', h('div', null, h('label', { class: 'lbl' }, 'Name'), title, h('label', { class: 'lbl', style: { marginTop: '12px' } }, 'Project'), proj), {
      actions: [h('button', { class: 'btn', onclick: () => close() }, 'Cancel'), h('button', { class: 'btn primary', onclick: async () => {
        const c = await api(`/checklists/${t.id}/clone`, { method: 'POST', body: { title: title.value, project_id: proj.value || null } });
        close(); await reload(); openId = c.id; paint();
      } }, 'Start')],
    });
  }

  function paintList() {
    const name = h('input', { type: 'text', placeholder: 'New checklist name', maxlength: 160 });
    const create = async (e, template = false) => {
      e?.preventDefault();
      if (!name.value.trim()) return;
      const c = await api('/checklists', { method: 'POST', body: { title: name.value, is_template: template } });
      await reload(); openId = c.id; paint();
    };
    const card = (l, tpl) => h('div', { class: 'card', style: { cursor: 'pointer' }, onclick: () => { openId = l.id; paint(); } },
      h('div', { class: 'row' }, h('b', { class: 'grow' }, l.title), tpl
        ? h('button', { class: 'btn sm primary', onclick: (e) => { e.stopPropagation(); useTemplate(l); } }, 'Use template')
        : h('span', { class: 'small muted' }, `${prog(l).done}/${prog(l).total}`)),
      !tpl ? h('div', { class: 'progress', style: { marginTop: '8px' } }, h('i', { style: { width: `${prog(l).pct}%` } })) : h('div', { class: 'small muted' }, `${l.items.length} items`));
    const templates = lists.filter((l) => l.is_template);
    const active = lists.filter((l) => !l.is_template);
    mount(box,
      h('form', { class: 'card row', onsubmit: create }, h('div', { class: 'grow' }, name), h('button', { class: 'btn primary', type: 'submit' }, icon('plus', 16), 'Checklist'), h('button', { class: 'btn', type: 'button', onclick: (e) => create(e, true) }, 'Template')),
      templates.length ? h('div', { style: { marginTop: '18px' } }, h('h3', { style: { marginBottom: '10px' } }, 'Templates'), templates.map((l) => card(l, true))) : null,
      h('div', { style: { marginTop: '18px' } }, h('h3', { style: { marginBottom: '10px' } }, 'Checklists'), active.length ? active.map((l) => card(l, false)) : h('p', { class: 'muted' }, 'No checklists yet. Create one above, or start from a template.')));
  }

  function paintDetail(l) {
    if (!l) { openId = null; return paintList(); }
    const p = prog(l);
    const add = h('input', { type: 'text', placeholder: 'Add an item and press Enter', maxlength: 300 });
    const addItem = async (e) => {
      e.preventDefault();
      if (!add.value.trim()) return;
      const it = await api(`/checklists/${l.id}/items`, { method: 'POST', body: { text: add.value } });
      l.items.push(it); paintDetail(l); document.querySelector('.card input[type=text]')?.focus();
    };
    mount(box,
      h('div', { class: 'row', style: { marginBottom: '12px' } },
        h('button', { class: 'icon-btn', 'aria-label': 'Back to checklists', onclick: () => { openId = null; reload(); } }, icon('back')),
        h('h2', { class: 'grow' }, l.title, l.is_template ? h('span', { class: 'chip static', style: { marginLeft: '8px' } }, 'Template') : null)),
      h('div', { class: 'card' },
        !l.is_template ? h('div', { style: { marginBottom: '10px' } }, h('div', { class: 'small muted' }, `${p.done} of ${p.total} complete`), h('div', { class: 'progress' }, h('i', { style: { width: `${p.pct}%` } }))) : null,
        l.items.map((it) => h('label', { class: `check-item${it.done ? ' done' : ''}` },
          h('input', { type: 'checkbox', checked: it.done, 'aria-label': it.text, onchange: async (e) => {
            it.done = e.target.checked;
            try { await api(`/checklist-items/${it.id}`, { method: 'PUT', body: it }); paintDetail(l); } catch (err) { it.done = !it.done; toast(err.message, 'err'); paintDetail(l); }
          } }),
          h('span', { class: 'grow' }, it.text),
          h('button', { class: 'icon-btn', 'aria-label': `Remove ${it.text}`, onclick: async () => { await api(`/checklist-items/${it.id}`, { method: 'DELETE' }); l.items = l.items.filter((x) => x.id !== it.id); paintDetail(l); } }, icon('x', 16)))),
        h('form', { onsubmit: addItem, style: { marginTop: '12px' } }, add)),
      h('div', { class: 'row', style: { marginTop: '16px' } },
        !l.is_template ? h('button', { class: 'btn', onclick: async () => { await api(`/checklists/${l.id}/reset`, { method: 'POST', body: {} }); l.items.forEach((i) => { i.done = false; }); paintDetail(l); } }, 'Uncheck all') : null,
        h('button', { class: 'btn', onclick: async () => { await api(`/checklists/${l.id}`, { method: 'PUT', body: { ...l, is_template: !l.is_template } }); l.is_template = !l.is_template; toast(l.is_template ? 'Saved as a template.' : 'Converted to a regular checklist.'); paintDetail(l); } }, l.is_template ? 'Make regular checklist' : 'Save as template'),
        h('button', { class: 'btn danger right', onclick: async () => { if (!(await confirmBox(`Delete "${l.title}"?`))) return; await api(`/checklists/${l.id}`, { method: 'DELETE' }); openId = null; reload(); } }, icon('trash', 16), 'Delete')));
  }

  mount(root, h('div', { class: 'page-head' }, h('div', null, h('h1', null, 'Checklists'), h('div', { class: 'sub' }, 'Tick items off on site. Save a list as a template to reuse it.'))), box);
  paint();
}
