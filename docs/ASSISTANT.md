# The Hub Assistant

A chat built into the Tech Hub that helps each person keep their own work organized: important tasks, follow-ups,
due dates and upcoming appointments. It is not a general chatbot. It works from what the person tells it plus a
personal list stored in the Hub.

## Turning it on

1. In Netlify, open the Hub site, Site configuration, Environment variables.
2. Add `ANTHROPIC_API_KEY` with your Anthropic key. (You already did this. The name must match exactly.)
3. Redeploy the site. Netlify only hands new variables to a new deploy.
4. Sign in as the Admin, open Admin, then the Assistant tab. The Status box should say the key was found.
   Press **Test the connection**. It sends one tiny message and reports success or the exact problem.

Until the key is found, everyone sees a short notice on the Assistant page and Admins are told what to add.

## Optional settings (all Netlify environment variables)

| Variable | Default | What it does |
| --- | --- | --- |
| `ANTHROPIC_API_KEY` | none | Required. Your Anthropic key. Never shown anywhere in the Hub. |
| `CHAT_MODEL` | `claude-haiku-5-5` | Which Claude model answers. See "Speed and the 10-second limit" below. |
| `CHAT_DAILY_LIMIT` | `60` | Messages one person can send per day (New York time). Follow-up steps the assistant takes on its own are not counted. |
| `CHAT_IMPORT_KEY` | none | A long random secret that switches on chat import from other apps. |
| `ANTHROPIC_VERSION` | `2026-10-21` | Only change if Anthropic tells you to. |
| `ANTHROPIC_WORKSPACE_ID` | none | Only needed if your Anthropic key is scoped to an organization and Anthropic asks for a workspace id. |

Each message the assistant answers uses a small amount of Anthropic credit. The daily limit is what keeps the monthly
cost predictable. Check usage in the Anthropic console.

## What each person can do

- Ask for what is due this week, what is overdue, or what is coming up soon.
- Add, change, complete or delete a task, follow-up or appointment by chatting ("add a follow-up with the GC about
  RFI 14 for Friday"). The same list is on the right side of the page and can be edited by hand.
- Tie an item to a project. The assistant looks it up by job number or name.
- Appointments with a date also appear on the Calendar page and widget, with their time.
- Starter questions and guidance are tailored to the person's profile. Admins edit the guidance in Admin, Assistant
  (general text plus one box per profile, each with Reset to default).

Viewer accounts do not have the assistant.

## First-build limits

- It does not yet read live data inside the other tools. A foreman asking about a prefab request gets a task added and
  a pointer to the Prefab Catalog or Delivery Scheduler, not the request's actual status.
- Other apps' chats are not connected yet. The receiving address exists (see below) but nothing sends to it.

## Privacy

- Each person's chats are stored under their own account only. There is no screen or address that returns one account's
  chats to another account, and Admins have no extra access to them.
- A person's chats and list are sent to Anthropic to produce each reply, as with any use of the API.
- Deleting a chat removes it from the Hub. Done items are cleared from the list after 90 days.
- People can only search and read their own chats, including chats imported from other apps.

## Speed and the 10-second limit

Netlify stops a normal function after 10 seconds (26 seconds on some plans). The Hub does one model call per request and
the page repeats the request until the assistant is finished, so a reply that needs several steps still works. The default
model is the fast one so each step fits comfortably. If you want smarter answers, set `CHAT_MODEL` to a larger model; replies
get slower, and if you see "took too long" errors, go back to the fast one.

## Connecting another Dinto app's chats (for later)

When an app (Tally, for example) has its own chat, it can send each conversation to the Hub so the person can read it under
Assistant and the assistant can search it. Imported chats show a "From <app>" tag and are read-only.

1. Pick a long random string and set it as `CHAT_IMPORT_KEY` in Netlify on the Hub **and** on the other app.
2. In the other app, after each reply, send the conversation from a server function. Use the sign-in the app already
   accepts from the Hub (`shared/hub-session.js`) to know which person the chat belongs to.

```js
// In the other app's Netlify function
import { getHubSession } from './hub-session.js';

const session = getHubSession(req);            // { username, role, profile } or null
if (session) {
  await fetch(`${process.env.HUB_ORIGIN}/api/chat/import`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      authorization: `Bearer ${process.env.CHAT_IMPORT_KEY}`,
    },
    body: JSON.stringify({
      username: session.username,
      source: 'tally',                  // short app name: letters, numbers, dashes
      externalId: chatId,               // your own id for this chat
      title: 'Wall type review',
      messages: [
        { role: 'user', text: 'How many receptacles on level 2?' },
        { role: 'assistant', text: 'I count 84.', at: new Date().toISOString() },
      ],
    }),
  });
}
```

Sending the same `source` and `externalId` again replaces that chat, so the app can re-send it as the conversation grows.
Limits: 200 messages per chat, 8,000 characters per message. Viewer accounts and unknown usernames are refused. `username` is matched exactly first (ignoring capitals). If there is no exact match, the one Hub account whose name before the `@` is the same is used, so `jdinto@company.com` finds `jdinto` and the other way round. If more than one account would match, nothing is guessed and the chat is refused.
`HUB_ORIGIN` is the Hub's address, for example `https://hub.dintoelectric.com`.

## Documents other apps send to a person's memory

Besides chats, an app can put the text of documents a person uploaded into that person's private memory in the Hub.
The Assistant looks in it only when the person asks about a document, through two tools: `search_documents` (finds the
best matching pages, with the document name and page number) and `list_documents` (says which documents are stored).
Nothing from it is loaded into a chat otherwise. Only that person's own Assistant can reach their documents; no screen
or endpoint lists or reads another account's. Only text is stored, never the files.

It uses the same secret and the same way of naming the person as chat import (`CHAT_IMPORT_KEY`, and `username` is
matched exactly first, then by the part before an `@`).

```js
// A short document goes in one request.
await fetch(`${HUB_ORIGIN}/api/memory/import`, {
  method: 'POST',
  headers: { 'content-type': 'application/json', authorization: `Bearer ${process.env.CHAT_IMPORT_KEY}` },
  body: JSON.stringify({
    username: 'jdinto',
    source: 'spec-search',            // the app, short, lowercase
    externalId: 'ab12cd34',           // that app's id for the document (letters, numbers, . _ -)
    title: '26 05 33 Raceway and Boxes',
    kind: 'project',                  // project, other, submittal or contract
    project: 'Yale OML',              // optional
    filename: '26 05 33.pdf',         // optional
    uploadedAt: new Date().toISOString(), // optional
    part: 0, final: true,
    pages: [{ p: 1, text: 'Pull boxes shall be 12 gauge...' }, { p: 2, text: '...' }],
  }),
});
```

A long document goes in several requests of up to about 3.5 million characters each: `part: 0`, `part: 1`, and so on, with
`final: true` on the last one. The document is searchable once the last part arrives. Sending part 0 again replaces
the document. To remove one, send `DELETE /api/memory/import` with `{ username, source, externalId }`.

Limits: 5,000 pages and 12 million characters per document, 30,000 characters per page, 500 documents per person. The
Hub answers 413 with a message when one is exceeded, 404 for an unknown username, 403 for a view-only account.

## Where the code is

- `netlify/functions/chat.js` and `lib/assistant.js`: the chat, the model call, the tools and the daily limit.
- `netlify/functions/work.js` and `lib/work.js`: each person's list and the Calendar mirror.
- `netlify/functions/assistant-config.js`: Admin status, test and editable guidance.
- `netlify/functions/chat-import.js`: the receiving address for other apps' chats.
- `netlify/functions/memory-import.js`, `lib/memory.js` and `lib/owner.js`: the receiving address for other apps' documents, how they are stored and searched, and how a person is found.
- `shared/assistant.js`: default guidance and starter questions.
- `src/pages/Assistant.jsx` and `src/pages/admin/AdminAssistant.jsx`: the screens.
