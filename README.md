# Dinto Tech Hub

The home base for Dinto's project management tools. One sign-in, a company home page, a page for each
project, and every Dinto app reachable from the same menu. Apps can be shown inside the Hub, opened in a
new tab, or (over time) built into this repo as modules.

Design reference: the "Dinto Tech Hub" design canvas for layout. The look is "Parchment and Brick" (cream page, maroon side menu, brick-red accents, Source Sans 3); see "Changing the look" below.

## What changed from the previous Hub

| Before | Now |
| --- | --- |
| Static page with app cards | Single-page app (Vite + React) with a company area and a project area |
| `apps` list | `modules` list: category, status, who can open it, how it opens, icon |
| Admin and "viewer" accounts | Admin, User and Viewer accounts, each with an optional profile label |
| No projects | Projects (name, job number, GC, phase) with a switcher and per-project tool menu |
| App cards only | Quick launch pins (saved per person), tool directory, module host, admin screens |

Weather, calendar and notes are kept and work the same way (private per account).

## Deploying this update

Your saved data is kept. On first load the Hub reads the old `apps` list and old viewer accounts and carries
them over (see "First run" below).

1. In the repo, delete the files the new version replaces: `app.js`, `style.css`,
   `netlify/functions/apps.js`, and the three root images (`procore-icon.png`, `tally-thumbnail.png`,
   `drawing-compare.png`, which now live in `public/`).
2. Copy everything in this folder into the repo, keeping the folder structure. Overwrite `index.html`,
   `package.json`, `netlify.toml`, `README.md` and the files in `netlify/functions/`.
3. Commit and push. Netlify runs `npm install` and `npm run build` for you.
4. Keep the Netlify environment variables you already have: `SESSION_SECRET`, `ADMIN_USERNAME`,
   `ADMIN_PASSWORD`. Nothing new is required. (Safety adds two optional ones and needs a Netlify Database on the site;
   see `docs/SAFETY.md`. Drawings needs nothing new; the optional one-time import of the old site's drawings adds two
   temporary ones, see `docs/DRAWINGS.md`.)

Because the app is built now, **Netlify's publish folder is `dist`**. `netlify.toml` already says so.

### First run

- Every app in the old list is kept with its name, address, status and logo. It gets a category and an icon
  when it matches a known Dinto tool, otherwise it goes under "Other".
- Old Live apps stay public (visible without signing in). Everything else is signed-in only.
- Tally and Closeout reports are added as Restricted (admins only until permission templates exist).
- The rest of the Dinto tool list (Drawings, Manpower, Fixture Tracker, Matterport, Panel Schedule from Photo,
  and the proposed Procore replacements) is added with no address. They show as "Not connected yet" or "Planned"
  until you set an address in Admin. The Procore replacements are set to Proposed, which hides a tool from
  everyone, admins included; Admin lists them under their own Proposed heading until you change their status.
- Old viewer accounts become Viewer accounts. They are rewritten into the new user list the first time you
  change anything on the Users screen.
- Two sample projects (Yale OML, YNHH Saint Raphael's ED/HVC Phase 2) are added. Edit or delete them in Admin.

## Who can see what

| | Not signed in | Viewer | User | Admin |
| --- | --- | --- | --- | --- |
| Public tools (Live) | yes | yes | yes | yes |
| Signed-in tools (Beta) | no | yes | yes | yes |
| Restricted tools (Tally, Closeout) | no | hidden | shown locked, or open if named on the tool's list (Safety) | yes |
| Projects | no | yes (all active) | yes | yes |
| Admin screens | no | no | no | yes |

All of it goes through one function, `canAccess` in `src/access.js`. When permission templates arrive,
that is the only function that changes.

## Local development

```
npm install
npm run dev          # front end only, http://localhost:5173
npx netlify dev      # front end and the API functions together
```

Safety also needs its database. The Hub and every other tool run without it; only Safety's own screens need one. The tests below start a throwaway local one.

Set the environment variables in a `.env` file for `netlify dev`:

```
SESSION_SECRET=any-long-random-string
ADMIN_USERNAME=admin
ADMIN_PASSWORD=choose-one
```

### Tests

```
npm install --no-save @netlify/database-dev     # a throwaway local Postgres, not saved in package.json
node --test --test-force-exit test/safety/*.test.mjs
node --test --test-force-exit test/hub/*.test.mjs      # no database needed
node --test --test-force-exit test/drawings/*.test.mjs # no database needed
```

`test/hub/` covers tool logos (upload rules, serving, cleanup). The Safety tests cover who can open it (signed out, wrong person, viewer, named person, admin), the same-origin check, the
Hub project sync, and Safety's own records, photos, reports and exports. The Drawings tests cover who can use it, projects,
large-file upload and revisions, each account's private saved comparisons, linking to Hub projects, and the one-time
import from the old Drawing Viewer.

## Where things live

```
index.html                  page shell
netlify.toml                build settings, page routes, headers
public/                     images, favicon
shared/catalog.js           module fields, starter tool list, first-run carry-over (used by both sides)
shared/hub-session.js       one file other Dinto apps copy to accept the Hub's sign-in
shared/assistant.js         assistant starter text, per-profile guidance, list item kinds
netlify/functions/          the API: login, logout, session, modules, projects, users, account, prefs,
                            notes, events, framecheck, chat, work, assistant-config, chat-import,
                            safety-api, safety-export, drawings-api, logo
netlify/functions/lib/      cookies and passwords (auth.js), data store (store.js), accounts (users.js),
                            the assistant (assistant.js), each person's task list (work.js),
                            the tool list and who may open each tool (modules-store.js)
netlify/functions/lib/safety/   Safety's database, reports and access check
netlify/functions/lib/drawings/ Drawings' storage, access check, saved comparisons and the one-time import
netlify/database/migrations/    Safety's tables (all start with safety_), created on deploy
public/safety/              Safety's screens, served at /safety/ and shown inside the Hub
public/drawings/            Drawings' screens, served at /drawings/ and shown inside the Hub
test/safety/                automated tests for Safety and for who may open it
test/drawings/              automated tests for Drawings and its import
src/App.jsx                 page routes
src/shell/                  top bar, side menus, shared pieces
src/pages/                  Home, Projects, Project overview, Tools, Module host, Calendar, Assistant, Account, Admin
src/widgets/                Weather, Calendar, Notes
src/modules/                tools built into this repo (see docs/MODULE-CONTRACT.md)
src/access.js               who can open what
docs/MIGRATION.md           bringing the other Dinto apps under this sign-in and into this repo
docs/MODULE-CONTRACT.md     how a module folder is laid out and how modules get added
docs/ASSISTANT.md           turning the assistant on, what it does, limits, privacy, connecting other apps' chats
docs/SAFETY.md              setting up Safety, who can open it, phones, what changed from the standalone site
docs/DRAWINGS.md            switching to the built-in Drawings, who can do what, importing the old site's drawings
```

If you add a new top-level page in `src/App.jsx`, add a matching rule in `netlify.toml`. The page rules are
listed one by one on purpose so they can never swallow the API addresses.

## Assistant

Signed-in Admins and Users get an Assistant page in the side menu: a chat plus "My list", a personal list of tasks,
follow-ups and appointments. The assistant can add, change, complete and look up items on that list, and appointments
also show on the Calendar. Each profile (Project Manager, Foreman, Prefab, Estimator, Office) gets its own guidance, which
an Admin can edit under Admin, Assistant. Chats and lists are private to the person; the Hub has no screen or address that
shows one person's chats to another, including Admins.

To switch it on, set `ANTHROPIC_API_KEY` in Netlify and redeploy, then open Admin, Assistant and press Test the connection.
Everything else (model, daily limit, chats from other apps) is optional. See `docs/ASSISTANT.md`.

## Safety

Safety (observations, incidents and near misses with photos, Word and PDF reports, OSHA recordkeeping and spreadsheet
exports) is built in. It uses the Hub sign-in and is a Restricted tool: Admins plus the accounts an Admin ticks under
Admin, Tools and modules, never View-only accounts. It stores records in a Netlify Database, shows inside the Hub, and
also opens full screen at `/safety/` for phones. Setup steps are in `docs/SAFETY.md`. Data from the old standalone
Safety site is not moved over.

## Drawings

Drawings (each project's current drawings, revision history and the compare tool) is built in, from the old standalone
Drawing Viewer. It uses the Hub sign-in; Hub Admins add and change drawings and everyone else can view and compare.
Saved comparisons are private to each account. It shows inside the Hub and also opens full screen at `/drawings/` for
tablets. A one-time import copies the old site's projects and drawings across. Setup and the import steps are in
`docs/DRAWINGS.md`.

## Tool logos and ordering

In Admin, Tools and modules:

- **Order:** drag a row by its handle, or use the arrows. A line shows where it will land.
- **Logo:** drop a picture on a tool's row, or open the tool and drop it on the logo box (or choose a file). The Hub shrinks it
  to fit and stores it, so there are no file paths to get right. PNG, JPG, WebP and GIF work; SVG is not accepted.
- A logo can also be a path or address typed under "Use a file path or web address instead". A path starts from the
  site's `public` folder, so `public/safety/icon-512.png` is `safety/icon-512.png`, not `icon-512.png`. The editor warns when it
  cannot find the image.

## Changing the look

All colors and both font families live in one block at the top of `src/styles.css` (the `:root` variables). The side menu
re-maps those variables to cream-on-maroon just below `.sidebar.project`. The font files are bundled in `public/fonts/`
(Source Sans 3), so the Hub does not call Google Fonts and works the same on a locked-down network.

## Not built yet

- Notifications and a combined "My work" feed that pulls from the other modules (the Assistant's personal list exists; the RFI, submittal and other modules do not yet).
- The Assistant reading live data inside the other tools (for example actual prefab requests). Today it keeps its own list and points to the Prefab Catalog or Delivery Scheduler. Each tool needs a small connection added first.
- Other apps' chats showing up in the Assistant: the receiving address is built (`/api/chat/import`), but no app sends to it yet.
- Per-project numbers on Home and the project overview (open RFIs, crew, look-ahead).
- Which projects a Viewer can see. Today a Viewer sees every active project.
- Permission templates (the Admin tab explains what they will replace). Until then, a Restricted tool has a hand-picked list of accounts, which is how Safety is limited to two people.
- Moving existing records from the standalone Safety site into the Hub (only needed if it holds real data).
