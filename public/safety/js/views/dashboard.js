import { h, mount, icon, download, canCapture } from '../ui.js';
import { api, EXPORT_BASE } from '../api.js';
import { state } from '../state.js';
import { kindLabel, statusShort, fmtDate, KINDS } from '../schema.js';

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

export default async function render(root) {
  const d = await api('/dashboard');
  const t = d.totals;

  // last six months, including months with nothing
  const counts = new Map(d.byMonth.map((m) => [m.month, m.n]));
  const months = [];
  const now = new Date();
  for (let i = 5; i >= 0; i--) {
    const dt = new Date(now.getFullYear(), now.getMonth() - i, 1);
    const key = `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}`;
    months.push({ key, label: MONTHS[dt.getMonth()], n: counts.get(key) || 0 });
  }
  const maxM = Math.max(1, ...months.map((m) => m.n));
  const maxT = Math.max(1, ...d.byTag.map((x) => x.n));

  const tile = (num, label, href, alert) => h('a', { class: `tile${alert ? ' alert' : ''}`, href }, h('div', { class: 'num' }, num), h('div', { class: 'lab' }, label));
  const item = (r, extra) => h('li', null, h('a', { href: `#/records/${r.id}` }, h('b', null, r.case_no), '  ', r.title || kindLabel(r.kind), h('div', { class: 'small muted' }, [r.project_name, extra].filter(Boolean).join('  |  '))));

  mount(root,
    h('div', { class: 'page-head' },
      h('div', null, h('h1', null, 'Dashboard'), h('div', { class: 'sub' }, `Welcome, ${state.me.name || state.me.username}`)),
      h('span', { class: 'right row' },
        canCapture() ? h('a', { class: 'btn', href: '#/field/capture' }, icon('camera', 18), 'Quick capture') : null,
        h('button', { class: 'btn', onclick: () => download(`${EXPORT_BASE}/records.xlsx`) }, icon('download', 18), 'Export all (Excel)'),
        h('a', { class: 'btn primary', href: '#/records/new' }, icon('plus', 18), 'New record'))),
    h('div', { class: 'grid cols-4' },
      tile(t.open, 'Open items', '#/records?status=active'),
      tile(t.drafts, 'Drafts to finalize', '#/records?status=draft', t.drafts > 0),
      tile(t.serious_ytd, 'Serious injuries this year', '#/records?kind=serious_injury'),
      tile(t.this_year, 'Records this year', '#/records')),
    h('div', { class: 'grid cols-2', style: { marginTop: '16px' } },
      h('div', { class: 'card' }, h('div', { class: 'card-head' }, h('h2', null, 'Last 6 months')),
        h('div', { class: 'bars' }, months.map((m) => h('div', { class: 'bar' }, h('b', null, m.n || ''), h('i', { style: { height: `${(m.n / maxM) * 100}%` } }), m.label)))),
      h('div', { class: 'card' }, h('div', { class: 'card-head' }, h('h2', null, 'Top violation categories (12 months)')),
        d.byTag.length ? d.byTag.map((x) => h('div', { class: 'hbar' }, h('div', { class: 'row' }, h('span', { class: 'grow' }, x.tag), h('b', null, x.n)),
          h('div', { class: 'track' }, h('div', { class: 'fill', style: { width: `${(x.n / maxT) * 100}%` } })))) : h('p', { class: 'muted' }, 'No categorized records yet.'))),
    h('div', { class: 'grid cols-2', style: { marginTop: '16px' } },
      h('div', { class: 'card' }, h('div', { class: 'card-head' }, h('h2', null, 'Needs attention')),
        d.overdue.length || d.drafts.length ? h('ul', { class: 'list-plain' },
          d.overdue.map((r) => item(r, `Corrective action overdue since ${fmtDate(r.corrective_due)}`)),
          d.drafts.map((r) => item(r, `Draft with ${r.file_count} photo${r.file_count === 1 ? '' : 's'}`))) : h('p', { class: 'muted' }, 'Nothing overdue. No drafts waiting.')),
      h('div', { class: 'card' }, h('div', { class: 'card-head' }, h('h2', null, 'Recently added')),
        d.recent.length ? h('ul', { class: 'list-plain' }, d.recent.map((r) => item(r, `${statusShort(r.status)}  |  ${fmtDate(r.occurred_on)}`))) : h('p', { class: 'muted' }, 'No records yet. Start with New record.'))),
    d.tasksDue.length ? h('div', { class: 'card', style: { marginTop: '16px' } }, h('div', { class: 'card-head' }, h('h2', null, 'Upcoming tasks'), h('a', { class: 'right small', href: '#/tasks' }, 'Open calendar')),
      h('ul', { class: 'list-plain' }, d.tasksDue.map((x) => h('li', null, h('span', { class: 'grow' }, x.title), h('span', { class: 'small muted' }, x.due_date ? fmtDate(x.due_date) : 'No date'))))) : null);
}
