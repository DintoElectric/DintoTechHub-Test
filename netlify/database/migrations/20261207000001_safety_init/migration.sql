-- Safety module: core schema. Every table starts with safety_ so it can never collide with another module.

CREATE TABLE safety_projects (
  id          SERIAL PRIMARY KEY,
  number      TEXT NOT NULL DEFAULT '',
  name        TEXT NOT NULL,
  location    TEXT NOT NULL DEFAULT '',
  active      BOOLEAN NOT NULL DEFAULT TRUE,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE safety_employees (
  id          SERIAL PRIMARY KEY,
  first_name  TEXT NOT NULL,
  middle_name TEXT NOT NULL DEFAULT '',
  last_name   TEXT NOT NULL,
  street      TEXT NOT NULL DEFAULT '',
  city        TEXT NOT NULL DEFAULT '',
  state       TEXT NOT NULL DEFAULT '',
  zip         TEXT NOT NULL DEFAULT '',
  birth_date  DATE,
  hire_date   DATE,
  gender      TEXT NOT NULL DEFAULT '',
  job_title   TEXT NOT NULL DEFAULT '',
  supervisor  TEXT NOT NULL DEFAULT '',
  active      BOOLEAN NOT NULL DEFAULT TRUE,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Admin-editable dropdown lists (violation categories, body parts, etc.)
CREATE TABLE safety_list_items (
  id     SERIAL PRIMARY KEY,
  list   TEXT NOT NULL,
  name   TEXT NOT NULL,
  sort   INT NOT NULL DEFAULT 0,
  active BOOLEAN NOT NULL DEFAULT TRUE,
  UNIQUE (list, name)
);

CREATE TABLE safety_records (
  id                SERIAL PRIMARY KEY,
  case_no           TEXT UNIQUE,
  kind              TEXT NOT NULL,
  grp               TEXT NOT NULL,                 -- 'safety' | 'other'
  status            TEXT NOT NULL DEFAULT 'open',  -- draft | open | in_progress | closed
  project_id        INT REFERENCES safety_projects(id) ON DELETE SET NULL,
  occurred_on       DATE,
  occurred_time     TIME,
  location_text     TEXT NOT NULL DEFAULT '',
  title             TEXT NOT NULL DEFAULT '',
  description       TEXT NOT NULL DEFAULT '',
  severity          TEXT NOT NULL DEFAULT '',
  tags              TEXT[] NOT NULL DEFAULT '{}',  -- violation categories
  corrective_action TEXT NOT NULL DEFAULT '',
  corrective_due    DATE,
  corrective_done   DATE,
  reported_by       TEXT NOT NULL DEFAULT '',
  reported_on       DATE,
  employee_id       INT REFERENCES safety_employees(id) ON DELETE SET NULL,
  total_cost        NUMERIC(12,2),
  notes             TEXT NOT NULL DEFAULT '',
  data              JSONB NOT NULL DEFAULT '{}'::jsonb,   -- type-specific fields
  created_by        TEXT NOT NULL DEFAULT '',
  created_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_by        TEXT NOT NULL DEFAULT '',
  updated_at        TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX safety_records_project_idx  ON safety_records (project_id);
CREATE INDEX safety_records_occurred_idx ON safety_records (occurred_on);
CREATE INDEX safety_records_kind_idx     ON safety_records (kind);
CREATE INDEX safety_records_status_idx   ON safety_records (status);

-- Photos and attachments. thumb is a small JPEG used in lists and reports.
CREATE TABLE safety_files (
  id         UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  record_id  INT NOT NULL REFERENCES safety_records(id) ON DELETE CASCADE,
  name       TEXT NOT NULL DEFAULT '',
  mime       TEXT NOT NULL DEFAULT 'application/octet-stream',
  size       INT NOT NULL DEFAULT 0,
  caption    TEXT NOT NULL DEFAULT '',
  sort       INT NOT NULL DEFAULT 0,
  data       BYTEA NOT NULL,
  thumb      BYTEA,
  created_by TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX safety_files_record_idx ON safety_files (record_id);

-- Field tools: notes, tasks, checklists
CREATE TABLE safety_notes (
  id         SERIAL PRIMARY KEY,
  title      TEXT NOT NULL DEFAULT '',
  body       TEXT NOT NULL DEFAULT '',
  pinned     BOOLEAN NOT NULL DEFAULT FALSE,
  project_id INT REFERENCES safety_projects(id) ON DELETE SET NULL,
  record_id  INT REFERENCES safety_records(id) ON DELETE SET NULL,
  created_by TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE safety_tasks (
  id         SERIAL PRIMARY KEY,
  title      TEXT NOT NULL,
  notes      TEXT NOT NULL DEFAULT '',
  due_date   DATE,
  due_time   TIME,
  done       BOOLEAN NOT NULL DEFAULT FALSE,
  done_at    TIMESTAMPTZ,
  project_id INT REFERENCES safety_projects(id) ON DELETE SET NULL,
  record_id  INT REFERENCES safety_records(id) ON DELETE SET NULL,
  created_by TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX safety_tasks_due_idx ON safety_tasks (due_date);

CREATE TABLE safety_checklists (
  id          SERIAL PRIMARY KEY,
  title       TEXT NOT NULL,
  is_template BOOLEAN NOT NULL DEFAULT FALSE,
  project_id  INT REFERENCES safety_projects(id) ON DELETE SET NULL,
  created_by  TEXT NOT NULL DEFAULT '',
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE safety_checklist_items (
  id           SERIAL PRIMARY KEY,
  checklist_id INT NOT NULL REFERENCES safety_checklists(id) ON DELETE CASCADE,
  text         TEXT NOT NULL,
  done         BOOLEAN NOT NULL DEFAULT FALSE,
  sort         INT NOT NULL DEFAULT 0
);
CREATE INDEX safety_checklist_items_idx ON safety_checklist_items (checklist_id);

-- Who changed what
CREATE TABLE safety_audit_log (
  id         BIGSERIAL PRIMARY KEY,
  at         TIMESTAMPTZ NOT NULL DEFAULT now(),
  username TEXT NOT NULL DEFAULT '',
  action     TEXT NOT NULL,
  entity     TEXT NOT NULL,
  entity_id  TEXT NOT NULL DEFAULT '',
  summary    TEXT NOT NULL DEFAULT ''
);
CREATE INDEX safety_audit_entity_idx ON safety_audit_log (entity, entity_id);
