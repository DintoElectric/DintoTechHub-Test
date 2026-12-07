// ui.js — small shared helpers used across pages.
import { currentUser, logout, api } from "./auth.js";

export function fmtDate(iso) {
  if (!iso) return "—";
  const d = new Date(iso + (iso && iso.length === 10 ? "T00:00:00" : ""));
  return isNaN(d) ? iso : d.toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" });
}
export function relTime(iso) {
  if (!iso) return "";
  const mins = Math.max(0, Math.round((Date.now() - new Date(iso).getTime()) / 60000));
  if (mins < 60) return `${mins} min ago`;
  const hrs = Math.round(mins / 60);
  return hrs < 24 ? `${hrs} hr ago` : fmtDate(iso.slice(0, 10));
}

// Fills the #topbarUser slot with the signed-in Hub username and a sign-out button, and returns
// { admin }. (Inside the Hub frame the slot is hidden: the Hub's own header already has both.)
export async function mountTopbarUser() {
  const slot = document.querySelector("#topbarUser");
  const u = currentUser() || (await api("whoami"));
  const admin = !!u.admin;
  if (slot) {
    const name = u.username || "";
    const initials = (name.slice(0, 2) || "?").toUpperCase();
    slot.innerHTML = `
      ${admin ? `<span class="tag tag-outline" style="font-size:10px;padding:2px 8px">Admin</span>` : ""}
      <div class="avatar" title="${esc(name)}">${esc(initials)}</div>
      <button class="btn btn-secondary" id="signOut" style="min-height:34px" title="Sign out" aria-label="Sign out"><i class="ph ph-sign-out"></i><span class="lbl">Sign out</span></button>`;
    document.getElementById("signOut").onclick = logout;
  }
  return { admin };
}

export function esc(s) {
  return String(s == null ? "" : s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
}

export function toast(title, body, isErr = false) {
  const t = document.createElement("div");
  t.className = "toast" + (isErr ? " err" : "");
  t.innerHTML = `<i class="${isErr ? "ph ph-warning-circle" : "ph-fill ph-check-circle"}" style="font-size:20px;color:${isErr ? "var(--hub-danger)" : "var(--color-accent-400)"}"></i>
    <div><div class="t-title"></div><div class="t-body"></div></div>`;
  t.querySelector(".t-title").textContent = title;
  t.querySelector(".t-body").textContent = body;
  document.body.appendChild(t);
  setTimeout(() => t.remove(), 5500);
}
