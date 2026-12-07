// Builds one neutral "report model" for a record. The Word and PDF renderers both draw from it,
// so the two documents always say the same thing.
import {
  COMPANY, KINDS, CORE_LABELS, EMPLOYEE_FIELDS, kindLabel, statusLabel,
  fmtDate, fmtTime, fmtValue, employeeName,
} from '../../../../public/safety/js/schema.js';
import { q } from './db.js';
import { getRecord, getEmployee } from './records.js';

export const MAX_PHOTOS = 60;

// Read the pixel size of a JPEG or PNG so photos can be placed at the right proportions.
export function imageSize(buf) {
  try {
    if (buf[0] === 0x89 && buf[1] === 0x50) return { type: 'png', width: buf.readUInt32BE(16), height: buf.readUInt32BE(20) };
    if (buf[0] === 0xff && buf[1] === 0xd8) {
      let i = 2;
      while (i < buf.length) {
        if (buf[i] !== 0xff) { i += 1; continue; }
        const marker = buf[i + 1];
        if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) {
          return { type: 'jpg', height: buf.readUInt16BE(i + 5), width: buf.readUInt16BE(i + 7) };
        }
        i += 2 + buf.readUInt16BE(i + 2);
      }
    }
  } catch { /* fall through */ }
  return null;
}

export async function loadRecordBundle(recordId) {
  const record = await getRecord(recordId);
  if (!record) return null;
  const employee = await getEmployee(record.employee_id);
  const rows = await q(
    `SELECT id, name, mime, caption, sort, size, thumb, CASE WHEN thumb IS NULL AND size < 1500000 THEN data END AS data
       FROM safety_files WHERE record_id = $1 ORDER BY sort, created_at`,
    [recordId],
  );
  const photos = [];
  const attachments = [];
  let skipped = 0;
  for (const f of rows) {
    const bytes = f.thumb || f.data;
    if (f.mime.startsWith('image/') && bytes && ['image/jpeg', 'image/png'].includes(f.thumb ? 'image/jpeg' : f.mime)) {
      if (photos.length >= MAX_PHOTOS) { skipped += 1; continue; }
      const size = imageSize(bytes);
      if (size) photos.push({ name: f.name, caption: f.caption, data: bytes, ...size });
      else skipped += 1;
    } else {
      attachments.push(f.name);
    }
  }
  return { record, employee, photos, attachments, skippedPhotos: skipped };
}

const PERSONAL = new Set(['Birth date', 'Gender', 'Address']);

export function buildReportModel({ record, employee, photos, attachments, skippedPhotos }, { includePersonal = true } = {}) {
  const def = KINDS[record.kind];
  const model = {
    company: COMPANY,
    title: kindLabel(record.kind),
    caseNo: record.case_no,
    status: statusLabel(record.status),
    sections: [],
    photos,
    attachments,
    skippedPhotos,
    preparedBy: record.created_by,
    generated: new Date(),
  };

  const rows = (list) => list.filter(([, v]) => v !== '' && v !== undefined && v !== null);

  model.sections.push({
    title: 'Incident information',
    rows: rows([
      ['Case number', record.case_no],
      ['Type', kindLabel(record.kind)],
      ['Status', statusLabel(record.status)],
      [CORE_LABELS.project, [record.project_number, record.project_name].filter(Boolean).join(' - ')],
      [CORE_LABELS.occurred_on, fmtDate(record.occurred_on)],
      [CORE_LABELS.occurred_time, fmtTime(record.occurred_time)],
      [CORE_LABELS.location_text, record.location_text],
      [CORE_LABELS.severity, record.severity],
      [CORE_LABELS.reported_by, record.reported_by],
      [CORE_LABELS.reported_on, fmtDate(record.reported_on)],
    ]),
  });

  const what = [];
  if (record.title) what.push([CORE_LABELS.title, record.title]);
  if (record.description) what.push([CORE_LABELS.description, record.description, true]);
  if (record.tags?.length) what.push([CORE_LABELS.tags, record.tags.join(', ')]);
  if (what.length) model.sections.push({ title: 'What happened', rows: what });

  for (const section of def.sections) {
    const out = [];
    for (const f of section.fields) {
      if (f.type === 'employee') continue;
      const v = fmtValue(f, record.data?.[f.key]);
      if (v) out.push([f.label, v, f.type === 'textarea']);
    }
    if (section.fields.some((f) => f.type === 'employee')) {
      const empRows = [];
      if (employee) {
        for (const [label, get] of EMPLOYEE_FIELDS) {
          if (!includePersonal && PERSONAL.has(label)) continue;
          const v = get(employee);
          if (v) empRows.push([label, v]);
        }
      } else if (section.fields.some((f) => f.required)) {
        empRows.push(['Employee', 'Not selected']);
      }
      out.unshift(...empRows);
    }
    if (out.length) model.sections.push({ title: section.title, rows: out });
  }

  const fix = rows([
    [CORE_LABELS.corrective_action, record.corrective_action, true],
    [CORE_LABELS.corrective_due, fmtDate(record.corrective_due)],
    [CORE_LABELS.corrective_done, fmtDate(record.corrective_done)],
  ]);
  if (fix.length) model.sections.push({ title: 'Corrective action', rows: fix });

  const extra = rows([
    [CORE_LABELS.total_cost, record.total_cost != null ? `$${Number(record.total_cost).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}` : ''],
    [CORE_LABELS.notes, record.notes, true],
  ]);
  if (extra.length) model.sections.push({ title: 'Cost and notes', rows: extra });

  return model;
}

export const reportFileName = (record, ext) => {
  const base = [record.case_no, record.project_name, kindLabel(record.kind)].filter(Boolean).join(' - ');
  return `${base.replace(/[^A-Za-z0-9 ._-]/g, '').replace(/\s+/g, ' ').trim() || 'Safety report'}.${ext}`;
};

export { employeeName };
