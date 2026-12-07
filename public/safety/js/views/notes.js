// Notes, in the spirit of the iPhone Notes app: the first line is the title, everything autosaves.
import { h, mount, icon, toast, confirmBox, debounce } from '../ui.js';
import { api } from '../api.js';
import { state, projectLabel } from '../state.js';

const titleOf = (body) => (body.split('\n').find((l) => l.trim()) || '').trim().slice(0, 80);
const when = (iso) => {
  const d = new Date(iso);
  const same = d.toDateString() === new Date().toDateString();
  return same ? d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }) : d.toLocaleDateString([], { month: 'short', day: 'numeric' });
};

export default async function render(root) {
  let { notes } = await api('/notes');
  let current = null;
  let filter = '';
  const listBox = h('div');
  const editBox = h('div', { class: 'note-edit' });
  const wrap = h('div', { class: 'notes' });
  const status = h('span', { class: 'small muted' });

  const save = debounce(async (n) => {
    status.textContent = 'Saving...';
    try {
      const saved = await api(`/notes/${n.id}`, { method: 'PUT', body: n });
      n.updated_at = saved.updated_at;
      status.textContent = 'Saved';
    } catch (err) { status.textContent = 'Not saved'; toast(err.message, 'err'); }
  }, 700);

  function paintList() {
    const q = filter.toLowerCase();
    const shown = notes.filter((n) => !q || `${n.title} ${n.body}`.toLowerCase().includes(q))
      .sort((a, b) => (b.pinned - a.pinned) || (new Date(b.updated_at) - new Date(a.updated_at)));
    const search = h('div', { class: 'search' }, h('input', { type: 'search', placeholder: 'Search notes', value: filter, oninput: (e) => { filter = e.target.value; paintList(); document.querySelector('.notes-list input')?.focus(); } }));
    mount(listBox, h('div', { class: 'notes-list' }, search,
      shown.length ? shown.map((n) => h('div', { class: `note-item${current?.id === n.id ? ' active' : ''}`, onclick: () => open(n) },
        h('b', null, n.pinned ? '\u{1F4CC} ' : '', n.title || 'New note'),
        h('span', null, `${when(n.updated_at)}  ${(n.body.split('\n').slice(1).find((l) => l.trim()) || 'No additional text')}`))) : h('div', { class: 'empty' }, 'No notes yet.')));
  }

  function open(n) {
    current = n;
    wrap.classList.add('editing');
    const ta = h('textarea', { placeholder: 'Start typing. The first line becomes the title.', value: n.body });
    ta.addEventListener('input', () => { n.body = ta.value; n.title = titleOf(ta.value); n.updated_at = new Date().toISOString(); status.textContent = 'Editing...'; save(n); });
    ta.addEventListener('blur', () => paintList());
    const proj = h('select', { style: { width: 'auto', minHeight: '34px' } }, h('option', { value: '' }, 'No project'),
      state.projects.filter((p) => p.active || p.id === n.project_id).map((p) => h('option', { value: p.id, selected: p.id === n.project_id }, projectLabel(p))));
    proj.addEventListener('change', () => { n.project_id = proj.value ? Number(proj.value) : null; save(n); });
    mount(editBox,
      h('div', { class: 'bar' },
        h('button', { class: 'icon-btn mobile-only', 'aria-label': 'Back to notes', onclick: () => { wrap.classList.remove('editing'); paintList(); } }, icon('back')),
        h('button', { class: 'btn sm', onclick: () => { n.pinned = !n.pinned; save(n); open(n); paintList(); } }, icon('pin', 15), n.pinned ? 'Unpin' : 'Pin'),
        proj, status,
        h('button', { class: 'btn sm danger right', onclick: async () => {
          if (!(await confirmBox('Delete this note?'))) return;
          save.cancel();
          await api(`/notes/${n.id}`, { method: 'DELETE' });
          notes = notes.filter((x) => x.id !== n.id); current = null; wrap.classList.remove('editing'); paintList(); showEmpty();
        } }, icon('trash', 15), 'Delete')),
      ta);
    paintList();
  }

  const showEmpty = () => mount(editBox, h('div', { class: 'empty' }, 'Select a note, or start a new one.'));

  async function create() {
    const n = await api('/notes', { method: 'POST', body: { title: '', body: '' } });
    notes.unshift(n);
    open(n);
    editBox.querySelector('textarea')?.focus();
  }

  mount(wrap, listBox, editBox);
  mount(root,
    h('div', { class: 'page-head' }, h('div', null, h('h1', null, 'Notes')), h('button', { class: 'btn primary right', onclick: create }, icon('plus', 18), 'New note')),
    wrap);
  paintList();
  showEmpty();
  return () => save.flush(current).catch(() => {});
}
