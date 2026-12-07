import { h, mount, icon, download, debounce, toast } from '../ui.js';
import { api, qs, EXPORT_BASE } from '../api.js';
import { state, activeNames, projectLabel } from '../state.js';
import { KINDS, KIND_ORDER, STATUSES, GROUP_LABELS, kindLabel, statusShort, fmtDate } from '../schema.js';

export default async function render(root, { query }) {
  const f = {
    q: query.q || '', project: query.project || (state.scopeProject ? String(state.scopeProject) : ''), kind: query.kind || '', group: query.group || '',
    status: query.status || '', tag: query.tag || '', from: query.from || '', to: query.to || '',
  };
  const body = h('div');
  const count = h('span', { class: 'sub' });
  const sync = () => history.replaceState(null, '', `#/records${qs(f)}`);

  const sel = (key, options, placeholder) => {
    const s = h('select', null, h('option', { value: '' }, placeholder), options.map(([v, l]) => h('option', { value: v, selected: String(f[key]) === String(v) }, l)));
    s.addEventListener('change', () => { f[key] = s.value; if (key === 'group') { f.kind = ''; kindSel.replaceWith(kindSel = makeKind()); } load(); });
    return s;
  };
  const makeKind = () => sel('kind', KIND_ORDER.filter((k) => !f.group || KINDS[k].group === f.group).map((k) => [k, kindLabel(k)]), 'All types');
  let kindSel = makeKind();

  const search = h('input', { type: 'search', placeholder: 'Search description, location, case #...', value: f.q });
  search.addEventListener('input', debounce(() => { f.q = search.value.trim(); load(); }, 300));
  const date = (key) => { const i = h('input', { type: 'date', value: f[key] }); i.addEventListener('change', () => { f[key] = i.value; load(); }); return i; };
  const lbl = (t, c) => h('div', null, h('label', { class: 'lbl' }, t), c);

  const projectSel = sel('project', state.projects.map((p) => [p.id, projectLabel(p)]), 'All projects');
  const statusSel = sel('status', [['active', 'Not closed'], ...STATUSES.map((s) => [s.key, s.label])], 'Any status');
  const tagSel = sel('tag', activeNames('violation_category').map((n) => [n, n]), 'Any category');
  const groupSel = sel('group', Object.entries(GROUP_LABELS), 'Safety + other');

  async function load() {
    sync();
    try {
      const { records } = await api(`/records${qs({ ...f, limit: 500 })}`);
      count.textContent = `${records.length}${records.length >= 500 ? '+' : ''} record${records.length === 1 ? '' : 's'}`;
      if (!records.length) { mount(body, h('div', { class: 'table-wrap' }, h('div', { class: 'empty' }, 'No records match. ', h('a', { href: '#/records/new' }, 'Create one')))); return; }
      mount(body, h('div', { class: 'table-wrap' }, h('table', null,
        h('thead', null, h('tr', null, ['Case #', 'Date', 'Project', 'Type', 'Summary', 'Violation categories', 'Status', ''].map((t) => h('th', null, t)))),
        h('tbody', null, records.map((r) => h('tr', { class: 'link', onclick: () => { location.hash = `#/records/${r.id}`; } },
          h('td', { 'data-label': 'Case' }, h('b', null, r.case_no)),
          h('td', { 'data-label': 'Date' }, fmtDate(r.occurred_on)),
          h('td', { 'data-label': 'Project' }, r.project_name || '-'),
          h('td', { 'data-label': 'Type' }, kindLabel(r.kind)),
          h('td', null, h('div', null, r.title || (r.description || '').slice(0, 90)), r.severity ? h('span', { class: `sev ${r.severity}` }, `${r.severity} severity`) : null),
          h('td', null, h('div', { class: 'chips' }, (r.tags || []).map((t) => h('span', { class: 'chip static' }, t)))),
          h('td', null, h('span', { class: `badge ${r.status}` }, statusShort(r.status))),
          h('td', { class: 'muted small' }, r.file_count ? h('span', { class: 'row', style: { gap: '4px' } }, icon('image', 15), r.file_count) : '')))))));
    } catch (err) { mount(body, h('div', { class: 'notice err' }, err.message)); }
  }

  mount(root,
    h('div', { class: 'page-head' },
      h('div', null, h('h1', null, 'Records'), count),
      h('span', { class: 'right row' },
        h('button', { class: 'btn', onclick: () => { download(`${EXPORT_BASE}/records.xlsx${qs(f)}`); toast('Preparing spreadsheet...'); } }, icon('download', 18), 'Export to Excel'),
        h('a', { class: 'btn primary', href: '#/records/new' }, icon('plus', 18), 'New record'))),
    h('div', { class: 'filters' },
      lbl('Search', search), lbl('Project', projectSel), lbl('Group', groupSel),
      h('div', { id: 'kindwrap' }, h('label', { class: 'lbl' }, 'Type'), kindSel),
      lbl('Violation category', tagSel), lbl('Status', statusSel), lbl('From', date('from')), lbl('To', date('to'))),
    body);
  load();
}
