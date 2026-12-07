# Drawings (built-in module)

The drawing set for each project: every sheet's current revision, the earlier revisions kept in an archive,
and a compare tool for laying one drawing (or a whole set) over another, with notes and highlights. It was the
standalone Drawing Viewer site. It now lives inside the Hub: you sign in once, to the Hub, and Drawings uses
that account.

Drawings opens two ways from the same code:

| Where | Address | Use it for |
| --- | --- | --- |
| Inside the Hub | Tools, Drawings (or a project's tool menu) | Desk work. The Hub menu stays around it. |
| Full screen | `/drawings/` | Tablets and phones. Add this address to the home screen. |

## Who can do what

Drawings is a **signed-in** tool, so anyone who can sign in to the Hub can open it, including View-only
accounts. Inside it:

| | Hub Admin | Everyone else (Users and Viewers) |
| --- | --- | --- |
| See projects, sheets, revision history | yes | yes |
| Open and download drawings, use the compare tool | yes | yes |
| Save a comparison | yes | yes, and only they can see it |
| Create projects, add revisions, rename sheets, sync from the Hub, run the import | yes | no |

The server checks every request. Hiding a button is not what protects anything.

To narrow it, open **Admin, Tools and modules, Drawings, edit** and change *Who can open it* to Restricted, then tick
the accounts. Admins can always open it. View-only accounts cannot open a Restricted tool.

Saved comparisons belong to the signed-in account name (they are filed under a scrambled form of it). If an
account is deleted and re-created with the same name, the new one sees the old one's saved comparisons; if it is
renamed, it no longer sees them.

## Switching the Hub over from the old site (one time)

1. **Deploy this update.** Commit and push. Nothing new is required in Netlify settings for Drawings to work.
2. **Point the existing tool at the new code.** Open **Admin, Tools and modules** and edit the tool that opens the
   old Drawing Viewer (it may be called Drawing compare or Drawings). Under **How it opens** choose
   **Code in this repo** and clear the address. Save. If the list shows **Drawings** under "Found in this repo,
   not listed yet", choose **Add to the Hub** instead.
3. **Bring in the data** (see the next section) before anyone uploads in the Hub.
4. **Link the Hub's projects.** Open Drawings and press **Sync from the Hub** (admins only). Each Hub project is linked
   to the drawing project with the same name or containing its job number, and a Hub project with no match gets a new,
   empty drawing set (named like `Yale OML (Main) - 39022`). Archived Hub projects are skipped. Run it again any time
   the Hub's list changes. It never deletes anything.

Once a project is linked, opening **Drawings from that project's tool menu** goes straight to its drawings. The first
time an admin opens it for a Hub project that has no drawing set, one is made on the spot.

## Bringing over the old site's drawings

The old Drawing Viewer site keeps its projects and PDFs in its own Netlify storage. The Hub copies them across
once. It never overwrites anything the Hub already has, and it does not change the old site, so it is safe to run
more than once and safe to stop part way.

1. **Find the old site's ID.** In Netlify, open the old Drawing Viewer site and look under its settings for **Project
   ID** (older screens call it **Site ID**): a string of letters, numbers and dashes. Copy it.
2. **Make a token.** In Netlify, open your user menu, **User settings, Applications, Personal access tokens, New
   access token**. Name it something like `drawings import`, and copy the value. You will not be shown it again.
3. **Give both to the Hub site.** Open the Hub site, **Site configuration, Environment variables**, and add:

   | Variable | Value |
   | --- | --- |
   | `DRAWINGS_IMPORT_SITE_ID` | the old site's ID from step 1 |
   | `DRAWINGS_IMPORT_TOKEN` | the token from step 2 (mark it secret if Netlify offers that) |
   | `DRAWINGS_IMPORT_STORE` | only if the old site's storage was not named `drawings-hub` (it was, unless you changed it) |

   Redeploy the Hub site so the new variables take effect.
4. **Run it.** Sign in as an admin, open Drawings, and scroll to **Import from the old Drawing Viewer** at the bottom
   of the Projects page. Press **Start import**. Keep the page open until it says *Finished*. If the page is closed
   or the connection drops, open it again and press **Continue**.
5. **Clean up.** When it says Finished, delete the two import variables from the Hub site and delete the token under
   User settings, Personal access tokens.

What it copies: every project, every sheet's current revision, and the archived earlier revisions, under the same
names. Projects it adds appear in the list straight away.

What it does not copy:

- **Saved comparisons.** They belong to the old site's separate sign-in accounts, which do not exist in the Hub. If
  someone needs one, open it on the old site and use Export, **Saved comparison file** (`.dhcompare`), then open that
  file in the Hub's compare tool.
- **Half-finished uploads** left over on the old site.

If the Hub already has a project with the same id (for example you created it by hand first), the Hub's copy of that
project's list entry and sheet list is kept, so run the import before adding drawings in the Hub.

If some files fail (the panel names the first few), press **Run again**. Files already copied are skipped and only
the missing ones are retried.

## What it keeps and where

Drawings keeps its data in a Netlify Blobs store named `dinto-drawings`, separate from the Hub's main store because
it holds large files. The layout is the standalone site's own (`projects/<id>/manifest.json`,
`projects/<id>/files/<sheet>_Rev<n>.pdf`, `.../files/archive/...`), which is why the import can copy it key for key.
Saved comparisons are under `compare/`.

Each account can keep up to **8** saved comparisons, **500 MB** in all, **50 MB** per drawing. Drawings are sent in
pieces of about 3 MB, so a big sheet set is fine, but a very slow connection may take a while.

## What changed from the standalone site

- **Sign-in** is the Hub's. There is no Netlify Identity, no "Create account" screen and no separate user list.
  "Admin" means a Hub Admin.
- **Look** follows the Hub (cream and brick, Source Sans 3). The drawing area stays dark so the paper stands out.
- **Framing.** The old site refused to be shown inside another page, which is why it said "refused to connect" in the
  Hub. Drawings is part of the Hub now, so only the Hub's own pages may frame it.
- **Hub projects.** Drawing projects can be linked to Hub projects (above).
- The libraries for reading PDFs, the icons, and the Word and Excel exports still load from public CDNs
  (cdnjs, jsDelivr, unpkg), as before. If a work network blocks those, drawings will not draw.
- The QR guest access the standalone project may have had is not part of this module. The version of the site this
  was built from did not contain it. The As-Built Viewer remains the tool for QR access.

## Where the code is

| What | Where |
| --- | --- |
| Screens | `public/drawings/` (`index`, `project`, `sheet`, `upload`, `compare` pages; `js/auth.js` is the Hub sign-in) |
| Hub look | `public/drawings/hub-theme.css` |
| Hub wrapper | `src/modules/drawings/` |
| Server | `netlify/functions/drawings-api.js`, `netlify/functions/lib/drawings/` |
| Tests | `test/drawings/api.test.mjs` |
