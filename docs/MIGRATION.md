# Bringing the Dinto apps into the Hub

Two separate decisions, and they can happen in either order:

1. **One sign-in for every app** (the Hub's usernames and passwords replace each app's own).
2. **One repo** (each app becomes a module folder inside this repo).

Neither needs the other. Do the sign-in first: it is the bigger win and the smaller job.

## Stage 0: show every app inside the Hub (works today)

Add each app in Admin with its address and "Shown inside the Hub". Use "Check that it can be shown inside the
Hub" on the form. If an app blocks framing, add this to **that app's** `netlify.toml`, replacing any
`X-Frame-Options` line:

```toml
[[headers]]
  for = "/*"
  [headers.values]
    Content-Security-Policy = "frame-ancestors 'self' https://YOUR-HUB-ADDRESS"
```

When a tool is opened from inside a project, the Hub adds `?hubProject=<id>&hubJob=<job number>` to the
address. Apps ignore it until they are changed to read it.

## Stage 1: one sign-in

### How it works

The Hub signs people in and sets a signed cookie (`dinto_hub_session`). If the Hub and the other apps share a
parent domain you own, the browser sends that cookie to all of them, and each app can check it with the same
secret.

Requirements:

- **Every app on a `dintoelectric.com` subdomain**, for example `hub.dintoelectric.com`,
  `tally.dintoelectric.com`, `asbuilt.dintoelectric.com`. Sites on `*.netlify.app` cannot share a cookie with
  each other, because Netlify's domain is on the public suffix list. As-Built already uses a
  `dintoelectric.com` address, so that domain setup is already in place.
- In the Hub's Netlify settings, add `COOKIE_DOMAIN` = `.dintoelectric.com`.
- Each app gets the **same `SESSION_SECRET`** value as the Hub in its own Netlify environment variables.

### In each app

Copy `shared/hub-session.js` into the app and replace that app's login check with:

```js
import { getHubSession } from './hub-session.js';

export default async (req) => {
  const user = getHubSession(req);          // { username, role, profile } or null
  if (!user) return new Response('Sign in at the Hub', { status: 401 });
  // role is 'admin' | 'user' | 'viewer'. profile is the label set in Admin.
  ...
};
```

Then delete that app's own login screen, users and passwords. For anything sensitive (deleting data, admin
actions) use `getFreshHubSession(req, 'https://hub.dintoelectric.com')` instead. It asks the Hub whether the
account still exists and what its role is right now. The plain version trusts the cookie for up to 7 days.

### Per app

| App | Today | What to change |
| --- | --- | --- |
| Tool Register, Delivery Scheduler, Manpower Tracker | Own username/password, Netlify Functions, Blobs | Replace the login check. Easiest first targets. |
| As-Built Viewer, Fixture Tracker | Public by QR token, admin side has a login | Leave the public QR path alone. Replace only the admin login. |
| Drawings Hub | Netlify Identity | Replace Identity with the Hub cookie. Check how its roles map to admin / user / viewer. |
| Tally | Netlify Identity, invite-only | Same as Drawings Hub. This one needs a permission template, so keep it Restricted. |

### Things to know

- **The secret is the key to every app.** Anyone who holds `SESSION_SECRET` can create a valid admin cookie.
  Only put it in Netlify environment variables, never in the repo.
- **Lock-out:** the Hub's admin account (`ADMIN_USERNAME` / `ADMIN_PASSWORD`) lives in environment variables
  and always works, even if the saved user list is damaged.
- **Public QR links keep working.** Do not put the Hub cookie check in front of those routes.
- **Existing accounts:** nothing moves automatically. Create each person once in Admin → Users. Passwords
  cannot be copied between apps (they are stored as one-way hashes), so people choose new ones.
- **Embedded apps and cookies:** inside the Hub, an app on the same parent domain receives the cookie. An app on
  `*.netlify.app` would not, which is the same limit as above.

## Stage 2: one repo

Each app becomes a folder in `src/modules/<id>/` with its own functions. See `MODULE-CONTRACT.md`.

### Suggested order

1. **Tool Register, Delivery Scheduler, Manpower Tracker.** Small, same stack as the Hub, no hard external
   dependencies. Manpower is already React, so its screens should move over with the least rewriting.
2. **As-Built Viewer and Fixture Tracker.** Their public QR addresses must not change, so keep the old site
   serving them (or redirect each old address to the new one) until the printed QR codes are retired.
3. **Drawings Hub.** Large drawing files already go through chunked uploads because of Netlify's 6 MB
   request limit on functions. That limit does not go away inside one repo. Move it after the pattern is proven.
4. **Tally.** Uses Netlify Database rather than Blobs and has its own permission needs. Last.

### Risks, in plain terms

- **One deploy for everything.** A bad change to any module can break the whole Hub. Use Netlify deploy
  previews for every change and keep each module's code in its own folder.
- **Shared secrets and data.** Every module's functions run with the Hub's environment variables and can
  read every saved item. Review module code before it is merged, whoever wrote it.
- **Data does not move by itself.** Each app's saved data lives in its own Netlify site. Moving an app means
  copying its data into the Hub's store (keys prefixed with the module id) with a one-time script.
- **Name collisions.** Function files are named `<id>-<name>.js` and saved keys start with `<id>:` so two
  modules cannot overwrite each other.
- **Build size and time.** Each added app adds dependencies and build time. Modules are loaded only when
  opened, so the Hub itself stays fast.

You can stop after any step. An app that is still its own site keeps working, shown inside the Hub.
