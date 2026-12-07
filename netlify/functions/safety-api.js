// Safety module API. One function, many routes. Every route is behind the Hub sign-in and the
// Safety access list (see lib/safety/auth.js).
// Address: /api/m/safety/api/<route>  (for example /api/m/safety/api/records)
import { LISTS, KINDS } from '../../public/safety/js/schema.js';
import { authenticate, requireAdmin } from './lib/safety/auth.js';
import { hubStore } from './lib/store.js';
import { q, tx, audit } from './lib/safety/db.js';
import { HttpError, json, readJson, handleError, intOrNull } from './lib/safety/http.js';
import {
  cleanRecord, RECORD_COLUMNS, listRecords, getRecord, listFilesMeta, caseNoFor,
} from './lib/safety/records.js';

export const config = { path: '/api/m/safety/api/*' };

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d/;
const s = (v, max = 500) => (v === undefined || v === null ? '' : String(v).trim().slice(0, max));
const d = (v) => (typeof v === 'string' && DATE_RE.test(v.trim()) ? v.trim() : null);
const t = (v) => (typeof v === 'string' && TIME_RE.test(v.trim()) ? v.trim().slice(0, 5) : null);
const id = (v) => {
  const n = intOrNull(v);
  if (!n) throw new HttpError(400, 'Bad id');
  return n;
};

export default async (req) => {
  try {
    const user = await authenticate(req);
    const url = new URL(req.url);
    const path = url.pathname.replace(/^\/api\/m\/safety\/api\/?/, '').split('/').filter(Boolean);
    return await route(req, url, path, user);
  } catch (err) {
    return handleError(err);
  }
};

async function route(req, url, path, user) {
  const [a, b, c] = path;
  const m = req.method;

  if (a === 'me' && m === 'GET') return json({ username: user.username, name: user.name, isAdmin: user.isAdmin });
  if (a === 'bootstrap' && m === 'GET') return bootstrap();
  if (a === 'dashboard' && m === 'GET') return dashboard();

  if (a === 'projects' && b === 'sync' && m === 'POST') return syncHubProjects(user);
  if (a === 'projects') return projects(req, b, user);
  if (a === 'employees') return employees(req, b, user);
  if (a === 'lists') return lists(req, b, user);
  if (a === 'records') return records(req, url, b, c, user);
  if (a === 'files') return files(req, url, b, user);
  if (a === 'notes') return notes(req, b, user);
  if (a === 'tasks') return tasks(req, url, b, user);
  if (a === 'checklists') return checklists(req, b, c, user);
  if (a === 'checklist-items') return checklistItems(req, b, user);

  throw new HttpError(404, 'Not found');
}

// ---------- reference data ----------

async function bootstrap() {
  const [projects, employees, listItems] = await Promise.all([
    q('SELECT id, number, name, location, active, hub_ref FROM safety_projects ORDER BY active DESC, name'),
    q(`SELECT id, first_name, middle_name, last_name, street, city, state, zip,
              birth_date::text AS birth_date, hire_date::text AS hire_date,
              gender, job_title, supervisor, active
         FROM safety_employees ORDER BY active DESC, last_name, first_name`),
    q('SELECT id, list, name, sort, active FROM safety_list_items ORDER BY list, sort, name'),
  ]);
  const lists = {};
  for (const key of Object.keys(LISTS)) lists[key] = [];
  for (const li of listItems) (lists[li.list] ||= []).push(li);
  return json({ projects, employees, lists });
}

async function dashboard() {
  const [totals, byMonth, byTag, overdue, recent, tasksDue, drafts] = await Promise.all([
    q(`SELECT count(*)::int AS total,
              count(*) FILTER (WHERE status <> 'closed' AND status <> 'draft')::int AS open,
              count(*) FILTER (WHERE status = 'draft')::int AS drafts,
              count(*) FILTER (WHERE occurred_on >= date_trunc('year', now())::date)::int AS this_year,
              count(*) FILTER (WHERE kind = 'serious_injury' AND occurred_on >= date_trunc('year', now())::date)::int AS serious_ytd
         FROM safety_records`),
    q(`SELECT to_char(date_trunc('month', occurred_on), 'YYYY-MM') AS month, count(*)::int AS n
         FROM safety_records WHERE occurred_on >= (date_trunc('month', now()) - interval '5 months')::date
         GROUP BY 1 ORDER BY 1`),
    q(`SELECT tag, count(*)::int AS n FROM safety_records, unnest(tags) AS tag
        WHERE occurred_on >= (now() - interval '12 months')::date GROUP BY tag ORDER BY n DESC, tag LIMIT 6`),
    q(`SELECT r.id, r.case_no, r.title, r.kind, r.corrective_due::text AS corrective_due, p.name AS project_name
         FROM safety_records r LEFT JOIN safety_projects p ON p.id = r.project_id
        WHERE r.corrective_due < current_date AND r.corrective_done IS NULL AND r.status NOT IN ('closed','draft')
        ORDER BY r.corrective_due LIMIT 8`),
    q(`SELECT r.id, r.case_no, r.title, r.kind, r.status, r.occurred_on::text AS occurred_on, p.name AS project_name
         FROM safety_records r LEFT JOIN safety_projects p ON p.id = r.project_id
        ORDER BY r.created_at DESC LIMIT 8`),
    q(`SELECT id, title, due_date::text AS due_date, to_char(due_time,'HH24:MI') AS due_time
         FROM safety_tasks WHERE done = false ORDER BY due_date NULLS LAST, due_time NULLS LAST, id LIMIT 6`),
    q(`SELECT r.id, r.case_no, r.title, r.kind, r.created_at, p.name AS project_name,
              (SELECT count(*)::int FROM safety_files f WHERE f.record_id = r.id) AS file_count
         FROM safety_records r LEFT JOIN safety_projects p ON p.id = r.project_id
        WHERE r.status = 'draft' ORDER BY r.created_at DESC LIMIT 8`),
  ]);
  return json({ totals: totals[0], byMonth, byTag, overdue, recent, tasksDue, drafts });
}

// ---------- projects ----------

function cleanProject(body) {
  const name = s(body.name, 160);
  if (!name) throw new HttpError(400, 'Project name is required.');
  return { number: s(body.number, 40), name, location: s(body.location, 200), active: body.active !== false };
}

async function projects(req, idParam, user) {
  if (req.method === 'POST' && !idParam) {
    const p = cleanProject(await readJson(req));
    const rows = await q('INSERT INTO safety_projects (number, name, location, active) VALUES ($1,$2,$3,$4) RETURNING *', [p.number, p.name, p.location, p.active]);
    await audit(user, 'create', 'project', rows[0].id, p.name);
    return json(rows[0], 201);
  }
  if (req.method === 'PUT' && idParam) {
    const p = cleanProject(await readJson(req));
    const rows = await q('UPDATE safety_projects SET number=$1, name=$2, location=$3, active=$4 WHERE id=$5 RETURNING *', [p.number, p.name, p.location, p.active, id(idParam)]);
    if (!rows[0]) throw new HttpError(404, 'Project not found');
    await audit(user, 'update', 'project', rows[0].id, p.name);
    return json(rows[0]);
  }
  if (req.method === 'DELETE' && idParam) {
    requireAdmin(user);
    const n = await q('SELECT count(*)::int AS n FROM safety_records WHERE project_id = $1', [id(idParam)]);
    if (n[0].n > 0) throw new HttpError(409, `This project has ${n[0].n} record(s). Mark it inactive instead of deleting.`);
    await q('DELETE FROM safety_projects WHERE id = $1', [id(idParam)]);
    await audit(user, 'delete', 'project', idParam);
    return json({ ok: true });
  }
  throw new HttpError(405, 'Method not allowed');
}

// Copies the Hub's project list into Safety's own list so records can be filed against the same
// jobs. A Safety project that was typed in by hand and has the same job number is linked, not
// duplicated. Safety keeps its own copy so old records keep their project if the Hub list changes.
async function syncHubProjects(user) {
  requireAdmin(user);
  const hub = (await hubStore().get('projects', { type: 'json' })) || [];
  const existing = await q('SELECT id, number, name, hub_ref FROM safety_projects');
  let added = 0; let updated = 0;
  for (const hp of hub) {
    const ref = String(hp.id || '');
    const name = s(hp.name, 160);
    if (!ref || !name) continue;
    const number = s(hp.job, 40);
    const active = hp.status !== 'archived';
    const found = existing.find((e) => e.hub_ref === ref)
      || existing.find((e) => !e.hub_ref && number && e.number && e.number.toLowerCase() === number.toLowerCase());
    if (found) {
      await q('UPDATE safety_projects SET number=$1, name=$2, active=$3, hub_ref=$4 WHERE id=$5', [number, name, active, ref, found.id]);
      found.hub_ref = ref; updated += 1;
    } else {
      const rows = await q('INSERT INTO safety_projects (number, name, location, active, hub_ref) VALUES ($1,$2,$3,$4,$5) RETURNING id', [number, name, '', active, ref]);
      existing.push({ id: rows[0].id, number, name, hub_ref: ref }); added += 1;
    }
  }
  await audit(user, 'sync', 'project', '', `from the Hub: ${added} added, ${updated} updated`);
  return json({ added, updated, total: hub.length });
}

// ---------- employees ----------

function cleanEmployee(body) {
  const first = s(body.first_name, 80);
  const last = s(body.last_name, 80);
  if (!first || !last) throw new HttpError(400, 'First and last name are required.');
  return {
    first_name: first, middle_name: s(body.middle_name, 80), last_name: last,
    street: s(body.street, 160), city: s(body.city, 80), state: s(body.state, 40), zip: s(body.zip, 20),
    birth_date: d(body.birth_date), hire_date: d(body.hire_date), gender: s(body.gender, 30),
    job_title: s(body.job_title, 100), supervisor: s(body.supervisor, 100), active: body.active !== false,
  };
}
const EMP_COLS = ['first_name', 'middle_name', 'last_name', 'street', 'city', 'state', 'zip', 'birth_date', 'hire_date', 'gender', 'job_title', 'supervisor', 'active'];
const EMP_RETURN = `id, first_name, middle_name, last_name, street, city, state, zip,
  birth_date::text AS birth_date, hire_date::text AS hire_date, gender, job_title, supervisor, active`;

async function employees(req, idParam, user) {
  if (req.method === 'POST' && !idParam) {
    const e = cleanEmployee(await readJson(req));
    const rows = await q(
      `INSERT INTO safety_employees (${EMP_COLS.join(',')}) VALUES (${EMP_COLS.map((_, i) => `$${i + 1}`).join(',')}) RETURNING ${EMP_RETURN}`,
      EMP_COLS.map((c) => e[c]),
    );
    await audit(user, 'create', 'employee', rows[0].id, `${e.first_name} ${e.last_name}`);
    return json(rows[0], 201);
  }
  if (req.method === 'PUT' && idParam) {
    const e = cleanEmployee(await readJson(req));
    const rows = await q(
      `UPDATE safety_employees SET ${EMP_COLS.map((c, i) => `${c}=$${i + 1}`).join(',')} WHERE id=$${EMP_COLS.length + 1} RETURNING ${EMP_RETURN}`,
      [...EMP_COLS.map((c) => e[c]), id(idParam)],
    );
    if (!rows[0]) throw new HttpError(404, 'Employee not found');
    await audit(user, 'update', 'employee', rows[0].id, `${e.first_name} ${e.last_name}`);
    return json(rows[0]);
  }
  if (req.method === 'DELETE' && idParam) {
    requireAdmin(user);
    const n = await q('SELECT count(*)::int AS n FROM safety_records WHERE employee_id = $1', [id(idParam)]);
    if (n[0].n > 0) throw new HttpError(409, `This employee is on ${n[0].n} record(s). Mark them inactive instead of deleting.`);
    await q('DELETE FROM safety_employees WHERE id = $1', [id(idParam)]);
    await audit(user, 'delete', 'employee', idParam);
    return json({ ok: true });
  }
  throw new HttpError(405, 'Method not allowed');
}

// ---------- dropdown lists ----------

async function lists(req, idParam, user) {
  if (req.method === 'POST' && !idParam) {
    requireAdmin(user);
    const body = await readJson(req);
    const list = s(body.list, 40);
    const name = s(body.name, 120);
    if (!LISTS[list]) throw new HttpError(400, 'Unknown list');
    if (!name) throw new HttpError(400, 'Enter a name');
    const rows = await q(
      `INSERT INTO safety_list_items (list, name, sort) VALUES ($1, $2, COALESCE((SELECT max(sort) + 10 FROM safety_list_items WHERE list = $1), 0))
       ON CONFLICT (list, name) DO UPDATE SET active = TRUE RETURNING *`,
      [list, name],
    );
    await audit(user, 'create', 'list_item', rows[0].id, `${list}: ${name}`);
    return json(rows[0], 201);
  }
  if (req.method === 'PUT' && idParam) {
    requireAdmin(user);
    const body = await readJson(req);
    const name = s(body.name, 120);
    if (!name) throw new HttpError(400, 'Enter a name');
    const rows = await q('UPDATE safety_list_items SET name=$1, active=$2, sort=COALESCE($3, sort) WHERE id=$4 RETURNING *', [name, body.active !== false, intOrNull(body.sort), id(idParam)]);
    if (!rows[0]) throw new HttpError(404, 'Not found');
    await audit(user, 'update', 'list_item', rows[0].id, `${rows[0].list}: ${name}`);
    return json(rows[0]);
  }
  if (req.method === 'DELETE' && idParam) {
    requireAdmin(user);
    await q('DELETE FROM safety_list_items WHERE id = $1', [id(idParam)]);
    await audit(user, 'delete', 'list_item', idParam);
    return json({ ok: true });
  }
  throw new HttpError(405, 'Method not allowed');
}

// ---------- records ----------

function diffKeys(before, after) {
  const changed = [];
  for (const k of RECORD_COLUMNS) {
    const a = JSON.stringify(before[k] ?? null);
    const b = JSON.stringify(after[k] ?? null);
    if (k === 'total_cost' && Number(before[k]) === Number(after[k])) continue;
    if (a !== b) changed.push(k);
  }
  return changed;
}

async function records(req, url, idParam, sub, user) {
  const m = req.method;

  if (!idParam) {
    if (m === 'GET') {
      const rows = await listRecords(url.searchParams, {
        limit: intOrNull(url.searchParams.get('limit')) || 500,
        offset: intOrNull(url.searchParams.get('offset')) || 0,
      });
      return json({ records: rows });
    }
    if (m === 'POST') {
      const body = await readJson(req);
      const rec = cleanRecord(body);
      const row = await tx(async (run) => {
        const cols = RECORD_COLUMNS;
        const vals = cols.map((c) => (c === 'data' ? JSON.stringify(rec.data) : rec[c]));
        const ins = await run(
          `INSERT INTO safety_records (${cols.join(',')}, created_by, updated_by)
           VALUES (${cols.map((_, i) => `$${i + 1}`).join(',')}, $${cols.length + 1}, $${cols.length + 1}) RETURNING id, created_at`,
          [...vals, user.username],
        );
        const caseNo = caseNoFor(rec.kind, ins[0].id, ins[0].created_at);
        await run('UPDATE safety_records SET case_no = $1 WHERE id = $2', [caseNo, ins[0].id]);
        await audit(user, 'create', 'record', ins[0].id, `${caseNo} ${KINDS[rec.kind].label}`, run);
        return ins[0];
      });
      return json(await getRecord(row.id), 201);
    }
    throw new HttpError(405, 'Method not allowed');
  }

  const rid = id(idParam);

  if (sub === 'files' && m === 'POST') return uploadFile(req, rid, user);
  if (sub === 'files' && m === 'GET') return json({ files: await listFilesMeta(rid) });
  if (sub === 'history' && m === 'GET') {
    const rows = await q(`SELECT at, username, action, summary FROM safety_audit_log WHERE entity = 'record' AND entity_id = $1 ORDER BY at DESC LIMIT 50`, [String(rid)]);
    return json({ history: rows });
  }

  if (m === 'GET') {
    const rec = await getRecord(rid);
    if (!rec) throw new HttpError(404, 'Record not found');
    rec.files = await listFilesMeta(rid);
    return json(rec);
  }
  if (m === 'PUT') {
    const before = await getRecord(rid);
    if (!before) throw new HttpError(404, 'Record not found');
    const rec = cleanRecord(await readJson(req));
    const cols = RECORD_COLUMNS;
    const vals = cols.map((c) => (c === 'data' ? JSON.stringify(rec.data) : rec[c]));
    await tx(async (run) => {
      await run(
        `UPDATE safety_records SET ${cols.map((c, i) => `${c} = $${i + 1}`).join(', ')}, updated_by = $${cols.length + 1}, updated_at = now()
          WHERE id = $${cols.length + 2}`,
        [...vals, user.username, rid],
      );
      const changed = diffKeys(before, rec);
      await audit(user, 'update', 'record', rid, changed.length ? `Changed: ${changed.join(', ')}` : 'Saved (no changes)', run);
    });
    const after = await getRecord(rid);
    after.files = await listFilesMeta(rid);
    return json(after);
  }
  if (m === 'DELETE') {
    requireAdmin(user);
    const before = await getRecord(rid);
    if (!before) throw new HttpError(404, 'Record not found');
    await tx(async (run) => {
      await run('DELETE FROM safety_records WHERE id = $1', [rid]);
      await audit(user, 'delete', 'record', rid, `${before.case_no} ${before.title}`, run);
    });
    return json({ ok: true });
  }
  throw new HttpError(405, 'Method not allowed');
}

// ---------- photos and attachments ----------

const ALLOWED_MIME = new Set(['image/jpeg', 'image/png', 'image/webp', 'application/pdf', 'text/plain',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet']);
const MAX_FILE = 5 * 1024 * 1024;

async function uploadFile(req, recordId, user) {
  const rec = await q('SELECT id FROM safety_records WHERE id = $1', [recordId]);
  if (!rec[0]) throw new HttpError(404, 'Record not found');
  let form;
  try { form = await req.formData(); } catch { throw new HttpError(400, 'Upload could not be read.'); }
  const file = form.get('file');
  if (!file || typeof file === 'string') throw new HttpError(400, 'No file received.');
  const mime = file.type || 'application/octet-stream';
  if (!ALLOWED_MIME.has(mime)) throw new HttpError(415, 'That file type is not allowed. Use photos, PDF, Word or Excel files.');
  const data = Buffer.from(await file.arrayBuffer());
  if (data.length > MAX_FILE) throw new HttpError(413, 'File is too large (5 MB limit). Photos are resized automatically.');
  let thumb = null;
  const th = form.get('thumb');
  if (th && typeof th !== 'string') {
    thumb = Buffer.from(await th.arrayBuffer());
    if (thumb.length > 600 * 1024) thumb = null;
  }
  const next = await q('SELECT COALESCE(max(sort), 0) + 1 AS n FROM safety_files WHERE record_id = $1', [recordId]);
  const rows = await q(
    `INSERT INTO safety_files (record_id, name, mime, size, caption, sort, data, thumb, created_by)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING id, name, mime, size, caption, sort, (thumb IS NOT NULL) AS has_thumb, created_at`,
    [recordId, s(form.get('name') || file.name, 160), mime, data.length, s(form.get('caption'), 300), next[0].n, data, thumb, user.username],
  );
  await audit(user, 'add file', 'record', recordId, rows[0].name);
  return json(rows[0], 201);
}

async function files(req, url, fileId, user) {
  if (!fileId) throw new HttpError(404, 'Not found');
  const m = req.method;
  if (m === 'GET') {
    const wantThumb = url.searchParams.get('size') === 'thumb';
    const rows = await q('SELECT name, mime, data, thumb FROM safety_files WHERE id = $1', [fileId]);
    if (!rows[0]) throw new HttpError(404, 'File not found');
    const f = rows[0];
    const useThumb = wantThumb && f.thumb;
    const body = useThumb ? f.thumb : f.data;
    const isImage = f.mime.startsWith('image/');
    const filename = encodeURIComponent(f.name || 'file');
    return new Response(body, {
      headers: {
        'content-type': useThumb ? 'image/jpeg' : f.mime,
        'content-disposition': `${isImage ? 'inline' : 'attachment'}; filename*=UTF-8''${filename}`,
        'cache-control': 'private, max-age=3600',
        'x-content-type-options': 'nosniff',
      },
    });
  }
  if (m === 'PUT') {
    const body = await readJson(req);
    const rows = await q('UPDATE safety_files SET caption = $1 WHERE id = $2 RETURNING id, caption', [s(body.caption, 300), fileId]);
    if (!rows[0]) throw new HttpError(404, 'File not found');
    return json(rows[0]);
  }
  if (m === 'DELETE') {
    const rows = await q('DELETE FROM safety_files WHERE id = $1 RETURNING record_id, name', [fileId]);
    if (rows[0]) await audit(user, 'remove file', 'record', rows[0].record_id, rows[0].name);
    return json({ ok: true });
  }
  throw new HttpError(405, 'Method not allowed');
}

// ---------- notes ----------

const NOTE_RETURN = 'id, title, body, pinned, project_id, record_id, created_by, created_at, updated_at';

async function notes(req, idParam, user) {
  const m = req.method;
  if (m === 'GET' && !idParam) {
    return json({ notes: await q(`SELECT ${NOTE_RETURN} FROM safety_notes ORDER BY pinned DESC, updated_at DESC LIMIT 500`) });
  }
  if (m === 'POST' && !idParam) {
    const b = await readJson(req);
    const rows = await q(
      `INSERT INTO safety_notes (title, body, pinned, project_id, record_id, created_by) VALUES ($1,$2,$3,$4,$5,$6) RETURNING ${NOTE_RETURN}`,
      [s(b.title, 160), s(b.body, 50000), !!b.pinned, intOrNull(b.project_id), intOrNull(b.record_id), user.username],
    );
    return json(rows[0], 201);
  }
  if (m === 'PUT' && idParam) {
    const b = await readJson(req);
    const rows = await q(
      `UPDATE safety_notes SET title=$1, body=$2, pinned=$3, project_id=$4, record_id=$5, updated_at=now() WHERE id=$6 RETURNING ${NOTE_RETURN}`,
      [s(b.title, 160), s(b.body, 50000), !!b.pinned, intOrNull(b.project_id), intOrNull(b.record_id), id(idParam)],
    );
    if (!rows[0]) throw new HttpError(404, 'Note not found');
    return json(rows[0]);
  }
  if (m === 'DELETE' && idParam) {
    await q('DELETE FROM safety_notes WHERE id = $1', [id(idParam)]);
    return json({ ok: true });
  }
  throw new HttpError(405, 'Method not allowed');
}

// ---------- tasks (calendar) ----------

const TASK_RETURN = `id, title, notes, due_date::text AS due_date, to_char(due_time,'HH24:MI') AS due_time, done, done_at, project_id, record_id, created_at`;

async function tasks(req, url, idParam, user) {
  const m = req.method;
  if (m === 'GET' && !idParam) {
    const from = d(url.searchParams.get('from'));
    const to = d(url.searchParams.get('to'));
    const rows = await q(
      `SELECT ${TASK_RETURN} FROM safety_tasks
        WHERE ($1::date IS NULL OR due_date IS NULL OR due_date >= $1::date)
          AND ($2::date IS NULL OR due_date IS NULL OR due_date <= $2::date)
        ORDER BY done, due_date NULLS LAST, due_time NULLS LAST, id LIMIT 1000`,
      [from, to],
    );
    // Corrective actions due in the same window show on the calendar too.
    const due = await q(
      `SELECT id, case_no, title, kind, corrective_due::text AS corrective_due
         FROM safety_records WHERE corrective_due IS NOT NULL AND corrective_done IS NULL AND status NOT IN ('closed')
          AND ($1::date IS NULL OR corrective_due >= $1::date) AND ($2::date IS NULL OR corrective_due <= $2::date)
        ORDER BY corrective_due LIMIT 500`,
      [from, to],
    );
    return json({ tasks: rows, correctiveDue: due });
  }
  if (m === 'POST' && !idParam) {
    const b = await readJson(req);
    const title = s(b.title, 200);
    if (!title) throw new HttpError(400, 'Enter a task');
    const rows = await q(
      `INSERT INTO safety_tasks (title, notes, due_date, due_time, project_id, record_id, created_by) VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING ${TASK_RETURN}`,
      [title, s(b.notes, 2000), d(b.due_date), t(b.due_time), intOrNull(b.project_id), intOrNull(b.record_id), user.username],
    );
    return json(rows[0], 201);
  }
  if (m === 'PUT' && idParam) {
    const b = await readJson(req);
    const title = s(b.title, 200);
    if (!title) throw new HttpError(400, 'Enter a task');
    const done = !!b.done;
    const rows = await q(
      `UPDATE safety_tasks SET title=$1, notes=$2, due_date=$3, due_time=$4, done=$5,
              done_at = CASE WHEN $5 AND NOT done THEN now() WHEN NOT $5 THEN NULL ELSE done_at END,
              project_id=$6, record_id=$7
        WHERE id=$8 RETURNING ${TASK_RETURN}`,
      [title, s(b.notes, 2000), d(b.due_date), t(b.due_time), done, intOrNull(b.project_id), intOrNull(b.record_id), id(idParam)],
    );
    if (!rows[0]) throw new HttpError(404, 'Task not found');
    return json(rows[0]);
  }
  if (m === 'DELETE' && idParam) {
    await q('DELETE FROM safety_tasks WHERE id = $1', [id(idParam)]);
    return json({ ok: true });
  }
  throw new HttpError(405, 'Method not allowed');
}

// ---------- checklists ----------

async function checklists(req, idParam, sub, user) {
  const m = req.method;
  if (m === 'GET' && !idParam) {
    const lists = await q('SELECT id, title, is_template, project_id, created_at FROM safety_checklists ORDER BY is_template DESC, created_at DESC LIMIT 300');
    const items = await q('SELECT id, checklist_id, text, done, sort FROM safety_checklist_items ORDER BY checklist_id, sort, id');
    const byList = new Map();
    for (const it of items) (byList.get(it.checklist_id) || byList.set(it.checklist_id, []).get(it.checklist_id)).push(it);
    return json({ checklists: lists.map((l) => ({ ...l, items: byList.get(l.id) || [] })) });
  }
  if (m === 'POST' && !idParam) {
    const b = await readJson(req);
    const title = s(b.title, 160);
    if (!title) throw new HttpError(400, 'Enter a checklist name');
    const itemsIn = Array.isArray(b.items) ? b.items.map((x) => s(x, 300)).filter(Boolean).slice(0, 200) : [];
    const created = await tx(async (run) => {
      const rows = await run('INSERT INTO safety_checklists (title, is_template, project_id, created_by) VALUES ($1,$2,$3,$4) RETURNING id, title, is_template, project_id, created_at', [title, !!b.is_template, intOrNull(b.project_id), user.username]);
      for (let i = 0; i < itemsIn.length; i++) await run('INSERT INTO safety_checklist_items (checklist_id, text, sort) VALUES ($1,$2,$3)', [rows[0].id, itemsIn[i], i]);
      return rows[0];
    });
    return json({ ...created, items: await q('SELECT id, checklist_id, text, done, sort FROM safety_checklist_items WHERE checklist_id = $1 ORDER BY sort, id', [created.id]) }, 201);
  }
  if (idParam && sub === 'clone' && m === 'POST') {
    const b = await readJson(req);
    const src = await q('SELECT title, project_id FROM safety_checklists WHERE id = $1', [id(idParam)]);
    if (!src[0]) throw new HttpError(404, 'Checklist not found');
    const title = s(b.title, 160) || src[0].title;
    const created = await tx(async (run) => {
      const rows = await run('INSERT INTO safety_checklists (title, is_template, project_id, created_by) VALUES ($1,FALSE,$2,$3) RETURNING id, title, is_template, project_id, created_at', [title, intOrNull(b.project_id) ?? src[0].project_id, user.username]);
      await run('INSERT INTO safety_checklist_items (checklist_id, text, sort) SELECT $1, text, sort FROM safety_checklist_items WHERE checklist_id = $2', [rows[0].id, id(idParam)]);
      return rows[0];
    });
    return json({ ...created, items: await q('SELECT id, checklist_id, text, done, sort FROM safety_checklist_items WHERE checklist_id = $1 ORDER BY sort, id', [created.id]) }, 201);
  }
  if (idParam && sub === 'items' && m === 'POST') {
    const b = await readJson(req);
    const text = s(b.text, 300);
    if (!text) throw new HttpError(400, 'Enter an item');
    const rows = await q(
      `INSERT INTO safety_checklist_items (checklist_id, text, sort)
       VALUES ($1, $2, COALESCE((SELECT max(sort) + 1 FROM safety_checklist_items WHERE checklist_id = $1), 0))
       RETURNING id, checklist_id, text, done, sort`,
      [id(idParam), text],
    );
    return json(rows[0], 201);
  }
  if (idParam && sub === 'reset' && m === 'POST') {
    await q('UPDATE safety_checklist_items SET done = FALSE WHERE checklist_id = $1', [id(idParam)]);
    return json({ ok: true });
  }
  if (idParam && !sub && m === 'PUT') {
    const b = await readJson(req);
    const title = s(b.title, 160);
    if (!title) throw new HttpError(400, 'Enter a checklist name');
    const rows = await q('UPDATE safety_checklists SET title=$1, is_template=$2, project_id=$3 WHERE id=$4 RETURNING id, title, is_template, project_id', [title, !!b.is_template, intOrNull(b.project_id), id(idParam)]);
    if (!rows[0]) throw new HttpError(404, 'Checklist not found');
    return json(rows[0]);
  }
  if (idParam && !sub && m === 'DELETE') {
    await q('DELETE FROM safety_checklists WHERE id = $1', [id(idParam)]);
    return json({ ok: true });
  }
  throw new HttpError(405, 'Method not allowed');
}

async function checklistItems(req, idParam, user) {
  if (!idParam) throw new HttpError(404, 'Not found');
  if (req.method === 'PUT') {
    const b = await readJson(req);
    const text = s(b.text, 300);
    if (!text) throw new HttpError(400, 'Enter an item');
    const rows = await q('UPDATE safety_checklist_items SET text=$1, done=$2 WHERE id=$3 RETURNING id, checklist_id, text, done, sort', [text, !!b.done, id(idParam)]);
    if (!rows[0]) throw new HttpError(404, 'Item not found');
    return json(rows[0]);
  }
  if (req.method === 'DELETE') {
    await q('DELETE FROM safety_checklist_items WHERE id = $1', [id(idParam)]);
    return json({ ok: true });
  }
  throw new HttpError(405, 'Method not allowed');
}
