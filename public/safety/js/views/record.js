// Create / view / edit a record. One screen for all ten record types.
import { h, mount, icon, toast, confirmBox, download, today } from '../ui.js';
import { api, API_BASE, EXPORT_BASE } from '../api.js';
import { state, activeNames, projectLabel, employeeById } from '../state.js';
import { makeField } from '../form.js';
import { processFile, uploadFile } from '../photos.js';
import {
  KINDS, KIND_ORDER, GROUP_LABELS, STATUSES, SEVERITIES, kindLabel, statusShort, fmtDate,
} from '../schema.js';

export default async function render(root, { params }) {
  if (params.mode === 'pick') return renderPicker(root);
  if (params.mode === 'new') {
    if (!KINDS[params.kind]) { location.hash = '#/records/new'; return; }
    return renderForm(root, blankRecord(params.kind));
  }
  const rec = await api(`/records/${params.id}`);
  return renderForm(root, rec);
}

// ---------- type picker ----------
function renderPicker(root) {
  const card = (k) => {
    const def = KINDS[k];
    return h('button', { class: 'type-card', onclick: () => { location.hash = `#/records/new/${k}`; } },
      h('div', { class: 'ic' }, icon(def.icon, 24)), h('div', null, h('b', null, def.label), h('span', null, def.blurb)));
  };
  mount(root,
    h('div', { class: 'page-head' }, h('div', null, h('h1', null, 'New record'), h('div', { class: 'sub' }, 'What kind of incident or observation is this?'))),
    ...['safety', 'other'].map((g) => h('section', { style: { marginBottom: '26px' } },
      h('h3', { style: { marginBottom: '12px' } }, GROUP_LABELS[g]),
      h('div', { class: 'type-grid' }, KIND_ORDER.filter((k) => KINDS[k].group === g).map(card)))));
}

function blankRecord(kind) {
  let last = '';
  try { last = localStorage.getItem('lastProject') || ''; } catch { /* private mode */ }
  return {
    kind, status: 'open', project_id: state.scopeProject || (last ? Number(last) : null), occurred_on: today(), occurred_time: '', location_text: '',
    title: '', description: '', severity: '', tags: [], corrective_action: '', corrective_due: '', corrective_done: '',
    reported_by: '', reported_on: today(), employee_id: null, total_cost: '', notes: '', data: {}, files: [],
  };
}

// ---------- form ----------
function renderForm(root, rec) {
  const pending = []; // photos chosen before the record exists
  const isNew = !rec.id;
  const dirty = () => { state.dirty = true; };
  const coreStore = { get: (k) => rec[k], set: (k, v) => { rec[k] = v ?? ''; } };
  const dataStore = {
    get: (k) => (k === 'employee_id' ? rec.employee_id : rec.data?.[k]),
    set: (k, v) => {
      if (k === 'employee_id') { rec.employee_id = v ?? null; refreshExport(); return; }
      if (v === undefined || v === '' || (Array.isArray(v) && !v.length)) delete rec.data[k]; else rec.data[k] = v;
    },
  };
  const core = (def) => makeField(def, coreStore, { onChange: dirty });

  const kindBox = h('div');
  const photoBox = h('div');
  const exportBox = h('span', { class: 'row' });
  const piiBox = h('label', { class: 'row small', style: { gap: '6px', cursor: 'pointer' } });
  const pii = h('input', { type: 'checkbox', checked: true });
  piiBox.append(pii, 'Include employee birth date, address, gender');

  function refreshExport() {
    piiBox.classList.toggle('hidden', !(rec.employee_id && employeeById(rec.employee_id)));
  }

  function drawKind() {
    const def = KINDS[rec.kind];
    mount(kindBox, def.sections.map((s) => h('section', { class: 'fieldset' }, h('h3', null, s.title),
      h('div', { class: 'fgrid' }, s.fields.map((f) => makeField(f, dataStore, { onChange: dirty }))))));
    refreshExport();
  }

  const projects = state.projects.filter((p) => p.active || p.id === rec.project_id);
  const projectSel = h('select', null, h('option', { value: '' }, 'Select project...'),
    projects.map((p) => h('option', { value: p.id, selected: p.id === rec.project_id }, projectLabel(p))));
  projectSel.addEventListener('change', () => {
    rec.project_id = projectSel.value ? Number(projectSel.value) : null;
    try { if (rec.project_id) localStorage.setItem('lastProject', String(rec.project_id)); } catch { /* ignore */ }
    dirty();
  });

  const kindSel = h('select', null, KIND_ORDER.map((k) => h('option', { value: k, selected: k === rec.kind }, kindLabel(k))));
  kindSel.addEventListener('change', () => {
    rec.kind = kindSel.value;
    rec.location_text = rec.location_text.slice(0, KINDS[rec.kind].locationMax || 120);
    drawKind();
    title.textContent = kindLabel(rec.kind);
    dirty();
  });

  const statusSel = h('select', null, STATUSES.map((s) => h('option', { value: s.key, selected: s.key === rec.status }, s.label)));
  statusSel.addEventListener('change', () => { rec.status = statusSel.value; dirty(); });
  const sevSel = h('select', null, h('option', { value: '' }, 'Not rated'), SEVERITIES.map((s) => h('option', { value: s, selected: s === rec.severity }, s)));
  sevSel.addEventListener('change', () => { rec.severity = sevSel.value; dirty(); });

  const labelled = (text, control, cls = '', req = false) =>
    h('div', { class: cls }, h('label', { class: 'lbl' }, text, req ? h('span', { class: 'req' }, ' *') : null), control);

  const locMax = () => KINDS[rec.kind].locationMax || 120;
  const locInput = h('input', { type: 'text', value: rec.location_text, maxlength: locMax() });
  locInput.addEventListener('input', () => { rec.location_text = locInput.value; dirty(); });
  const locHelp = h('div', { class: 'help' });
  const locCounter = () => { locHelp.textContent = rec.kind === 'serious_injury' ? 'This appears on the 300 log (30 characters max).' : ''; locInput.maxLength = locMax(); };
  kindSel.addEventListener('change', () => { locInput.value = rec.location_text; locCounter(); });
  locCounter();

  const reportedBy = h('input', { type: 'text', value: rec.reported_by, list: 'people-names' });
  reportedBy.addEventListener('input', () => { rec.reported_by = reportedBy.value; dirty(); });

  const cost = h('input', { type: 'number', min: 0, step: '0.01', inputmode: 'decimal', value: rec.total_cost ?? '' });
  cost.addEventListener('input', () => { rec.total_cost = cost.value; dirty(); });

  const title = h('span', null, kindLabel(rec.kind));
  const badge = h('span', { class: `badge ${rec.status}` }, statusShort(rec.status));
  const saveBtn = h('button', { class: 'btn primary', onclick: () => save() }, 'Save');
  const finalizeBtn = h('button', { class: 'btn maroon', onclick: () => save({ finalize: true }) }, 'Finalize (mark Open)');

  async function uploadPending(id) {
    for (const p of pending.splice(0)) await uploadFile(id, p);
  }

  async function save({ finalize = false, quiet = false } = {}) {
    const body = { ...rec };
    if (finalize && rec.status === 'draft') body.status = 'open';
    saveBtn.disabled = true;
    try {
      const saved = rec.id
        ? await api(`/records/${rec.id}`, { method: 'PUT', body })
        : await api('/records', { method: 'POST', body });
      if (pending.length) await uploadPending(saved.id);
      state.dirty = false;
      if (!quiet) toast(finalize ? 'Finalized.' : 'Saved.');
      if (isNew) { location.replace(`#/records/${saved.id}`); return saved; }
      const fresh = await api(`/records/${saved.id}`);
      Object.assign(rec, fresh);
      statusSel.value = rec.status;
      badge.className = `badge ${rec.status}`;
      badge.textContent = statusShort(rec.status);
      draftNotice.classList.toggle('hidden', rec.status !== 'draft');
      finalizeBtn.classList.toggle('hidden', rec.status !== 'draft');
      drawPhotos();
      return saved;
    } catch (err) {
      toast(err.message, 'err', 6000);
      return null;
    } finally { saveBtn.disabled = false; }
  }

  async function exportAs(ext) {
    if (!rec.id) { toast('Save the record first.', 'err'); return; }
    if (state.dirty) { const ok = await save({ quiet: true }); if (!ok) return; }
    const personal = piiBox.classList.contains('hidden') || pii.checked ? '1' : '0';
    download(`${EXPORT_BASE}/record/${rec.id}.${ext}?pii=${personal}`);
  }

  // ----- photos -----
  const lightbox = (src) => {
    const box = h('div', { class: 'lightbox', onclick: () => box.remove() }, h('img', { src, alt: '' }),
      h('button', { 'aria-label': 'Close' }, icon('x', 22)));
    document.body.appendChild(box);
  };

  async function addFiles(fileList) {
    const files = [...fileList];
    if (!files.length) return;
    const t = toast(`Preparing ${files.length} file${files.length === 1 ? '' : 's'}...`, 'ok', 1500);
    for (const f of files) {
      try {
        const item = await processFile(f);
        if (rec.id) {
          await uploadFile(rec.id, item);
        } else {
          item.preview = item.thumb ? URL.createObjectURL(item.thumb) : '';
          pending.push(item);
          dirty();
        }
      } catch (err) { toast(`${f.name}: ${err.message || 'could not be added'}`, 'err', 6000); }
    }
    if (rec.id) { rec.files = (await api(`/records/${rec.id}/files`)).files; toast('Added.'); }
    drawPhotos();
    return t;
  }

  function drawPhotos() {
    const cam = h('input', { type: 'file', accept: 'image/*', capture: 'environment', class: 'hidden', onchange: (e) => { addFiles(e.target.files); e.target.value = ''; } });
    const pick = h('input', { type: 'file', accept: 'image/*,application/pdf,.docx,.xlsx,.txt', multiple: true, class: 'hidden', onchange: (e) => { addFiles(e.target.files); e.target.value = ''; } });
    const tiles = [];
    for (const f of rec.files || []) {
      if (f.mime.startsWith('image/')) {
        const url = `${API_BASE}/files/${f.id}`;
        const cap = h('input', { type: 'text', value: f.caption || '', placeholder: 'Add caption', maxlength: 300 });
        cap.addEventListener('change', () => api(`/files/${f.id}`, { method: 'PUT', body: { caption: cap.value } }).catch((e) => toast(e.message, 'err')));
        tiles.push(h('div', { class: 'photo' },
          h('div', { class: 'img', style: { backgroundImage: `url(${url}?size=thumb)` }, onclick: () => lightbox(url), role: 'button', 'aria-label': 'View photo' }),
          h('div', { class: 'row', style: { gap: 0 } }, h('div', { class: 'grow' }, cap),
            h('button', { class: 'icon-btn', title: 'Remove', 'aria-label': 'Remove photo', onclick: async () => {
              if (!(await confirmBox('Remove this photo from the record?', 'Remove'))) return;
              await api(`/files/${f.id}`, { method: 'DELETE' });
              rec.files = rec.files.filter((x) => x.id !== f.id);
              drawPhotos();
            } }, icon('trash', 16)))));
      } else {
        tiles.push(h('div', { class: 'photo' }, h('div', { class: 'img' }, icon('file', 30)),
          h('div', { class: 'row', style: { padding: '6px 8px' } }, h('a', { href: `${API_BASE}/files/${f.id}`, class: 'grow small' }, f.name),
            h('button', { class: 'icon-btn', 'aria-label': 'Remove file', onclick: async () => {
              if (!(await confirmBox('Remove this file from the record?', 'Remove'))) return;
              await api(`/files/${f.id}`, { method: 'DELETE' });
              rec.files = rec.files.filter((x) => x.id !== f.id);
              drawPhotos();
            } }, icon('trash', 16)))));
      }
    }
    pending.forEach((p, i) => tiles.push(h('div', { class: 'photo' },
      h('div', { class: 'img', style: p.preview ? { backgroundImage: `url(${p.preview})` } : null }, p.preview ? null : icon('file', 30)),
      h('div', { class: 'row', style: { padding: '6px 8px' } }, h('span', { class: 'grow small muted' }, 'Uploads when saved'),
        h('button', { class: 'icon-btn', 'aria-label': 'Remove', onclick: () => { pending.splice(i, 1); drawPhotos(); } }, icon('x', 16))))));
    mount(photoBox, h('div', { class: 'row', style: { marginBottom: '12px' } },
      h('button', { type: 'button', class: 'btn', onclick: () => cam.click() }, icon('camera', 18), 'Take photo'),
      h('button', { type: 'button', class: 'btn', onclick: () => pick.click() }, icon('image', 18), 'Add photos / files'),
      h('span', { class: 'small muted' }, 'Do not attach employee medical information.')),
    tiles.length ? h('div', { class: 'photos' }, tiles) : h('p', { class: 'muted small' }, 'No photos yet.'), cam, pick);
  }

  // ----- history -----
  const historyBody = h('div', { class: 'history' }, 'Loading...');
  const history = !isNew ? h('details', { style: { marginTop: '26px' }, ontoggle: async (e) => {
    if (!e.target.open) return;
    try {
      const { history: rows } = await api(`/records/${rec.id}/history`);
      mount(historyBody, h('ul', { class: 'list-plain' }, rows.map((r) => h('li', null,
        h('span', { class: 'small' }, `${new Date(r.at).toLocaleString()}  -  ${r.username}  -  `, h('b', null, r.action), r.summary ? `  ${r.summary}` : '')))));
    } catch (err) { mount(historyBody, err.message); }
  } }, h('summary', { style: { cursor: 'pointer', fontWeight: 700, color: 'var(--maroon)' } }, 'Change history'), historyBody) : null;

  // ----- assemble -----
  const draftNotice = h('div', { class: `notice ${rec.status === 'draft' ? '' : 'hidden'}` }, icon('warn', 18),
    'This is a draft, usually captured in the field. Fill in the details, then press Finalize.');

  mount(root,
    h('div', { class: 'page-head' },
      h('a', { href: '#/records', class: 'icon-btn', 'aria-label': 'Back to records' }, icon('back')),
      h('div', null, h('h1', null, title), h('div', { class: 'sub' }, rec.case_no ? `${rec.case_no}  |  logged ${fmtDate((rec.created_at || '').slice(0, 10))} by ${rec.created_by}` : 'New record')),
      badge),
    draftNotice,
    h('div', { class: 'card' },
      h('div', { class: 'fgrid' },
        labelled('Project', projectSel, '', true),
        labelled('Record type', kindSel),
        core({ key: 'occurred_on', label: 'Date occurred', type: 'date' }),
        core({ key: 'occurred_time', label: 'Time occurred', type: 'time' }),
        h('div', null, h('label', { class: 'lbl' }, 'Where event occurred'), locHelp, locInput),
        labelled('Reported by', reportedBy),
        core({ key: 'reported_on', label: 'Reported on', type: 'date' }),
        labelled('Status', statusSel),
        labelled('Severity', sevSel)),
      h('section', { class: 'fieldset' }, h('h3', null, 'What happened'),
        h('div', { class: 'fgrid' },
          core({ key: 'title', label: 'Short summary', type: 'text', max: 140, help: 'A few words that identify this record in lists.' }),
          h('div'),
          core({ key: 'description', label: 'Description *', type: 'textarea', max: 6000, rows: 5 }),
          core({ key: 'tags', label: 'Violation categories', type: 'multi', list: 'violation_category' }))),
      kindBox,
      h('section', { class: 'fieldset' }, h('h3', null, 'Photos and attachments'), photoBox),
      h('section', { class: 'fieldset' }, h('h3', null, 'Corrective action'),
        h('div', { class: 'fgrid' },
          core({ key: 'corrective_action', label: 'Corrective action taken or required', type: 'textarea', max: 3000 }),
          core({ key: 'corrective_due', label: 'Due date', type: 'date' }),
          core({ key: 'corrective_done', label: 'Completed on', type: 'date' }))),
      h('section', { class: 'fieldset' }, h('h3', null, 'Cost and notes'),
        h('div', { class: 'fgrid' },
          labelled('Total cost (USD)', cost),
          h('div'),
          core({ key: 'notes', label: 'Notes', type: 'textarea', max: 6000 })))),
    history,
    h('div', { class: 'actionbar' },
      saveBtn,
      rec.status === 'draft' ? finalizeBtn : null,
      !isNew ? h('span', { class: 'row' },
        h('button', { class: 'btn', onclick: () => exportAs('docx') }, icon('download', 16), 'Word (editable)'),
        h('button', { class: 'btn', onclick: () => exportAs('pdf') }, icon('download', 16), 'PDF (locked)'),
        piiBox) : h('span', { class: 'small muted' }, 'Save first to export a report.'),
      exportBox,
      h('span', { class: 'right row' },
        !isNew && state.me.isAdmin ? h('button', { class: 'btn danger', onclick: async () => {
          if (!(await confirmBox(`Delete ${rec.case_no}? This permanently removes the record and its photos.`))) return;
          try { await api(`/records/${rec.id}`, { method: 'DELETE' }); state.dirty = false; toast('Deleted.'); location.hash = '#/records'; } catch (e) { toast(e.message, 'err'); }
        } }, icon('trash', 16), 'Delete') : null,
        h('a', { class: 'btn', href: '#/records' }, 'Close'))));

  finalizeBtn.classList.toggle('hidden', rec.status !== 'draft');
  drawKind();
  drawPhotos();
}
