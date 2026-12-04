# Activity feed

The Hub can receive what the other Dinto apps are doing and show it in an **Activity** widget at the top of the sidebar. **Spec Deep Search** is the first app that sends to it: every question, RFI check, submittal pre-review and conflict scan (with the answer), recorded RFI outcomes, specs added to a job, and Library activity (new standards, revisions, pins, "a standard may have been updated" alerts).

Nothing here changes how the existing Hub works. It adds one function, one script and one stylesheet.

## Files

| File | What it is |
|---|---|
| `netlify/functions/feed.js` | The endpoint, `/api/feed`. `POST` receives events (needs the key). `GET` lists them for signed-in people. |
| `netlify/functions/lib/feed-core.js` | The logic: checking what arrives, storing it, reading it back. |
| `activity.js`, `activity.css` | The widget and the full "See all" list. They load themselves; nothing else in the Hub needs to know about them. |
| `test/feed.test.mjs` | Tests. Run `npm install` once, then `node --test test/feed.test.mjs`. |

## Turn it on (once)

1. **Add one line to `index.html`**, just above `</body>`, after the `app.js` line:

   ```html
   <script src="activity.js" defer></script>
   ```

   The widget goes to the top of the sidebar by default. To put it somewhere else, add `<div id="activityMount"></div>` where you want it and the widget moves there.

2. **Make a key.** Any random string of 16 or more characters (for example, the output of `openssl rand -hex 24`, or a password generator).

3. **In the Hub's Netlify site** (Site configuration > Environment variables) add:

   | Variable | Value |
   |---|---|
   | `HUB_API_KEY` | the key |

4. **In the Spec Deep Search Netlify site** add:

   | Variable | Value |
   |---|---|
   | `HUB_FEED_URL` | `https://<your Hub site>/api/feed` |
   | `HUB_API_KEY` | the same key |

5. **Redeploy both sites** (Deploys > Trigger deploy). Netlify only reads new variables on a new deploy.

6. In Spec Deep Search: **Admin > Dinto Technologies Hub feed > Send a test event**, then **Send everything so far** (this brings in its existing history and spec list; running it again is safe, repeats are ignored).

7. Open the Hub, sign in as an admin. The Activity widget shows the test event and the rest.

## Who can see it

By default **admins only**. The feed includes the text of questions and answers, including questions asked in private Spec Deep Search projects (its own History page works the same way for its users), so it starts closed.

To let viewer accounts see it too, add `FEED_VISIBLE_TO` = `signed-in` to the Hub's Netlify variables and redeploy. People who are not signed in never see it, and the public "continue without signing in" view gets nothing (the feed answers 401 and the widget stays hidden).

## What is never sent

File contents. Submittals and contract documents (private to their Spec Deep Search project) are not announced at all. The Hub stores what it receives in a Netlify Blobs store named `dinto-hub-feed`; deleting that store in Netlify clears the feed (Spec Deep Search can send everything again).

## Settings

| Variable | Where | Meaning |
|---|---|---|
| `HUB_API_KEY` | Hub | Required. The key senders must present. May hold several keys separated by commas, for example one per app, so one can be replaced without touching the others. |
| `FEED_VISIBLE_TO` | Hub | `admin` (default) or `signed-in`. |
| `HUB_FEED_URL` | sender | The Hub's address plus `/api/feed`. |
| `HUB_API_KEY` | sender | The same key. |
| `HUB_APP_NAME` | sender | Optional. The name the app reports. Default `spec-deep-search`. |

## If something does not work

| What you see | Cause |
|---|---|
| Spec card says "Hub answered 401" | The key differs between the two sites, or the Hub was not redeployed after adding it. |
| "Hub answered 503" | The Hub has no `HUB_API_KEY` yet, or it is shorter than 16 characters. |
| "Hub answered 404" | `HUB_FEED_URL` is missing `/api/feed`, or the Hub has not been redeployed with `feed.js`. |
| "Hub answered 400" | The request was not in the expected shape. The error text from the Hub is in the Netlify function log. |
| "Could not reach the Hub" | A typo in `HUB_FEED_URL`, or it does not start with `https://`. |
| Test event accepted, but no widget | `activity.js` line missing from `index.html`, or you are signed in as a viewer and `FEED_VISIBLE_TO` is not `signed-in`. |
| Widget says "Nothing received yet" | Nothing has arrived. Send the test event from Spec Deep Search. |

## Sending from another app

Any app can send. It needs the key and a `POST` to `/api/feed` with `Authorization: Bearer <key>` (or `x-api-key: <key>`) and a JSON body:

```json
{
  "schema": "dinto.hub.event/1",
  "app": "tally",
  "sentAt": "2026-12-04T13:00:00.000Z",
  "events": [
    {
      "id": "tally:count.saved:abc123:1796389200000",
      "event": "count.saved",
      "occurredAt": "2026-12-04T13:00:00.000Z",
      "actor": { "id": "u1", "username": "john", "name": "John" },
      "project": { "id": "p1", "name": "Yale OML" },
      "data": { "title": "Level 2 lighting count" }
    }
  ]
}
```

- `app`: letters, digits, dot, dash, underscore. `id`: stable and unique per event, up to 300 characters; sending the same `id` again is ignored, so retries are safe.
- Up to 100 events per request, `data` up to 40,000 characters per event (a larger `data` is dropped and the event is kept).
- Replies: `200 { ok, accepted, duplicates, rejected }`, `400` bad request, `401` wrong key, `413` too large, `503` Hub not set up.
- Events the Hub does not know by name still appear, with the event name as the label and `data.title`, `data.name`, `data.message` or `data.summary` as the text. To give an event its own label, add a `case` to `describe()` in `netlify/functions/lib/feed-core.js`.
