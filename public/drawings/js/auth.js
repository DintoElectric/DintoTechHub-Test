// auth.js - the Drawings pages use the Tech Hub sign-in. There is no separate login here: the Hub's
// session cookie is sent with every request because the pages are served by the same site.
//
//   requireLogin(then)  asks the server who you are. Signed in and allowed: runs `then(user)` once.
//                       Not signed in: goes to the Hub sign-in page and comes back here afterward.
//                       Signed in but not allowed to use Drawings: shows a plain message.
//   api(path, opts)     JSON call to /api/m/drawings/<path>
//   apiBlob(path)       the same, returning raw bytes (one piece of a PDF)

export const BASE = "/api/m/drawings/";

export const embedded = document.documentElement.classList.contains("embedded");

let me = null;
export function currentUser() { return me; }

function here() { return location.pathname + location.search; }

function showGate(kind, message) {
  if (document.getElementById("authGate")) return;
  const gate = document.createElement("div");
  gate.id = "authGate";
  gate.className = "gate";
  const signIn = kind === "signin";
  const link = signIn
    ? `<a class="btn btn-primary" target="_top" href="/login?next=${encodeURIComponent(here())}" style="min-height:40px"><i class="ph ph-sign-in"></i>Sign in to the Tech Hub</a>`
    : `<a class="btn btn-secondary" target="_top" href="/tools" style="min-height:40px"><i class="ph ph-arrow-left"></i>Back to the Tech Hub</a>`;
  gate.innerHTML = `
    <div class="gate-card">
      <div class="gate-mark">D</div>
      <div class="gate-title">${signIn ? "Please sign in" : "Drawings is not available to you"}</div>
      <div class="gate-sub"></div>
      <div class="gate-actions">${link}</div>
    </div>`;
  gate.querySelector(".gate-sub").textContent = message;
  document.body.appendChild(gate);
}

// Not signed in. On its own page this goes straight to the Hub sign-in; inside the Hub frame the
// Hub itself would normally have asked already, so just offer the link.
function needSignIn() {
  if (!embedded) { location.replace(`/login?next=${encodeURIComponent(here())}`); return; }
  showGate("signin", "Your Tech Hub session has ended.");
}

async function fetchRaw(path, opts) {
  let res;
  try {
    res = await fetch(BASE + path, { credentials: "same-origin", ...opts });
  } catch {
    throw new Error("No connection. Check your signal and try again.");
  }
  if (res.status === 401) { needSignIn(); throw new Error("Please sign in."); }
  return res;
}

async function failure(res) {
  return (await res.json().catch(() => ({}))).error || `HTTP ${res.status}`;
}

export async function api(path, { method = "GET", body } = {}) {
  const res = await fetchRaw(path, {
    method,
    headers: body !== undefined ? { "Content-Type": "application/json" } : undefined,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  if (!res.ok) throw new Error(await failure(res));
  return res.json();
}

export async function apiBlob(path) {
  const res = await fetchRaw(path, {});
  if (!res.ok) throw new Error(await failure(res));
  return res.blob();
}

export async function requireLogin(then) {
  let res;
  try {
    res = await fetch(`${BASE}whoami`, { credentials: "same-origin" });
  } catch {
    showGate("blocked", "No connection. Check your signal and reload this page.");
    return;
  }
  if (res.status === 401) { needSignIn(); return; }
  if (res.status === 403) { showGate("blocked", await failure(res)); return; }
  if (!res.ok) { showGate("blocked", await failure(res)); return; }
  me = await res.json();
  document.getElementById("authGate")?.remove();
  then(me);
}

export async function logout() {
  try { await fetch("/api/logout", { method: "POST", credentials: "same-origin" }); } catch { /* go to the sign-in page anyway */ }
  location.href = "/login";
}
