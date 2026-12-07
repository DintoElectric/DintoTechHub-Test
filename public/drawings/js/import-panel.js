// The one-time copy of the old Drawing Viewer site's projects and drawings into the Hub. Admins only.
// The server does the copying a few seconds at a time; this page keeps asking until it says done.
import { api } from "./auth.js";
import { esc } from "./ui.js";

const mb = (n) => `${(n / (1024 * 1024)).toFixed(1)} MB`;

export async function mountImportPanel(el, user) {
  if (!el) return;
  let status;
  try { status = await api("import-status"); } catch { return; }
  let running = false;

  const draw = (msg = "") => {
    const s = status.state;
    let body;
    if (!status.configured) {
      body = `<p class="muted">To bring over projects and drawings from the old Drawing Viewer site, add two settings to the Tech Hub site on Netlify (the old site's ID and a personal access token), then reload this page. The steps are in docs/DRAWINGS.md.</p>`;
    } else if (s && s.done) {
      const bad = (s.failed || []).length;
      body = `<p>Finished ${esc(new Date(s.finishedAt).toLocaleString("en-US"))}. Copied ${s.copied} files (${mb(s.bytes || 0)}), skipped ${s.skipped} the Hub already had${s.projectsAdded ? `, added ${s.projectsAdded} project${s.projectsAdded === 1 ? "" : "s"}` : ""}.</p>
        ${bad ? `<p class="imp-err">${bad} file${bad === 1 ? "" : "s"} could not be copied: ${esc(s.failed.slice(0, 3).map((f) => `${f.key} (${f.error})`).join("; "))}${bad > 3 ? "..." : ""}. Run it again to retry.</p>` : ""}
        <button class="btn btn-secondary" id="impRun" style="min-height:36px"><i class="ph ph-arrow-clockwise"></i>Run again</button>`;
    } else if (s) {
      body = `<p>${running ? "Copying..." : "Stopped part way."} ${s.cursor} of ${s.total} files done.</p>
        <div class="imp-bar"><div style="width:${s.total ? Math.round((s.cursor / s.total) * 100) : 0}%"></div></div>
        <button class="btn btn-primary" id="impRun" style="min-height:36px" ${running ? "disabled" : ""}><i class="ph ph-play"></i>Continue</button>`;
    } else {
      body = `<p class="muted">Copies every project, current drawing and earlier revision from the old site. Nothing already in the Hub is overwritten, and the old site is not changed. Saved comparisons stay on the old site.</p>
        <button class="btn btn-primary" id="impRun" style="min-height:36px"><i class="ph ph-download-simple"></i>Start import</button>`;
    }
    el.innerHTML = `<section class="imp"><h3>Import from the old Drawing Viewer</h3>${body}${msg ? `<p class="imp-err">${esc(msg)}</p>` : ""}</section>`;
    document.getElementById("impRun")?.addEventListener("click", () => run(s && s.done));
  };

  async function run(restart) {
    running = true;
    let msg = "";
    try {
      status.state = await api("import-step", { method: "POST", body: { restart: !!restart } });
      draw();
      while (!status.state.done) {
        status.state = await api("import-step", { method: "POST", body: {} });
        draw();
      }
    } catch (e) { msg = e.message; }
    running = false;
    draw(msg);
  }

  draw();
}
