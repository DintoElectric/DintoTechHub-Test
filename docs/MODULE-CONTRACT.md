# Module contract

A module is a folder in `src/modules/<id>/`. The Hub finds it automatically.

```
src/modules/tool-register/
  module.json      description and settings (below)
  index.jsx        the screens: a React component, default export
  ...              any other files the module needs (components, styles, helpers)
```

Folders that start with an underscore are ignored. `src/modules/_template/` is a copy-and-edit starting point.

## module.json

```json
{
  "id": "tool-register",
  "name": "Tool Register",
  "blurb": "Monthly QR scan to confirm every tool is accounted for.",
  "category": "Field",
  "icon": "wrench",
  "status": "Beta",
  "visibility": "signed-in",
  "projectMenu": true
}
```

| Field | Values |
| --- | --- |
| `id` | lowercase letters, numbers and dashes. Must match the folder name. |
| `category` | Project management, Drawings and field docs, Field, Prefab and materials, Estimating, External, Other |
| `status` | Live, Beta, Planned, Proposed. **Proposed hides the tool from everyone**, admins included: it is left out of menus, All tools, search, direct links and the Assistant, the server sends it only to admins, and its back end treats it as closed to everyone but an admin. Admin → Tools and modules lists it under a separate Proposed heading. Change the status to bring it back. |
| `visibility` | `public` (no sign-in), `signed-in`, `restricted` (admins, plus the accounts named in `allowedUsers`; never Viewers) |
| `icon` | any name from `src/icons.jsx` |
| `projectMenu` | show it in every project's tool menu |
| `logo` | optional starting logo: a path from the `public` folder (Safety uses `safety/icon-512.png`) or a full address. An admin can replace it later by dropping a picture on the tool in Admin. |

A restricted tool also has an `allowedUsers` list (lowercase account names). It is not set in `module.json`; an Admin ticks
the names under **Admin → Tools and modules → edit**. Admins always pass. The Hub hides the list from everyone else.

After a folder is deployed, go to **Admin → Tools and modules**. It appears under "Found in this repo, not
listed yet". Choose "Add to the Hub" and save. From then on it is edited and ordered like any other tool.

## index.jsx

The component receives `user` (`{ username, role, profile }`), `project` (the project it was opened from, or
`null`) and `module` (its entry in the list). Use the classes in `src/styles.css` (`content`, `page-head`,
`card`, `btn`, `input`, `table-wrap`, ...) so it looks like the rest of the Hub.

Ask before doing anything that depends on who is signed in:

```js
import { canAccess } from '../../access.js';
```

## Back end

- Function files go in `netlify/functions/` and are named `<id>-<name>.js`.
- Each function sets its own address inside its code: `export const config = { path: '/api/m/<id>/<name>' }`.
- Check the sign-in with `getFreshSession(req, store)` from `netlify/functions/lib/users.js`.
- Saved data goes in the same store as everything else (`hubStore()` from `netlify/functions/lib/store.js`).
  Every key starts with `<id>:` (for example `tool-register:scans`).
- Never read or write keys that do not start with the module's own prefix. The one exception is reading the
  signed-in person through `getFreshSession`.
- A module that is not public must also check **its own** access on the server, not just hide the menu entry. Call
  `requireModuleAccess(store, session, '<id>')` from `netlify/functions/lib/modules-store.js` after `getFreshSession`.
  It applies the visibility and `allowedUsers` set in Admin. (`mayOpen(mod, session)` is the same rule for a module
  you already loaded.) A module that is not listed in the Hub yet is open to Admins only.
- Mutating requests (POST, PUT, DELETE) should also pass the same-origin check, `checkOrigin`, as
  `netlify/functions/lib/safety/auth.js` does.
- A module that stores large files (PDFs, photos) uses a Netlify Blobs store of its own, named `dinto-<id>`
  (Drawings uses `dinto-drawings`), instead of the Hub's main store. Functions can only take about 6 MB per request,
  so send big files in pieces (Drawings uses about 3 MB) and join them on the server.
- A module that has to copy data in from an older site does it with a resumable admin-only route that works for a few
  seconds at a time, reads the old site's storage with environment variables named `<ID>_IMPORT_*`, and never
  overwrites (see `netlify/functions/lib/drawings/import.js`).
- A module that needs a real database uses the site's Netlify Database. Put its migrations in
  `netlify/database/migrations/` and start every table and index name with `<id>_` (Safety uses `safety_`).
  Small settings and lists can stay in the blob store.

## Modules that are a static page

Not every module has to be React. Safety is plain JavaScript in `public/safety/`, served at `/safety/`, and Drawings is
plain JavaScript in `public/drawings/`, served at `/drawings/`, built the same way. Its Hub module
(`src/modules/safety/`) is a short wrapper that frames that page at `/safety/?embed=1`, passing `hubProject=<project id>`
when it is opened from a project, and offers a full-screen link for phones. The page reads those two query values:
`embed=1` hides its own top bar so there is only one set of chrome, and `hubProject` pre-selects the project.
If the page is not signed in it sends the person to `/login?next=<its address>` (the Hub sign-in does a full page load
for `/safety` addresses), and if it is framed it shows a link that opens the sign-in in the whole window.

If you do this, add a `[[headers]]` rule in `netlify.toml` for the folder with a content security policy that includes
`frame-ancestors 'self'`, and a redirect from `/<id>` to `/<id>/`.

## Adding a module: three ways

1. **Point at an app that stays its own site.** Admin → Add app, set the address. No code, no deploy.
2. **Drop a folder into the repo.** Copy `_template`, edit, commit. The Hub finds it on the next deploy.
3. **Upload a zip of an app's repo.** See below.

## Can a zip upload add a module?

Yes for the **front end only**, and yes with a **review step** for a full app. Not as an instant, no-deploy
upload of an app that has its own server code.

Why: Netlify turns function code into running functions when the site is built and deployed. A Hub that is
already running cannot add new functions to itself.

Netlify's API can also create a separate site from a zip. That does not put the app in this repo, and it is not
clear it handles server code: Netlify staff have said the older zip deploy does not bundle functions, and the
newer zip build endpoint's documentation does not say either way. Test it with one small app before relying on
it.

What works:

| Approach | Handles | Result |
| --- | --- | --- |
| Upload the **built front end** (the app's `dist` folder as a zip). The Hub unpacks it, stores the files, serves them at `/modules/<id>/`. | Apps with no server code, or whose server stays elsewhere | Appears immediately, no deploy. Each file must stay under Netlify's 6 MB response limit. |
| Upload the **whole repo as a zip**. The Hub checks it against this contract, then commits the files to this GitHub repo as a pull request (`src/modules/<id>/` and `netlify/functions/<id>-*.js`). An admin merges the pull request, Netlify deploys. | Apps with functions and saved data | Appears after the merge and deploy (a few minutes). Needs a GitHub access token saved as a Netlify environment variable. |

The zip has to follow this contract. An existing standalone app needs a one-time conversion first: move its
screens into `index.jsx`, rename its functions, prefix its saved keys, and drop its own login. After that,
every later update of that app can be a zip.

**Why a pull request and not an automatic merge:** a module's functions run with the Hub's secrets and can
read every saved item, including account password hashes. A zip is code, so a person must look at it before it
goes live. The importer would also refuse path tricks (`../`), oversized files, and file types outside an
allowed list.

This repo includes the first half (automatic discovery and one-click listing). The zip importer itself is not
built yet.
