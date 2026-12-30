import { DEFAULT_GENERAL, DEFAULT_PROFILE_GUIDES } from '../../../shared/assistant.js';
import { mayOpen } from './modules-store.js';
import { DEFAULT_PROJECTS, buildModules, normalizeModule } from '../../../shared/catalog.js';
import { addItem, changeItem, formatTime, loadWork, removeItem, searchClosed } from './work.js';
import { addRepeat, materialize, plausibleToday } from './repeats.js';
import { describeRule, nextOn, occursOn } from '../../../shared/repeats.js';
import { assignNew, handOff, loadPeople, receiveAssigned, trackAssigned } from './assign.js';
import { listDocuments, searchDocuments } from './memory.js';

// Everything the chat function needs that is not the HTTP plumbing: settings, the
// instructions given to the model, the tools it may call, and per-person chat storage.
//
// Privacy: chats live under the person's own key ("chats:<username>"). Nothing here, and no
// endpoint, reads another account's chats.

export const MAX_STEPS = 6;          // model calls allowed for one message from the person
const MAX_STORED_CHATS = 40;
const MAX_STORED_MESSAGES = 200;
const MAX_MODEL_MESSAGES = 40;
const MAX_TOOL_RESULT_CHARS = 6000;

export function chatSettings() {
  return {
    keyConfigured: !!process.env.ANTHROPIC_API_KEY,
    model: process.env.CHAT_MODEL || 'claude-haiku-5-5',
    dailyLimit: Number(process.env.CHAT_DAILY_LIMIT) > 0 ? Number(process.env.CHAT_DAILY_LIMIT) : 60,
    importEnabled: !!process.env.CHAT_IMPORT_KEY,
  };
}

// ---- Admin-editable instructions -------------------------------------------------------

const CONFIG_KEY = 'assistant-config';

export async function loadAssistantConfig(store) {
  const saved = (await store.get(CONFIG_KEY, { type: 'json' })) || {};
  const profiles = { ...DEFAULT_PROFILE_GUIDES };
  if (saved.profiles && typeof saved.profiles === 'object') {
    for (const [k, v] of Object.entries(saved.profiles)) if (typeof v === 'string') profiles[k] = v;
  }
  return { general: typeof saved.general === 'string' ? saved.general : DEFAULT_GENERAL, profiles };
}

export function saveAssistantConfig(store, cfg) {
  const clean = (v) => String(v ?? '').trim().slice(0, 4000);
  const profiles = {};
  for (const [k, v] of Object.entries(cfg.profiles || {})) profiles[String(k).slice(0, 60)] = clean(v);
  return store.setJSON(CONFIG_KEY, { general: clean(cfg.general), profiles });
}

// ---- Data the instructions refer to ----------------------------------------------------

export async function loadProjectsList(store) {
  const saved = await store.get('projects', { type: 'json' });
  return Array.isArray(saved) ? saved : DEFAULT_PROJECTS;
}

async function loadModulesList(store) {
  const saved = await store.get('modules', { type: 'json' });
  if (Array.isArray(saved)) return saved.map((m) => normalizeModule(m));
  return buildModules(await store.get('apps', { type: 'json' }));
}

const canOpen = (session, m) => mayOpen(m, session);

// ---- Dates -----------------------------------------------------------------------------

export function newYorkToday() {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York' }).format(new Date());
}

export function weekdayOf(iso) {
  return new Date(`${iso}T12:00:00Z`).toLocaleDateString('en-US', { weekday: 'long', timeZone: 'UTC' });
}

// ---- Instructions ----------------------------------------------------------------------

export async function buildSystemPrompt({ store, session, config, today }) {
  const [projects, modules, everyone] = await Promise.all([loadProjectsList(store), loadModulesList(store), loadPeople(store)]);
  const others = session.role === 'viewer' ? [] : everyone.filter((p) => p.username.toLowerCase() !== String(session.username).toLowerCase());
  const profile = session.profile || '';
  const guide = (profile && config.profiles[profile]) || '';
  const active = projects.filter((p) => p.status !== 'archived');
  const tools = modules.filter((m) => m.status !== 'Proposed' && canOpen(session, m) && (m.url || m.embed === 'native'));

  const lines = [
    config.general.trim(),
    '',
    `Today is ${weekdayOf(today)}, ${today}. Save every date as YYYY-MM-DD. Work out words like "Friday" or "next week" from today's date, and ask if a date is unclear.`,
    `You are talking with ${session.username}${profile ? `, profile: ${profile}` : ''}.`,
  ];
  if (guide) lines.push(guide.trim());
  lines.push(
    '',
    'Active projects (use the project id when saving an item to a project):',
    ...(active.length ? active.map((p) => `- ${p.id}: ${p.name}${p.job ? `, job ${p.job}` : ''}${p.gc ? `, GC ${p.gc}` : ''}`) : ['- none yet']),
    '',
    'People this person can give tasks to (use the username):',
    ...(others.length ? others.map((p) => `- ${p.username}${p.profile ? `, ${p.profile}` : ''}`) : ['- nobody else has an account yet']),
    '',
    'Tools in the Hub this person can open:',
    ...(tools.length ? tools.map((m) => `- ${m.name} (${m.category}): ${m.blurb || 'no description'}`) : ['- none listed']),
    '',
    'How to work:',
    '- To keep track of anything the person wants remembered, call add_item. Use kind "appointment" for something with a set date (it also goes on their calendar), "followup" for something they are waiting on someone else for, and "task" for everything else.',
    '- For something that comes back on the same day every month ("the 10th of every month") or the same weekday every week ("every Monday"), call add_item with repeat and no due_date. Only tasks can repeat. The Today box on Home shows a repeating task on each day it applies, as its own task for that day.',
    '- When the person finishes a task and has a next step ("now I need to send the cut sheets to Suffolk"), call list_items with status "all" to find the earlier task\'s id (if it is not there it was finished over a month ago: use search_finished_items), then call add_item with follows set to that id. The new task is linked to the earlier one and starts in the same project. Do not set up later steps ahead of time unless they ask.',
    '- To give a task to someone else ("have Dana submit the cut sheets by Friday"), call add_item with assign_to set to their username. It goes on their list, not this person\'s, and appears there the next time they open the Hub. Only tasks and follow-ups can be given away. Say who it went to once the tool call succeeds. If the person is unclear, ask which one rather than guessing.',
    '- To pass a task that is already on this person\'s list to someone else, or to send back a task someone gave them, call hand_off_item with the item id (from list_items) and the person. A list item with assigned_by was given to this person by someone else.',
    '- To see how the tasks this person gave to others are going ("did Dana finish the cut sheets?"), call list_assigned.',
    '- Before changing or deleting an item, call list_items to get its id.',
    '- list_items holds the open items and what was finished in roughly the last month. Every finished task before that is kept permanently. For anything about the past ("what did I finish for Yale in October?", "when did I send the cut sheets?", "have I done this before?"), call search_finished_items. To bring a finished or deleted task back, find its id with search_finished_items, then call update_item with that id and status "open".',
    '- When asked what is due, coming up or overdue, call list_items first. The list may have changed since earlier in the chat.',
    '- Say something was saved, changed or deleted only after the tool call succeeded. If a tool returns an error, tell the person plainly and fix it or ask.',
    '- search_chats looks through this person\'s earlier chats, including chats that came from other Dinto apps.',
    '- search_documents looks through the documents this person uploaded in other Dinto apps (specs, contract documents, submittals), and list_documents says which ones are stored. Use them only when the person asks about a document, what it says, or something they uploaded. Do not search for questions that are not about their documents. Those documents are this person\'s alone. Quote what the tool returns and say which document and page it came from.',
    '- You cannot see or change data inside the other tools (RFIs, submittals, drawings, prefab requests, schedules, takeoffs). When the person needs one of those, name the Hub tool to open instead of guessing.',
    '- Never invent dates, projects or details the person did not give you.',
    '- Write plain text. Do not use markdown symbols such as ** or # in your replies.',
  );
  return lines.join('\n');
}

// ---- Tools the model may call ----------------------------------------------------------

export const TOOLS = [
  {
    name: 'list_items',
    description: 'List this person\'s tasks, follow-ups and appointments, soonest first. Use before answering questions about what is due or coming up, and to find an item\'s id.',
    input_schema: {
      type: 'object',
      properties: {
        status: { type: 'string', enum: ['open', 'done', 'all'], description: 'Default open.' },
        kind: { type: 'string', enum: ['task', 'followup', 'appointment'] },
        project: { type: 'string', description: 'Project id, name or job number.' },
        due_from: { type: 'string', description: 'YYYY-MM-DD, include items due on or after this date.' },
        due_to: { type: 'string', description: 'YYYY-MM-DD, include items due on or before this date.' },
      },
    },
  },
  {
    name: 'search_finished_items',
    description: 'Search every task, follow-up and appointment this person has ever finished (all are kept permanently, not just recent ones), newest first, or the ones they deleted. Use for questions about the past. Returns the finished date, project and notes.',
    input_schema: {
      type: 'object',
      properties: {
        query: { type: 'string', description: 'Words that must appear in the title or notes, such as "cut sheets".' },
        status: { type: 'string', enum: ['done', 'deleted'], description: 'done (default) for finished items, deleted for ones the person deleted.' },
        project: { type: 'string', description: 'Project id, name or job number.' },
        kind: { type: 'string', enum: ['task', 'followup', 'appointment'] },
        finished_from: { type: 'string', description: 'YYYY-MM-DD, only items finished (or deleted) on or after this day.' },
        finished_to: { type: 'string', description: 'YYYY-MM-DD, only items finished (or deleted) on or before this day.' },
        limit: { type: 'integer', description: 'How many to return, up to 40. Default 20.' },
        skip: { type: 'integer', description: 'Skip this many matches. When a result says more_available, call again with skip set to its next_skip to read further back.' },
      },
    },
  },
  {
    name: 'add_item',
    description: 'Save a new task, follow-up or appointment for this person. Appointments also appear on their calendar.',
    input_schema: {
      type: 'object',
      properties: {
        kind: { type: 'string', enum: ['task', 'followup', 'appointment'] },
        title: { type: 'string', description: 'Short, specific title.' },
        due_date: { type: 'string', description: 'YYYY-MM-DD. Required for an appointment.' },
        time: { type: 'string', description: 'Optional, like 14:30 or 2:30 PM.' },
        project: { type: 'string', description: 'Project id, name or job number, if it belongs to one.' },
        notes: { type: 'string' },
        repeat: {
          type: 'object',
          description: 'Makes a task that comes back on a schedule. Leave due_date out when using this. Only for kind "task".',
          properties: {
            frequency: { type: 'string', enum: ['monthly', 'weekly'] },
            day: { type: 'string', description: 'For monthly, the day of the month, 1 to 31 (a short month uses its last day). For weekly, the day name, like "monday".' },
          },
          required: ['frequency', 'day'],
        },
        follows: { type: 'string', description: 'The id of an earlier task this one is the next step after (from list_items). It is linked to that task and starts in the same project.' },
        assign_to: { type: 'string', description: 'Username of another person to give this task to. It goes on their list instead of this person\'s. Only for kind "task" or "followup", and not together with repeat or follows.' },
      },
      required: ['kind', 'title'],
    },
  },
  {
    name: 'update_item',
    description: 'Change an item: its title, date, time, project, notes, or mark it done (status "done") or open again. Use an empty string to clear a date, time or project.',
    input_schema: {
      type: 'object',
      properties: {
        id: { type: 'string' },
        title: { type: 'string' },
        due_date: { type: 'string' },
        time: { type: 'string' },
        project: { type: 'string' },
        notes: { type: 'string' },
        status: { type: 'string', enum: ['open', 'done'] },
      },
      required: ['id'],
    },
  },
  {
    name: 'delete_item',
    description: 'Delete an item. Only do this when the person asked to delete or remove it. A deleted item is kept in the Task history, so it can be brought back.',
    input_schema: { type: 'object', properties: { id: { type: 'string' } }, required: ['id'] },
  },
  {
    name: 'hand_off_item',
    description: 'Give a task or follow-up that is on this person\'s list to someone else. If that person is the one who gave it to this person, it goes back to them. The task leaves this person\'s list.',
    input_schema: {
      type: 'object',
      properties: { id: { type: 'string', description: 'The item id from list_items.' }, to: { type: 'string', description: 'Username of the person to give it to.' } },
      required: ['id', 'to'],
    },
  },
  {
    name: 'list_assigned',
    description: 'List the tasks this person gave to other people that are still being followed, with each one\'s current status (open or done), due date and any notes the other person wrote.',
    input_schema: { type: 'object', properties: {} },
  },
  {
    name: 'search_documents',
    description: 'Search the text of documents this person uploaded in other Dinto apps (specs, contract documents, submittals) for words or topics. Returns the best matching pages with the document name and page number. Use only when the question is about their documents.',
    input_schema: { type: 'object', properties: { query: { type: 'string', description: 'The words to look for, such as "pull box gauge" or "radiology 26 05 33".' } }, required: ['query'] },
  },
  {
    name: 'list_documents',
    description: 'List the documents stored for this person from other Dinto apps (title, type, project, pages). Optionally narrow by words in the title or project.',
    input_schema: { type: 'object', properties: { query: { type: 'string' } } },
  },
  {
    name: 'search_chats',
    description: 'Search this person\'s saved chats, including chats that came from other Dinto apps, for words or topics they mentioned before.',
    input_schema: { type: 'object', properties: { query: { type: 'string' } }, required: ['query'] },
  },
];

const projectName = (projects, id) => projects.find((p) => p.id === id)?.name || '';

const dayFmt = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York', year: 'numeric', month: '2-digit', day: '2-digit' });
const dayOf = (iso) => { const d = new Date(iso); return Number.isNaN(d.getTime()) ? '' : dayFmt.format(d); };

function describe(item, projects) {
  const out = { id: item.id, kind: item.kind, title: item.title, status: item.status };
  if (item.due) out.due = item.due;
  if (item.time) out.time = formatTime(item.time);
  if (item.project) out.project = projectName(projects, item.project) || item.project;
  if (item.notes) out.notes = item.notes;
  if (item.parentId) out.follows = item.parentId;
  if (item.assignedBy) out.assigned_by = item.assignedBy;
  if (item.returnedBy) out.sent_back_by = item.returnedBy;
  if (item.repeatLabel) out.repeating = item.repeatLabel;
  if (item.status === 'done' && item.completedAt) out.finished = dayOf(item.completedAt);
  if (item.deletedAt) out.deleted = dayOf(item.deletedAt);
  return out;
}

const cap = (obj) => {
  const s = JSON.stringify(obj);
  return s.length > MAX_TOOL_RESULT_CHARS ? `${s.slice(0, MAX_TOOL_RESULT_CHARS)}…(shortened)` : s;
};

// Runs one tool call. Returns { content, isError, label, changed } where label is the short
// line the page shows under the reply ("Added task: ...") and changed says the list was edited.
export async function runTool(name, input, ctx) {
  const { store, username, projects } = ctx;
  const x = input && typeof input === 'object' ? input : {};
  const fail = (message) => ({ content: JSON.stringify({ error: message }), isError: true, label: '', changed: false });

  const today = plausibleToday(ctx.today) ? ctx.today : newYorkToday();

  if (name === 'list_items') {
    await receiveAssigned(store, username); // tasks other people have given this person are on the list before it is read
    await materialize(store, username, today); // repeating tasks that have come due are on the list before it is read
    let items = await loadWork(store, username);
    const status = x.status || 'open';
    if (status !== 'all') items = items.filter((i) => i.status === status);
    if (x.kind) items = items.filter((i) => i.kind === x.kind);
    if (x.project) {
      const w = String(x.project).toLowerCase();
      const match = projects.find((p) => [p.id, p.job, p.name].some((v) => v && String(v).toLowerCase() === w)) ||
        projects.find((p) => p.name.toLowerCase().includes(w));
      items = items.filter((i) => match && i.project === match.id);
    }
    if (x.due_from) items = items.filter((i) => i.due && i.due >= x.due_from);
    if (x.due_to) items = items.filter((i) => i.due && i.due <= x.due_to);
    items.sort((a, b) => (a.due || '9999-99-99').localeCompare(b.due || '9999-99-99') || (a.time || '').localeCompare(b.time || ''));
    const shown = items.slice(0, 60).map((i) => describe(i, projects));
    return { content: cap({ count: items.length, items: shown }), isError: false, label: 'Checked your list', changed: false };
  }

  if (name === 'search_finished_items') {
    let projectId = '';
    if (x.project) {
      const w = String(x.project).toLowerCase();
      const match = projects.find((p) => [p.id, p.job, p.name].some((v) => v && String(v).toLowerCase() === w)) ||
        projects.find((p) => p.name.toLowerCase().includes(w));
      if (!match) return fail(`No project matches "${x.project}".`);
      projectId = match.id;
    }
    const limit = Math.min(Math.max(parseInt(x.limit, 10) || 20, 1), 40);
    const { items, more } = await searchClosed(store, username, {
      view: x.status === 'deleted' ? 'deleted' : 'done', q: x.query, project: projectId, kind: x.kind,
      from: x.finished_from, to: x.finished_to, limit, offset: x.skip, zone: 'America/New_York',
    });
    // Whole items only: if the page is too long for one tool result, drop items from the end (the person can read on with skip)
    // rather than letting the text be cut in the middle of one.
    const rows = items.map((i) => { const d = describe(i, projects); if (d.notes && d.notes.length > 300) d.notes = `${d.notes.slice(0, 300)}…`; return d; });
    const skip = Math.max(parseInt(x.skip, 10) || 0, 0);
    const pack = (n) => JSON.stringify({ count: n, more_available: more || n < rows.length, ...(more || n < rows.length ? { next_skip: skip + n } : {}), items: rows.slice(0, n) });
    let n = rows.length;
    while (n > 1 && pack(n).length > MAX_TOOL_RESULT_CHARS) n -= 1;
    return { content: pack(n), isError: false, label: 'Searched your finished tasks', changed: false };
  }

  if (name === 'add_item' && x.assign_to) {
    if (x.repeat) return fail('A task given to someone else cannot repeat.');
    if (x.follows) return fail('A task given to someone else cannot follow one of this person\'s own tasks.');
    const { item, person, error } = await assignNew(store, username, {
      to: x.assign_to, kind: x.kind, title: x.title, due: x.due_date ?? '', time: x.time ?? '', project: x.project ?? '', notes: x.notes ?? '', createdBy: 'assistant',
    }, projects);
    if (error) return fail(error);
    const when = item.due ? ` · ${item.due}${item.time ? ` ${formatTime(item.time)}` : ''}` : '';
    return {
      content: cap({ saved: { ...describe(item, projects), assigned_to: person.username, note: 'It is on their list the next time they open the Hub.' } }),
      isError: false, label: `Gave to ${person.username}: ${item.title}${when}`, changed: true,
    };
  }

  if (name === 'add_item' && x.repeat) {
    if (x.kind !== 'task') return fail('Only a task can repeat. Use kind "task".');
    if (x.due_date) return fail('A repeating task is dated by its repeat. Leave due_date out.');
    if (x.follows) return fail('A repeating task cannot also follow another task.');
    const { repeat, error } = await addRepeat(store, username, {
      title: x.title, project: x.project ?? '', createdBy: 'assistant',
      repeat: { type: x.repeat.frequency ?? x.repeat.type, day: x.repeat.day },
    }, projects, today);
    if (error) return fail(error);
    await materialize(store, username, today);
    const words = describeRule(repeat.rule);
    const first = nextOn(repeat.rule, today);
    return {
      content: cap({ saved: { title: repeat.title, repeating: words, first_task_on: first, on_the_list_today: occursOn(repeat.rule, today) } }),
      isError: false, label: `Added repeating task: ${repeat.title} · ${words}`, changed: true,
    };
  }

  if (name === 'add_item') {
    const { item, error } = await addItem(store, username, {
      kind: x.kind, title: x.title, due: x.due_date ?? '', time: x.time ?? '', project: x.project ?? '', notes: x.notes ?? '', createdBy: 'assistant',
      parentId: x.follows,
    }, projects);
    if (error) return fail(error);
    const when = item.due ? ` · ${item.due}${item.time ? ` ${formatTime(item.time)}` : ''}` : '';
    const label = item.parentId ? `Added next step: ${item.title}${when}` : `Added ${item.kind}: ${item.title}${when}`;
    return { content: cap({ saved: describe(item, projects) }), isError: false, label, changed: true };
  }

  if (name === 'update_item') {
    if (!x.id) return fail('id is required');
    const fields = {};
    if (x.title !== undefined) fields.title = x.title;
    if (x.due_date !== undefined) fields.due = x.due_date;
    if (x.time !== undefined) fields.time = x.time;
    if (x.project !== undefined) fields.project = x.project;
    if (x.notes !== undefined) fields.notes = x.notes;
    if (x.status !== undefined) fields.status = x.status;
    const { item, error } = await changeItem(store, username, String(x.id), fields, projects);
    if (error) return fail(error);
    const verb = x.status === 'done' ? 'Completed' : 'Updated';
    return { content: cap({ saved: describe(item, projects) }), isError: false, label: `${verb}: ${item.title}`, changed: true };
  }

  if (name === 'delete_item') {
    if (!x.id) return fail('id is required');
    const { item, error } = await removeItem(store, username, String(x.id));
    if (error) return fail(error);
    return { content: cap({ deleted: describe(item, projects) }), isError: false, label: `Deleted: ${item.title}`, changed: true };
  }

  if (name === 'hand_off_item') {
    if (!x.id) return fail('id is required');
    const { item, person, sentBack, error } = await handOff(store, username, String(x.id), x.to);
    if (error) return fail(error);
    return {
      content: cap({ handed_off: { title: item.title, to: person.username, sent_back: sentBack } }),
      isError: false, label: `${sentBack ? 'Sent back to' : 'Gave to'} ${person.username}: ${item.title}`, changed: true,
    };
  }

  if (name === 'list_assigned') {
    const entries = await trackAssigned(store, username);
    const shown = entries.slice(0, 40).map((e) => ({
      id: e.id, title: e.title, assigned_to: e.to, status: e.pending ? 'not opened yet' : e.status,
      ...(e.due ? { due: e.due } : {}), ...(e.completedAt ? { done_on: e.completedAt.slice(0, 10) } : {}), ...(e.notes ? { notes: e.notes } : {}),
    }));
    return { content: cap({ count: entries.length, items: shown }), isError: false, label: 'Checked tasks you gave to others', changed: false };
  }

  if (name === 'search_documents') {
    const query = String(x.query || '').trim();
    if (!query) return fail('query is required');
    const found = await searchDocuments(store, username, query);
    return { content: cap(found), isError: false, label: 'Searched your documents', changed: false };
  }

  if (name === 'list_documents') {
    const found = await listDocuments(store, username, String(x.query || ''));
    return { content: cap(found), isError: false, label: 'Listed your documents', changed: false };
  }

  if (name === 'search_chats') {
    const query = String(x.query || '').trim();
    if (!query) return fail('query is required');
    const hits = searchChats(await loadChats(store, username), query);
    return { content: cap({ count: hits.length, results: hits }), isError: false, label: 'Searched your chats', changed: false };
  }

  return fail(`Unknown tool "${name}"`);
}

// ---- Saved chats -----------------------------------------------------------------------

export const chatsKey = (username) => `chats:${String(username).toLowerCase()}`;

export async function loadChats(store, username) {
  const list = await store.get(chatsKey(username), { type: 'json' });
  return Array.isArray(list) ? list : [];
}

export function saveChats(store, username, chats) {
  const sorted = [...chats].sort((a, b) => String(b.updatedAt).localeCompare(String(a.updatedAt))).slice(0, MAX_STORED_CHATS);
  return store.setJSON(chatsKey(username), sorted);
}

export function newChat(source = 'hub', title = 'New chat') {
  const now = new Date().toISOString();
  return { id: crypto.randomUUID(), title, source, createdAt: now, updatedAt: now, messages: [] };
}

// Keeps only what the model API accepts on the way in.
export function cleanBlocks(content) {
  const out = [];
  for (const b of Array.isArray(content) ? content : []) {
    if (b && b.type === 'text' && typeof b.text === 'string' && b.text.trim()) out.push({ type: 'text', text: b.text });
    else if (b && b.type === 'tool_use' && b.id && b.name) out.push({ type: 'tool_use', id: b.id, name: b.name, input: b.input && typeof b.input === 'object' ? b.input : {} });
  }
  return out;
}

const isPlainUser = (m) => m.role === 'user' && (typeof m.content === 'string' || (Array.isArray(m.content) && m.content.every((b) => b.type === 'text')));

// The last stretch of the chat in the exact shape the model API expects. It always starts on
// a plain message from the person, so a tool call is never separated from its result.
export function toModelMessages(messages) {
  let start = Math.max(0, messages.length - MAX_MODEL_MESSAGES);
  while (start < messages.length && !isPlainUser(messages[start])) start += 1;
  if (start >= messages.length) {
    const lastPlain = [...messages].reverse().findIndex(isPlainUser);
    start = lastPlain === -1 ? 0 : messages.length - 1 - lastPlain;
  }
  return messages.slice(start).map((m) => ({ role: m.role, content: m.content }));
}

export function trimStored(messages) {
  if (messages.length <= MAX_STORED_MESSAGES) return messages;
  let start = messages.length - MAX_STORED_MESSAGES;
  while (start < messages.length && !isPlainUser(messages[start])) start += 1;
  return messages.slice(start);
}

export const textOf = (m) => {
  if (typeof m.content === 'string') return m.content;
  return (Array.isArray(m.content) ? m.content : []).filter((b) => b.type === 'text').map((b) => b.text).join('\n\n');
};

export function displayChat(chat, { withMessages = true } = {}) {
  const base = {
    id: chat.id, title: chat.title, source: chat.source || 'hub', updatedAt: chat.updatedAt,
    readOnly: (chat.source || 'hub') !== 'hub',
  };
  if (!withMessages) return { ...base, count: chat.messages.length };
  const messages = [];
  for (const m of chat.messages) {
    if (m.role === 'user') {
      if (Array.isArray(m.content) && m.content.some((b) => b.type === 'tool_result')) continue;
      messages.push({ role: 'user', text: textOf(m), at: m.at });
    } else {
      const text = textOf(m);
      const actions = Array.isArray(m.actions) ? m.actions : [];
      if (text || actions.length) messages.push({ role: 'assistant', text, at: m.at, actions });
    }
  }
  return { ...base, messages };
}

export function searchChats(chats, query) {
  const words = query.toLowerCase().split(/\s+/).filter((w) => w.length >= 2);
  if (!words.length) return [];
  const hits = [];
  for (const chat of chats) {
    for (const m of chat.messages) {
      const text = textOf(m);
      if (!text) continue;
      const low = text.toLowerCase();
      const score = words.filter((w) => low.includes(w)).length;
      if (!score) continue;
      const at = low.indexOf(words.find((w) => low.includes(w)));
      const from = Math.max(0, at - 80);
      hits.push({
        score, when: m.at || chat.updatedAt,
        result: {
          chat: chat.title, from: chat.source === 'hub' ? 'Hub chat' : `Chat from ${chat.source}`, date: String(m.at || chat.updatedAt).slice(0, 10),
          who: m.role === 'user' ? 'person' : 'assistant', snippet: `${from > 0 ? '…' : ''}${text.slice(from, from + 260)}${from + 260 < text.length ? '…' : ''}`,
        },
      });
    }
  }
  hits.sort((a, b) => b.score - a.score || String(b.when).localeCompare(String(a.when)));
  return hits.slice(0, 6).map((h) => h.result);
}

// ---- Daily message limit ---------------------------------------------------------------

export async function countMessage(store, username) {
  const key = `chat-usage:${String(username).toLowerCase()}`;
  const today = newYorkToday();
  const saved = await store.get(key, { type: 'json' });
  const count = saved && saved.date === today ? saved.count : 0;
  const { dailyLimit } = chatSettings();
  if (count >= dailyLimit) return { allowed: false, limit: dailyLimit };
  await store.setJSON(key, { date: today, count: count + 1 });
  return { allowed: true, limit: dailyLimit, used: count + 1 };
}

// ---- The model API ---------------------------------------------------------------------

export async function callModel({ system, messages, tools, noTools = false, maxTokens = 800 }) {
  const { model } = chatSettings();
  const base = (process.env.ANTHROPIC_BASE_URL || 'https://api.anthropic.com').replace(/\/+$/, '');
  const body = { model, max_tokens: maxTokens, system, messages };
  if (tools && tools.length) {
    body.tools = tools;
    if (noTools) body.tool_choice = { type: 'none' };
  }
  const key = process.env.ANTHROPIC_API_KEY || '';
  const common = {
    'content-type': 'application/json',
    'anthropic-version': process.env.ANTHROPIC_VERSION || '2026-10-21',
    ...(process.env.ANTHROPIC_WORKSPACE_ID ? { 'anthropic-workspace-id': process.env.ANTHROPIC_WORKSPACE_ID } : {}),
  };
  // Anthropic's current documentation puts the key in an Authorization: Bearer header and keeps
  // x-api-key as an older alternative. Try the documented way first; if the key is refused,
  // try the older way once before reporting a bad key.
  const send = (auth) => fetch(`${base}/v1/messages`, { method: 'POST', headers: { ...common, ...auth }, body: JSON.stringify(body) });
  let res;
  try {
    res = await send({ authorization: `Bearer ${key}` });
    if (res.status === 401) res = await send({ 'x-api-key': key });
  } catch (err) {
    return { ok: false, status: 0, message: `Could not reach the model service: ${err.message}` };
  }
  let data = null;
  try { data = await res.json(); } catch { /* not JSON */ }
  if (!res.ok) {
    const detail = data?.error?.message || `status ${res.status}`;
    return { ok: false, status: res.status, message: detail };
  }
  return { ok: true, data };
}

// Turns a model error into a sentence for the person, and the HTTP status to answer with.
export function explainModelError(status, message) {
  if (status === 401 || status === 403) return { http: 502, message: 'Anthropic rejected the API key. In Netlify, check that ANTHROPIC_API_KEY holds a valid key, then redeploy.' };
  if (status === 404) return { http: 502, message: `Anthropic did not recognize the model name (${chatSettings().model}). Set CHAT_MODEL in Netlify to a current model name, or remove it to use the default.` };
  if (status === 429) return { http: 429, message: 'Anthropic is rate limiting this key right now. Wait a moment and try again.' };
  if (status === 529 || status >= 500) return { http: 502, message: 'The model service is busy or down. Try again in a minute.' };
  if (status === 0) return { http: 502, message };
  return { http: 502, message: `The model service refused the request: ${message}` };
}
