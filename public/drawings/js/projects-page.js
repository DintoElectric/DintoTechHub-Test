import { requireLogin, api } from "./auth.js";
import { mountTopbarUser, fmtDate, toast, esc } from "./ui.js";
import { mountImportPanel } from "./import-panel.js";

let isAdmin = false;
const params = new URLSearchParams(location.search);
const hubProject = params.get("hubProject");

function renderProjects(projects) {
  const grid = document.getElementById("grid");
  const cards = projects.map((p) => `
    <a class="proj" href="./project.html?project=${encodeURIComponent(p.id)}">
      <div class="p-disc">${esc(p.discipline || "")}</div>
      <div class="p-name">${esc(p.name)}</div>
      <div class="p-meta">Created ${fmtDate((p.createdAt || "").slice(0, 10))}</div>
    </a>`).join("");

  const newCard = isAdmin
    ? `<div class="proj new" id="newProjectCard"><div><i class="ph ph-plus-circle"></i>New project</div></div>`
    : "";

  if (!projects.length && !isAdmin) {
    grid.innerHTML = `<div class="empty-state" style="grid-column:1/-1">
      <i class="ph ph-folder-open"></i>
      <div class="es-title">No projects yet</div>
      <div class="es-sub">Once the admin creates a project and uploads drawings, they'll show up here.</div>
    </div>`;
    return;
  }
  grid.innerHTML = cards + newCard;
  document.getElementById("newProjectCard")?.addEventListener("click", openNewProject);
}

function openNewProject() { document.getElementById("newProjectDlg").classList.remove("hidden"); document.getElementById("npName").focus(); }
function closeNewProject() { document.getElementById("newProjectDlg").classList.add("hidden"); }

async function createProject() {
  const name = document.getElementById("npName").value.trim();
  const discipline = document.getElementById("npDiscipline").value;
  if (!name) { document.getElementById("npName").focus(); return; }
  const btn = document.getElementById("npCreate");
  btn.disabled = true;
  try {
    const { project } = await api("create-project", { method: "POST", body: { name, discipline } });
    location.href = `./project.html?project=${encodeURIComponent(project.id)}`;
  } catch (e) {
    toast("Couldn't create project", e.message, true);
    btn.disabled = false;
  }
}

async function loadList() {
  try {
    const { projects } = await api("list-projects");
    renderProjects(projects);
    return projects;
  } catch (e) {
    document.getElementById("grid").innerHTML = `<div class="empty-state" style="grid-column:1/-1"><i class="ph ph-warning-circle"></i><div class="es-title">Couldn't load projects</div><div class="es-sub">${esc(e.message)}</div></div>`;
    return null;
  }
}

// Opened from a Hub project: go straight to that project's drawings. An admin's first visit makes the
// link (or an empty drawing set) on the spot; everyone else sees a short note above the full list.
async function openHubProject(projects) {
  const go = (p) => location.replace(`./project.html?project=${encodeURIComponent(p.id)}`);
  const linked = projects.find((p) => p.hubRef === hubProject);
  if (linked) { go(linked); return true; }
  if (isAdmin) {
    try {
      await api("sync-projects", { method: "POST", body: { hubProject } });
      const again = (await api("list-projects")).projects;
      const made = again.find((p) => p.hubRef === hubProject);
      if (made) { go(made); return true; }
    } catch (e) { toast("Couldn't link this project", e.message, true); }
  }
  const note = document.getElementById("hubNote");
  note.textContent = isAdmin
    ? "This Hub project has no drawing set yet. Create one below, or choose an existing project."
    : "No drawings have been added for this Hub project yet. All Drawings projects are listed below.";
  note.classList.remove("hidden");
  return false;
}

async function syncFromHub() {
  const btn = document.getElementById("syncBtn");
  btn.disabled = true;
  try {
    const r = await api("sync-projects", { method: "POST", body: {} });
    toast("Hub projects synced", `${r.added} new, ${r.linked} linked to existing projects.`);
    await loadList();
  } catch (e) {
    toast("Couldn't sync", e.message, true);
  } finally { btn.disabled = false; }
}

async function main(user) {
  const { admin } = await mountTopbarUser();
  isAdmin = admin;
  document.getElementById("page").style.display = "";
  document.getElementById("sub").textContent = admin
    ? "Create a project, then upload drawings into it."
    : "Projects you have access to.";
  document.getElementById("npClose").onclick = closeNewProject;
  document.getElementById("npCancel").onclick = closeNewProject;
  document.getElementById("npCreate").onclick = createProject;
  if (admin) {
    const sync = document.getElementById("syncBtn");
    sync.classList.remove("hidden");
    sync.onclick = syncFromHub;
  }

  const projects = await loadList();
  if (projects && hubProject && (await openHubProject(projects))) return;
  if (admin) mountImportPanel(document.getElementById("importPanel"), user);
}

requireLogin(main);
