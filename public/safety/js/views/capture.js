// Quick capture: snap photos, add a short note, and save a draft observation to finalize later.
import { h, mount, icon, toast, today, nowTime } from '../ui.js';
import { state, activeNames, projectLabel } from '../state.js';
import { processFile, saveCapture } from '../photos.js';
import { KINDS, KIND_ORDER, kindLabel } from '../schema.js';

export default async function render(root) {
  let last = {};
  try { last = JSON.parse(localStorage.getItem('captureDefaults') || '{}'); } catch { /* ignore */ }
  const s = { project_id: last.project_id || '', kind: last.kind || 'observed_hazard', tags: [], note: '', location: '', photos: [] };

  const grid = h('div', { class: 'capture-photos' });
  const paint = () => {
    mount(grid, s.photos.map((p, i) => h('div', { class: 'cp', style: { backgroundImage: `url(${p.preview})` } },
      h('button', { 'aria-label': 'Remove photo', onclick: () => { URL.revokeObjectURL(p.preview); s.photos.splice(i, 1); paint(); } }, icon('x', 14)))));
  };

  const add = async (files) => {
    for (const f of [...files]) {
      try { const item = await processFile(f); item.preview = URL.createObjectURL(item.thumb || item.full); s.photos.push(item); paint(); }
      catch (err) { toast(`${f.name}: ${err.message || 'could not be read'}`, 'err'); }
    }
    state.dirty = s.photos.length > 0 || !!s.note;
  };
  const cam = h('input', { type: 'file', accept: 'image/*', capture: 'environment', class: 'hidden', onchange: (e) => { add(e.target.files); e.target.value = ''; } });
  const pick = h('input', { type: 'file', accept: 'image/*', multiple: true, class: 'hidden', onchange: (e) => { add(e.target.files); e.target.value = ''; } });

  const projectSel = h('select', null, h('option', { value: '' }, 'Select project...'),
    state.projects.filter((p) => p.active).map((p) => h('option', { value: p.id, selected: String(p.id) === String(s.project_id) }, projectLabel(p))));
  projectSel.addEventListener('change', () => { s.project_id = projectSel.value; });
  const kindSel = h('select', null, KIND_ORDER.map((k) => h('option', { value: k, selected: k === s.kind }, kindLabel(k))));
  kindSel.addEventListener('change', () => { s.kind = kindSel.value; });
  const note = h('textarea', { rows: 4, placeholder: 'What did you see? (You can use the microphone key on your keyboard to dictate.)' });
  note.addEventListener('input', () => { s.note = note.value; state.dirty = true; });
  const loc = h('input', { type: 'text', placeholder: 'Where? (e.g. Level 3 east corridor)', maxlength: 120 });
  loc.addEventListener('input', () => { s.location = loc.value; });

  const chips = h('div', { class: 'chips' }, activeNames('violation_category').map((n) => h('button', {
    type: 'button', class: 'chip', onclick: (e) => {
      s.tags = s.tags.includes(n) ? s.tags.filter((x) => x !== n) : [...s.tags, n];
      e.currentTarget.classList.toggle('on', s.tags.includes(n));
    },
  }, n)));

  const saveBtn = h('button', { class: 'btn primary big', style: { width: '100%' }, onclick: async () => {
    if (!s.photos.length && !s.note.trim()) { toast('Add a photo or a note first.', 'err'); return; }
    saveBtn.disabled = true;
    const record = {
      kind: s.kind, status: 'draft', project_id: s.project_id ? Number(s.project_id) : null, occurred_on: today(), occurred_time: nowTime(),
      location_text: s.location, description: s.note.trim(), tags: s.tags, reported_on: today(), data: {},
    };
    try {
      localStorage.setItem('captureDefaults', JSON.stringify({ project_id: s.project_id, kind: s.kind }));
    } catch { /* ignore */ }
    try {
      const res = await saveCapture(record, s.photos);
      s.photos.forEach((p) => URL.revokeObjectURL(p.preview));
      s.photos = []; s.tags = []; s.note = ''; s.location = '';
      note.value = ''; loc.value = '';
      chips.querySelectorAll('.chip').forEach((c) => c.classList.remove('on'));
      paint();
      state.dirty = false;
      toast(res.queued ? 'No signal: saved on this phone. It will upload when you are back online.' : 'Saved to drafts.', 'ok', 5000);
      document.dispatchEvent(new Event('outbox-check'));
    } catch (err) { toast(err.message, 'err', 6000); } finally { saveBtn.disabled = false; }
  } }, 'Save to drafts');

  mount(root,
    h('div', { class: 'page-head' }, h('a', { href: '#/field', class: 'icon-btn', 'aria-label': 'Back' }, icon('back')), h('div', null, h('h1', null, 'Quick capture'), h('div', { class: 'sub' }, 'Saved as a draft you can finalize on the desktop.'))),
    h('div', { class: 'card' },
      h('div', { class: 'row' },
        h('button', { class: 'btn primary big grow', onclick: () => cam.click() }, icon('camera', 22), 'Take photo'),
        h('button', { class: 'btn big', onclick: () => pick.click() }, icon('image', 22), 'Library')),
      grid, cam, pick,
      h('div', { style: { marginTop: '8px' } }, h('label', { class: 'lbl' }, 'Note'), note),
      h('div', { class: 'fgrid', style: { marginTop: '12px' } },
        h('div', null, h('label', { class: 'lbl' }, 'Project'), projectSel),
        h('div', null, h('label', { class: 'lbl' }, 'Type'), kindSel),
        h('div', { class: 'full' }, h('label', { class: 'lbl' }, 'Location'), loc),
        h('div', { class: 'full' }, h('label', { class: 'lbl' }, 'Violation categories'), chips)),
      h('div', { style: { marginTop: '18px' } }, saveBtn)));
}
