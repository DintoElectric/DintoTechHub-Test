// Validation and queries for records. Used by the API and by the export function.
import { KINDS, STATUSES, SEVERITIES, makeCaseNo } from '../../../../public/safety/js/schema.js';
import { HttpError, intOrNull } from './http.js';
import { q } from './db.js';

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d/;

const str = (v, max = 5000) => (v === undefined || v === null ? '' : String(v).trim().slice(0, max));
const date = (v) => (typeof v === 'string' && DATE_RE.test(v.trim()) ? v.trim() : null);
const time = (v) => (typeof v === 'string' && TIME_RE.test(v.trim()) ? v.trim().slice(0, 5) : null);
const strArray = (v, max = 60, each = 200) =>
  Array.isArray(v) ? v.map((x) => str(x, each)).filter(Boolean).slice(0, max) : [];

export function kindFields(kind) {
  const def = KINDS[kind];
  if (!def) throw new HttpError(400, 'Unknown record type');
  return def.sections.flatMap((s) => s.fields).filter((f) => f.key !== 'employee_id');
}

// Keep only fields that belong to this record type, coerced to the right shape.
export function cleanData(kind, input = {}) {
  const out = {};
  for (const f of kindFields(kind)) {
    const v = input?.[f.key];
    switch (f.type) {
      case 'text':
      case 'textarea':
      case 'select': { const s = str(v, f.max || 500); if (s) out[f.key] = s; break; }
      case 'number': { const n = v === '' || v === null || v === undefined ? null : Number(v); if (Number.isFinite(n)) out[f.key] = n; break; }
      case 'date': { const d = date(v); if (d) out[f.key] = d; break; }
      case 'time': { const t = time(v); if (t) out[f.key] = t; break; }
      case 'bool': if (v === true || v === false) out[f.key] = v; break;
      case 'check': if (v) out[f.key] = true; break;
      case 'multi':
      case 'people': { const a = strArray(v); if (a.length) out[f.key] = a; break; }
      default: break;
    }
  }
  return out;
}

export function cleanRecord(body, { partialDraft = false } = {}) {
  const kind = String(body.kind || '');
  const def = KINDS[kind];
  if (!def) throw new HttpError(400, 'Choose a record type.');
  const status = STATUSES.some((s) => s.key === body.status) ? body.status : 'open';
  const draft = status === 'draft' || partialDraft;
  const severity = SEVERITIES.includes(body.severity) ? body.severity : '';
  const cost = body.total_cost === '' || body.total_cost === null || body.total_cost === undefined ? null : Number(body.total_cost);

  const rec = {
    kind,
    grp: def.group,
    status,
    project_id: intOrNull(body.project_id),
    occurred_on: date(body.occurred_on),
    occurred_time: time(body.occurred_time),
    location_text: str(body.location_text, def.locationMax || 120),
    title: str(body.title, 140),
    description: str(body.description, 6000),
    severity,
    tags: strArray(body.tags, 40, 80),
    corrective_action: str(body.corrective_action, 3000),
    corrective_due: date(body.corrective_due),
    corrective_done: date(body.corrective_done),
    reported_by: str(body.reported_by, 120),
    reported_on: date(body.reported_on),
    employee_id: intOrNull(body.employee_id),
    total_cost: Number.isFinite(cost) ? cost : null,
    notes: str(body.notes, 6000),
    data: cleanData(kind, body.data),
  };

  if (!draft) {
    const missing = [];
    if (!rec.project_id) missing.push('project');
    if (!rec.occurred_on) missing.push('date');
    if (!rec.description) missing.push('description');
    if (kind === 'serious_injury' && !rec.employee_id) missing.push('injured employee');
    if (missing.length) throw new HttpError(400, `Please fill in: ${missing.join(', ')}.`);
  }
  return rec;
}

export const RECORD_COLUMNS = ['kind', 'grp', 'status', 'project_id', 'occurred_on', 'occurred_time', 'location_text', 'title', 'description', 'severity', 'tags', 'corrective_action', 'corrective_due', 'corrective_done', 'reported_by', 'reported_on', 'employee_id', 'total_cost', 'notes', 'data'];

const SELECT = `
  SELECT r.id, r.case_no, r.kind, r.grp, r.status, r.project_id,
         p.number AS project_number, p.name AS project_name,
         r.occurred_on::text AS occurred_on, to_char(r.occurred_time, 'HH24:MI') AS occurred_time,
         r.location_text, r.title, r.description, r.severity, r.tags,
         r.corrective_action, r.corrective_due::text AS corrective_due, r.corrective_done::text AS corrective_done,
         r.reported_by, r.reported_on::text AS reported_on, r.employee_id,
         r.total_cost::float8 AS total_cost, r.notes, r.data,
         r.created_by, r.created_at, r.updated_by, r.updated_at,
         (SELECT count(*)::int FROM safety_files f WHERE f.record_id = r.id) AS file_count
    FROM safety_records r LEFT JOIN safety_projects p ON p.id = r.project_id`;

// Filters shared by the list view and the spreadsheet export.
export function buildFilter(params) {
  const where = [];
  const vals = [];
  const add = (sql, v) => { vals.push(v); where.push(sql.replace('?', `$${vals.length}`)); };
  const get = (k) => (params.get ? params.get(k) : params[k]);
  const project = intOrNull(get('project'));
  if (project) add('r.project_id = ?', project);
  const kind = get('kind');
  if (kind && KINDS[kind]) add('r.kind = ?', kind);
  const grp = get('group');
  if (grp === 'safety' || grp === 'other') add('r.grp = ?', grp);
  const status = get('status');
  if (status === 'active') where.push("r.status <> 'closed'");
  else if (STATUSES.some((s) => s.key === status)) add('r.status = ?', status);
  const tag = get('tag');
  if (tag) add('? = ANY(r.tags)', tag);
  const from = date(get('from'));
  if (from) add('r.occurred_on >= ?', from);
  const to = date(get('to'));
  if (to) add('r.occurred_on <= ?', to);
  const search = str(get('q'), 100);
  if (search) {
    vals.push(`%${search.replace(/[%_\\]/g, (c) => '\\' + c)}%`);
    const n = `$${vals.length}`;
    where.push(`(r.title ILIKE ${n} OR r.description ILIKE ${n} OR r.case_no ILIKE ${n} OR r.location_text ILIKE ${n} OR r.notes ILIKE ${n})`);
  }
  return { where: where.length ? `WHERE ${where.join(' AND ')}` : '', vals };
}

export async function listRecords(params, { limit = 500, offset = 0 } = {}) {
  const { where, vals } = buildFilter(params);
  return q(`${SELECT} ${where} ORDER BY r.occurred_on DESC NULLS LAST, r.id DESC LIMIT ${Math.min(limit, 5000)} OFFSET ${Math.max(offset, 0)}`, vals);
}

export async function getRecord(id) {
  const rows = await q(`${SELECT} WHERE r.id = $1`, [id]);
  return rows[0] || null;
}

export const caseNoFor = (kind, id, createdAt) => makeCaseNo(kind, id, createdAt ? new Date(createdAt) : new Date());

export async function listFilesMeta(recordId) {
  return q(
    `SELECT id, name, mime, size, caption, sort, (thumb IS NOT NULL) AS has_thumb, created_at
       FROM safety_files WHERE record_id = $1 ORDER BY sort, created_at`,
    [recordId],
  );
}

export async function getEmployee(id) {
  if (!id) return null;
  const rows = await q(
    `SELECT id, first_name, middle_name, last_name, street, city, state, zip,
            birth_date::text AS birth_date, hire_date::text AS hire_date,
            gender, job_title, supervisor, active FROM safety_employees WHERE id = $1`,
    [id],
  );
  return rows[0] || null;
}
