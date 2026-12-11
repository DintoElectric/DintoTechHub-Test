# Safety (built-in module)

Observations, incidents and near misses, with photos, notes, calendar tasks, checklists, OSHA recordkeeping,
Word and PDF reports for each record, and spreadsheet exports. It lives inside the Hub: you sign in once, to
the Hub, and Safety uses that account.

Safety opens two ways from the same code:

| Where | Address | Use it for |
| --- | --- | --- |
| Inside the Hub | Tools, Safety (or a project's tool menu) | Desk work. The Hub menu stays around it. |
| Full screen | `/safety/` | Phones. Add this address to the home screen. It opens straight to Field. |

On a phone, sign in once in the home-screen app. It is a separate browser window from Safari or Chrome, so it
asks the first time. After that it stays signed in for as long as the Hub does.

## Who can open it

Safety is a **Restricted** tool with a list of names. Only the people ticked on that list can open it, plus
every Admin. View-only (Viewer) accounts can never open it, even if they are named. The server checks this on
every request, so a bookmark or a typed address does not get around it.

Records are personal, so keep the list short. Today it is meant to be the Hub Admin and the safety manager.

To change who is on it: **Admin, Tools and modules, Safety, edit (pencil), tick or untick names under
"Accounts that can open it", Save.** The change takes effect on the person's next click. Nobody needs to sign
out.

Only Admins can see the list. A person who is not on it sees Safety as locked, with no hint of who is.

### Who can delete and change lists

By default everyone who can open Safety can also delete records, edit the dropdown lists and sync projects.
To narrow that to certain people, set a Netlify environment variable:

| Variable | Example | What it does |
| --- | --- | --- |
| `SAFETY_ADMINS` | `john,sam` | Account names (comma separated) allowed to delete records, edit lists and sync projects. Hub Admins always can. Leave blank and everyone with access can. |
| `PDF_OWNER_PASSWORD` | a long random string | The owner password on the locked PDFs. If it is blank, each PDF gets a random one nobody knows, which still locks it. Set it if you ever need to unlock a PDF yourself. |

Netlify only gives new variables to a new deploy, so redeploy after adding them.

## Setting it up (one time)

1. **Provision the database.** Safety stores its records in a Netlify Database (Postgres) on the Hub site. In Netlify,
   open the Hub site and add a database if the site does not have one. Safety's tables are created
   automatically when the site deploys (`netlify/database/migrations/`). Every table starts with `safety_`, so it
   cannot collide with a future module's.
2. **Deploy.** Commit this update and push. `npm install` pulls in the new packages (`@netlify/database`, `docx`,
   `pdfkit`, `exceljs`).
3. **Add Safety to the Hub.** Open Admin, Tools and modules. Safety appears under "Found in this repo, not listed
   yet". Choose Add to the Hub, then edit it and tick the accounts that may open it. It starts as Restricted, so
   until you tick someone only Admins can open it.
   Its logo (`safety/icon-512.png`) is filled in for you. If you added Safety before it had one, open it in Admin, Tools
   and modules and drop `public/safety/icon-512.png` on the logo box, or type `safety/icon-512.png` under "Use a file path".
4. **Bring in the projects.** Open Safety, Settings, Projects, and press **Sync from the Hub**. It copies the Hub's
   project list (name, job number, GC) into Safety. A project you already made by hand in Safety is matched by job
   number instead of duplicated. A project archived in the Hub becomes inactive in Safety. Run it again any time
   the Hub list changes. It never deletes records.

When you open Safety from a project in the Hub (a project's tool menu), Safety opens already filtered to that
project and a new record starts on it.

## What it keeps

- Records of each type with the case number, project, people, what happened, corrective actions and follow-up.
- Photos tied to the observation they belong to. On a phone the photo is resized before upload. If there is no signal
  the photo waits in an outbox on the phone and is sent when the connection returns.
- A history of who changed a record and when (shown by Hub account name).
- Notes, calendar tasks and checklists for the field.
- OSHA recordkeeping fields and a dashboard.

Each record has two reports: **Word (editable)** and **PDF (locked)**. For a record tied to an employee, a checkbox
decides whether the employee's birth date, address and gender are included. The records list exports to a
spreadsheet, filtered by project, violation, date and so on.

**Do not attach employee medical information** to a record. Safety says so next to the photo buttons, and the
recordkeeping fields are meant to follow OSHA's privacy rules.

## What changed from the standalone Safety site

| Standalone | In the Hub |
| --- | --- |
| Netlify Identity sign-in, `ALLOWED_EMAILS` | The Hub sign-in and the access list above. Identity and `ALLOWED_EMAILS` are no longer used. |
| Its own site and look | Hub styling, shown inside the Hub or at `/safety/` |
| Tables named `projects`, `records`, ... | Same tables with a `safety_` prefix |
| Audit log by e-mail address | Audit log by Hub account name |
| Projects typed in by hand | Synced from the Hub, hand-made ones still allowed |

**Data from the old standalone site is not moved over.** If it holds real records, tell me and a one-time import
can be added. A site with only test entries can simply be left behind.

## How it is built

```
public/safety/                  the screens (plain JavaScript, no build step), served at /safety/
netlify/functions/safety-api.js        records, photos, lists, notes, tasks, checklists   /api/m/safety/api/*
netlify/functions/safety-export.js     Word, PDF and spreadsheet downloads               /api/m/safety/export/*
netlify/functions/lib/safety/          database, validation, report builders, and auth.js (the access check)
netlify/database/migrations/           table definitions, run by Netlify on deploy
src/modules/safety/                    the Hub page that frames /safety/ (module.json, index.jsx)
test/safety/api.test.mjs               automated tests (see the README)
```

`netlify.toml` gives `/safety/*` a strict content security policy, lets only the Hub frame it, and allows the
camera. The export function lists `pdfkit`, `exceljs` and `docx` as external modules and bundles pdfkit's font
files so PDFs build on Netlify.
