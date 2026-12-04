// Activity widget for the Tech Hub: what the other Dinto apps (Spec Deep Search first) have been doing.
// Self-contained: it loads its own stylesheet (activity.css), puts a widget at the top of the sidebar
// (or inside an element with id="activityMount", if you add one), and shows itself only to people the
// feed is open to. Add ONE line to index.html, before </body>:   <script src="activity.js" defer></script>
(() => {
  const API = '/api/feed';
  const POLL_MS = 60_000;
  const WIDGET_ITEMS = 6;
  const PAGE = 20;
  const KINDS = [['', 'All'], ['ask', 'Questions'], ['review', 'RFIs & submittals'], ['docs', 'Documents'], ['standards', 'Standards']];

  // ---- its stylesheet -------------------------------------------------------------------------------
  const here = (document.currentScript && document.currentScript.src) || '';
  const cssHref = here ? here.replace(/activity\.js(\?.*)?$/, 'activity.css$1') : 'activity.css';
  if (!document.querySelector('link[data-activity-css]')) {
    const link = document.createElement('link');
    link.rel = 'stylesheet';
    link.href = cssHref;
    link.dataset.activityCss = '1';
    document.head.appendChild(link);
  }

  // ---- helpers --------------------------------------------------------------------------------------
  const esc = (v) => String(v == null ? '' : v).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const plural = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;
  function ago(iso) {
    const t = Date.parse(iso);
    if (!Number.isFinite(t)) return '';
    const s = Math.max(0, (Date.now() - t) / 1000);
    if (s < 45) return 'just now';
    const m = Math.round(s / 60);
    if (m < 60) return `${m} min ago`;
    const h = Math.round(m / 60);
    if (h < 24) return `${h} hr ago`;
    const d = Math.round(h / 24);
    if (d < 7) return `${d} day${d === 1 ? '' : 's'} ago`;
    const when = new Date(t);
    return when.toLocaleDateString('en-US', { month: 'short', day: 'numeric', ...(when.getFullYear() === new Date().getFullYear() ? {} : { year: 'numeric' }) });
  }
  const stamp = (iso) => { const t = Date.parse(iso); return Number.isFinite(t) ? new Date(t).toLocaleString('en-US', { dateStyle: 'medium', timeStyle: 'short' }) : ''; };

  async function request(qs) {
    const res = await fetch(`${API}${qs}`, { credentials: 'same-origin' });
    const data = await res.json().catch(() => ({}));
    return { status: res.status, data };
  }

  const metaLine = (it) => [it.actor, it.project, it.appLabel].filter(Boolean).map(esc).join(' · ');
  const statusLine = (status) => {
    const apps = (status && status.apps) || [];
    if (!apps.length) return 'Nothing received yet. See ACTIVITY_FEED.md to connect an app.';
    return apps.map((a) => `${esc(a.appLabel)} · last heard ${esc(ago(a.lastReceivedAt))}`).join(' — ');
  };

  // ---- the sidebar widget ---------------------------------------------------------------------------
  const widget = document.createElement('div');
  widget.className = 'side-widget activity-widget';
  widget.id = 'activityWidget';
  widget.hidden = true;
  widget.innerHTML = `
    <div class="activity-head">
      <h3>Activity</h3>
      <button type="button" class="btn btn-ghost activity-all" data-act="open">See all</button>
    </div>
    <p class="activity-status text-muted" data-role="status"></p>
    <div class="activity-list" data-role="list"></div>`;
  const wList = widget.querySelector('[data-role="list"]');
  const wStatus = widget.querySelector('[data-role="status"]');

  function mount() {
    const spot = document.getElementById('activityMount');
    const side = document.getElementById('sidebarContent');
    const host = spot || side || document.getElementById('hubView') || document.body;
    if (spot) spot.appendChild(widget);
    else if (side) side.prepend(widget);
    else host.appendChild(widget);
  }

  function itemHtml(it) {
    return `<button type="button" class="activity-item${it.attention ? ' attention' : ''}" data-hash="${esc(it.hash)}">
      <span class="activity-item-top"><span class="tag tag-accent">${esc(it.label)}</span><span class="activity-when" title="${esc(stamp(it.occurredAt))}">${esc(ago(it.occurredAt))}</span></span>
      <span class="activity-title">${esc(it.title || '(no title)')}</span>
      <span class="activity-meta">${metaLine(it)}</span>
      ${it.note ? `<span class="activity-note">${esc(it.note)}</span>` : ''}
    </button>`;
  }

  function renderWidget(data) {
    const items = (data.items || []).slice(0, WIDGET_ITEMS);
    wStatus.innerHTML = statusLine(data.status);
    wList.innerHTML = items.length ? items.map(itemHtml).join('') : '<p class="text-muted">No activity yet.</p>';
    widget.hidden = false;
  }

  widget.addEventListener('click', (e) => {
    const open = e.target.closest('[data-act="open"]');
    const item = e.target.closest('.activity-item');
    if (open) openPanel('');
    else if (item) openPanel(item.dataset.hash);
  });

  // ---- the full list --------------------------------------------------------------------------------
  const overlay = document.createElement('div');
  overlay.className = 'activity-overlay';
  overlay.hidden = true;
  overlay.setAttribute('role', 'dialog');
  overlay.setAttribute('aria-modal', 'true');
  overlay.setAttribute('aria-label', 'Activity');
  overlay.innerHTML = `
    <div class="activity-backdrop" data-act="close"></div>
    <div class="activity-panel">
      <div class="activity-panel-head">
        <h2>Activity</h2>
        <span class="activity-status text-muted" data-role="pstatus"></span>
        <button type="button" class="btn btn-ghost" data-act="refresh">Refresh</button>
        <button type="button" class="btn btn-ghost btn-icon" data-act="close" aria-label="Close activity">
          <svg width="16" height="16" viewBox="0 0 256 256" fill="currentColor"><path d="M205.7 194.3a8 8 0 0 1-11.4 11.4L128 139.3l-66.3 66.4a8 8 0 0 1-11.4-11.4l66.4-66.3-66.4-66.3a8 8 0 0 1 11.4-11.4l66.3 66.4 66.3-66.4a8 8 0 0 1 11.4 11.4L139.3 128Z"></path></svg>
        </button>
      </div>
      <div class="activity-tools">
        <div class="activity-chips" role="group" aria-label="Filter">${KINDS.map(([k, l]) => `<button type="button" class="activity-chip" data-kind="${k}" aria-pressed="${k === '' ? 'true' : 'false'}">${esc(l)}</button>`).join('')}</div>
        <input class="input input-sm activity-search" type="search" placeholder="Search activity…" aria-label="Search activity" maxlength="80">
      </div>
      <div class="activity-rows" data-role="rows" aria-live="polite"></div>
      <div class="activity-foot"><button type="button" class="btn btn-ghost" data-act="more" hidden>Show more</button></div>
    </div>`;
  const pStatus = overlay.querySelector('[data-role="pstatus"]');
  const rowsEl = overlay.querySelector('[data-role="rows"]');
  const moreBtn = overlay.querySelector('[data-act="more"]');
  const searchEl = overlay.querySelector('.activity-search');
  const panel = { kind: '', q: '', cursor: '', loading: false, token: 0, returnTo: null, pendingOpen: '' };

  function rowHtml(it) {
    return `<div class="activity-row${it.attention ? ' attention' : ''}" data-hash="${esc(it.hash)}">
      <button type="button" class="activity-row-head" aria-expanded="false">
        <span class="tag tag-accent">${esc(it.label)}</span>
        <span class="activity-row-main"><span class="activity-title">${esc(it.title || '(no title)')}</span><span class="activity-meta">${metaLine(it)}</span>${it.note ? `<span class="activity-note">${esc(it.note)}</span>` : ''}</span>
        <span class="activity-when" title="${esc(stamp(it.occurredAt))}">${esc(ago(it.occurredAt))}</span>
      </button>
      <div class="activity-detail" hidden></div>
    </div>`;
  }

  async function loadPanel(append) {
    if (panel.loading) return;
    panel.loading = true;
    const mine = ++panel.token;
    moreBtn.disabled = true;
    if (!append) { panel.cursor = ''; rowsEl.innerHTML = '<p class="text-muted activity-empty">Loading…</p>'; }
    const qs = new URLSearchParams({ limit: String(PAGE) });
    if (panel.kind) qs.set('kind', panel.kind);
    if (panel.q) qs.set('q', panel.q);
    if (append && panel.cursor) qs.set('cursor', panel.cursor);
    try {
      const { status, data } = await request(`?${qs}`);
      if (mine !== panel.token) return;
      if (status === 401 || status === 403) { closePanel(); widget.hidden = true; return; }
      if (status !== 200) throw new Error(data.error || 'Could not load activity.');
      if (!append) rowsEl.innerHTML = '';
      if (data.status) pStatus.innerHTML = statusLine(data.status);
      const items = data.items || [];
      if (!items.length && !append) {
        rowsEl.innerHTML = `<p class="text-muted activity-empty">${data.nextCursor ? 'No matches in the newest events.' : panel.kind || panel.q ? 'Nothing matches.' : 'No activity yet.'}</p>`;
      } else {
        rowsEl.querySelectorAll('.activity-empty').forEach((n) => n.remove());
        rowsEl.insertAdjacentHTML('beforeend', items.map(rowHtml).join(''));
      }
      panel.cursor = data.nextCursor || '';
      moreBtn.hidden = !panel.cursor;
      moreBtn.textContent = panel.kind || panel.q ? (items.length ? 'Show more' : 'Search older activity') : 'Show more';
      if (panel.pendingOpen) {
        const row = rowsEl.querySelector(`.activity-row[data-hash="${CSS.escape(panel.pendingOpen)}"]`);
        panel.pendingOpen = '';
        if (row) { toggleRow(row, true); row.scrollIntoView({ block: 'nearest' }); }
      }
    } catch (err) {
      if (mine !== panel.token) return;
      if (!append) rowsEl.innerHTML = '';
      rowsEl.insertAdjacentHTML('beforeend', `<p class="form-error">${esc(err.message)}</p>`);
    } finally {
      if (mine === panel.token) { panel.loading = false; moreBtn.disabled = false; }
      else panel.loading = false;
    }
  }

  // ---- one event in full ----------------------------------------------------------------------------
  const textBlock = (label, value) => (value ? `<div class="activity-block"><h4>${esc(label)}</h4><p class="activity-text">${esc(value)}</p></div>` : '');
  const fields = (pairs) => {
    const rows = pairs.filter(([, v]) => v !== '' && v != null && v !== false);
    return rows.length ? `<dl class="activity-fields">${rows.map(([k, v]) => `<dt>${esc(k)}</dt><dd>${esc(v)}</dd>`).join('')}</dl>` : '';
  };
  const humanKey = (k) => k.replace(/([a-z])([A-Z])/g, '$1 $2').replace(/[_-]+/g, ' ').replace(/^./, (c) => c.toUpperCase());

  function detailHtml(ev) {
    const d = ev.data || {};
    const who = (ev.actor && (ev.actor.name || ev.actor.username)) || '';
    let body = '';
    if (ev.event === 'history.created' || ev.event === 'history.updated') {
      body += textBlock('Question', d.question);
      body += textBlock('Answer', d.answer);
      body += textBlock('Outcome', [d.outcomeStatus, d.outcome].filter(Boolean).join(' — ') + (d.outcomeBy ? ` (${d.outcomeBy})` : ''));
      const sections = Array.isArray(d.sections) ? d.sections.filter(Boolean) : [];
      body += fields([
        ['Sections', sections.join(', ')],
        ['Passages cited', Array.isArray(d.sources) && d.sources.length ? String(d.sources.length) : ''],
      ]);
    } else if (ev.event === 'document.created') {
      body += fields([
        ['Title', d.title], ['Section', d.section], ['File', d.filename],
        ['Pages', d.pages ? `${d.pages}${d.ocrPages ? ` (${d.ocrPages} read by OCR)` : ''}` : ''],
        ['Type', d.kind], ['Document date', d.docDate], ['Uploaded by', d.ownerName || who],
      ]);
    } else if (ev.event === 'standard.update_detected') {
      body += textBlock('What changed', d.summary);
      const list = (Array.isArray(d.findings) ? d.findings : []).slice(0, 40);
      if (list.length) body += `<div class="activity-block"><h4>${plural(list.length, 'file')}</h4><ul class="activity-findings">${list.map((f) => `<li><strong>${esc(f.kind || '')}</strong> ${esc(f.name || '')}${f.detail ? ` <span class="text-muted">— ${esc(f.detail)}</span>` : ''}</li>`).join('')}</ul></div>`;
    } else {
      const pairs = Object.entries(d).filter(([, v]) => ['string', 'number', 'boolean'].includes(typeof v) && String(v).length <= 400).slice(0, 14).map(([k, v]) => [humanKey(k), String(v)]);
      body += fields(pairs);
      if (!pairs.length) body += '<p class="text-muted">No further detail was sent with this event.</p>';
    }
    if (ev.dataDropped) body += '<p class="text-muted">The full detail was too large to keep.</p>';
    const foot = [who && `By ${who}`, ev.project && ev.project.name, `Happened ${stamp(ev.occurredAt)}`, `Received ${stamp(ev.receivedAt)} from ${ev.appLabel || ev.app}`].filter(Boolean).map(esc).join(' · ');
    return `${body}<p class="activity-foot-line text-muted">${foot}</p>`;
  }

  async function toggleRow(row, open) {
    const head = row.querySelector('.activity-row-head');
    const box = row.querySelector('.activity-detail');
    const want = open == null ? head.getAttribute('aria-expanded') !== 'true' : open;
    head.setAttribute('aria-expanded', String(want));
    box.hidden = !want;
    if (!want || box.dataset.loaded) return;
    box.innerHTML = '<p class="text-muted">Loading…</p>';
    try {
      const { status, data } = await request(`?hash=${encodeURIComponent(row.dataset.hash)}`);
      if (status !== 200) throw new Error(data.error || 'Could not load this event.');
      box.innerHTML = detailHtml(data.event);
      box.dataset.loaded = '1';
    } catch (err) {
      box.innerHTML = `<p class="form-error">${esc(err.message)}</p>`;
    }
  }

  // ---- panel open / close and its controls ----------------------------------------------------------
  function openPanel(hash) {
    panel.returnTo = document.activeElement;
    panel.pendingOpen = hash || '';
    panel.kind = '';
    panel.q = '';
    searchEl.value = '';
    overlay.querySelectorAll('.activity-chip').forEach((c) => c.setAttribute('aria-pressed', String(c.dataset.kind === '')));
    if (!overlay.isConnected) document.body.appendChild(overlay);
    overlay.hidden = false;
    document.body.classList.add('activity-open');
    pStatus.innerHTML = '';
    loadPanel(false);
    overlay.querySelector('[data-act="close"].btn').focus();
  }
  function closePanel() {
    if (overlay.hidden) return;
    overlay.hidden = true;
    document.body.classList.remove('activity-open');
    if (panel.returnTo && panel.returnTo.focus && panel.returnTo.isConnected) panel.returnTo.focus();
    panel.returnTo = null;
  }

  overlay.addEventListener('click', (e) => {
    const act = e.target.closest('[data-act]');
    const chip = e.target.closest('.activity-chip');
    const head = e.target.closest('.activity-row-head');
    if (act && act.dataset.act === 'close') closePanel();
    else if (act && act.dataset.act === 'refresh') { loadPanel(false); refresh(); }
    else if (act && act.dataset.act === 'more') loadPanel(true);
    else if (chip) {
      panel.kind = chip.dataset.kind;
      overlay.querySelectorAll('.activity-chip').forEach((c) => c.setAttribute('aria-pressed', String(c === chip)));
      loadPanel(false);
    } else if (head) toggleRow(head.closest('.activity-row'));
  });
  let searchTimer = null;
  searchEl.addEventListener('input', () => {
    clearTimeout(searchTimer);
    searchTimer = setTimeout(() => { panel.q = searchEl.value.trim(); panel.token++; panel.loading = false; loadPanel(false); }, 250);
  });
  document.addEventListener('keydown', (e) => {
    if (overlay.hidden) return;
    if (e.key === 'Escape') { e.preventDefault(); closePanel(); return; }
    if (e.key !== 'Tab') return;
    const focusable = [...overlay.querySelectorAll('button:not([disabled]):not([hidden]), input, [href]')].filter((n) => n.offsetParent !== null);
    if (!focusable.length) return;
    const first = focusable[0];
    const last = focusable[focusable.length - 1];
    if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
    else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
  });

  // ---- keeping the widget current -------------------------------------------------------------------
  let busy = false;
  let timer = null;
  async function refresh() {
    const hub = document.getElementById('hubView');
    if (hub && hub.hidden) { widget.hidden = true; closePanel(); return; } // signed out, or on the sign-in page
    if (busy) return;
    busy = true;
    try {
      const { status, data } = await request(`?limit=${WIDGET_ITEMS}`);
      if (status === 200) renderWidget(data);
      else if (status === 401 || status === 403) { widget.hidden = true; closePanel(); }
      else if (!widget.hidden) wStatus.textContent = 'Activity could not be loaded just now.';
    } catch {
      /* offline: leave what is on screen */
    } finally {
      busy = false;
    }
  }
  const soon = () => { clearTimeout(timer); timer = setTimeout(refresh, 200); };

  function start() {
    mount();
    refresh();
    // The Hub signs people in and out without reloading the page, so watch for that.
    const hub = document.getElementById('hubView');
    const auth = document.getElementById('authArea');
    if (hub) new MutationObserver(soon).observe(hub, { attributes: true, attributeFilter: ['hidden'] });
    if (auth) new MutationObserver(soon).observe(auth, { childList: true });
    setInterval(() => { if (!document.hidden && !widget.hidden) refresh(); }, POLL_MS);
    document.addEventListener('visibilitychange', () => { if (!document.hidden) refresh(); });
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start);
  else start();
})();
