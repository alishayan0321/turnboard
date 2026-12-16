"use strict";
// One console for three desks. The page's <body data-kind="opd"> decides which
// queue it owns; everything else (call next, done, no-show, remove) is identical.
// That is the whole routing rule: a token belongs to the desk named on the body.

const KIND = document.body.dataset.kind;            // opd | pharmacy | library
const ROLE = document.body.dataset.role || "Desk";  // Doctor | Pharmacist | Librarian
const $ = (id) => document.getElementById(id);
const ago = (iso) => { const m = Math.floor((Date.now() - new Date(iso)) / 60000); return m < 1 ? "<1 min" : m + " min"; };
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));

let state = null;
let openRow = null;

function render(s) {
  state = s;
  $("count").textContent = s.counts.waiting;
  const c = s.called;
  $("code").textContent = c ? c.code : "—";
  $("code").classList.toggle("empty", !c);
  $("who").textContent = c ? c.name : "nobody called yet";
  $("meta").textContent = c
    ? "waited " + ago(c.createdAt) + " · called " + new Date(c.calledAt).toLocaleTimeString("en-GB", { hour12: false })
    : "";
  $("next").disabled = Boolean(c) || s.waiting.length === 0;
  $("done").disabled = !c;
  $("skip").disabled = !c;

  $("rows").innerHTML =
    `<div class="head"><span>Token</span><span>Patient</span><span style="text-align:right">Waited</span></div>` +
    (s.waiting.length
      ? s.waiting.map((t, i) => `<div class="row${openRow === t.id ? " open" : ""}" data-id="${t.id}">
          <span class="c mono">${esc(t.code)}</span>
          <span class="p">${esc(t.name)}<em>${esc(t.kindLabel)}</em></span>
          <span class="w mono">${ago(t.createdAt)}</span>
          <span class="acts">
            ${i === 0 ? `<button data-call>Call next (${esc(t.code)})</button>` : ""}
            <span class="confirm" data-del hidden>Delete ${esc(t.code)}? <button class="danger" data-del-confirm>Yes, remove</button><button data-del-cancel>Keep</button></span>
            <button class="danger" data-del-arm>Remove from queue</button>
          </span>
        </div>`).join("")
      : `<div class="row"><span class="c mono">—</span><span class="p">nobody waiting for ${esc(ROLE.toLowerCase())}</span><span class="w"></span></div>`);
}

async function refresh() {
  try {
    const res = await fetch("/api/state?kind=" + encodeURIComponent(KIND));
    if (res.ok) render(await res.json());
  } catch (_) { /* keep the last good frame */ }
}

async function act(path, method) {
  const res = await fetch(path, { method: method || "POST" });
  const data = await res.json().catch(() => ({}));
  const n = $("notice");
  n.textContent = res.ok ? "" : data.error || "request failed";
  n.classList.toggle("on", !res.ok);
  await refresh();
  return res.ok;
}

$("next").onclick = () => act("/api/call-next?kind=" + encodeURIComponent(KIND));
$("done").onclick = () => state && state.called && act("/api/tickets/" + state.called.id + "/done");
$("skip").onclick = () => state && state.called && act("/api/tickets/" + state.called.id + "/skip");

$("rows").addEventListener("click", async (e) => {
  const row = e.target.closest(".row");
  if (!row || !row.dataset.id) return;
  const id = row.dataset.id;
  if (e.target.matches("[data-del-arm]")) {
    row.querySelector("[data-del]").hidden = false;
    row.querySelector("[data-del-arm]").hidden = true;
    return;
  }
  if (e.target.matches("[data-del-cancel]")) {
    row.querySelector("[data-del]").hidden = true;
    row.querySelector("[data-del-arm]").hidden = false;
    return;
  }
  if (e.target.matches("[data-del-confirm]")) {
    await act("/api/tickets/" + id, "DELETE");
    openRow = null;
    return;
  }
  if (e.target.matches("[data-call]")) { await act("/api/call-next?kind=" + encodeURIComponent(KIND)); return; }
  if (e.target.closest("button")) return;
  openRow = openRow === id ? null : id;
  render(state);
});

document.getElementById("roleTitle").textContent = ROLE + " console";
fetch("/api/state?kind=" + encodeURIComponent(KIND)).then((r) => r.json()).then(render);
if (!location.search.includes("nostream")) {
  new EventSource("/api/stream?kind=" + encodeURIComponent(KIND)).onmessage = () => refresh();
}
// Poll as the safety net: a dropped stream must never leave a button stuck.
setInterval(refresh, 3000);
document.addEventListener("visibilitychange", () => { if (!document.hidden) refresh(); });
