"use strict";
// View layer. One snapshot in, one render out; the stream just hands us snapshots.

const $ = (id) => document.getElementById(id);
let state = null;
let lastError = "";

const clock = (iso) => {
  const d = new Date(iso);
  return d.toLocaleTimeString("en-GB", { hour12: false });
};

function ago(iso) {
  if (!iso) return "";
  const s = Math.max(0, Math.round((Date.now() - new Date(iso).getTime()) / 1000));
  if (s < 60) return s + "s";
  const m = Math.floor(s / 60);
  if (m < 60) return m + " min" + (m === 1 ? "" : "s");
  const h = Math.floor(m / 60);
  return h + "h " + (m % 60) + "m";
}

function esc(s) {
  return String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
}

function notice(message) {
  lastError = message || "";
  for (const id of ["notice", "desk-notice"]) {
    const el = $(id);
    if (!el) continue;
    el.textContent = lastError;
    el.classList.toggle("on", Boolean(lastError));
  }
}

function render(s) {
  state = s;

  $("s-waiting").textContent = s.counts.waiting;
  $("s-served").textContent = s.counts.served;
  $("s-next").textContent = s.waiting.length ? s.waiting[s.waiting.length - 1].code : "—";
  $("s-called").textContent = s.called ? s.called.code : "—";

  // waiting column
  $("w-count").textContent = s.counts.waiting;
  $("waiting").innerHTML = s.waiting.length
    ? s.waiting
        .map(
          (t, i) => `
      <div class="row${i === 0 ? " lead" : ""}">
        <span class="code mono">${esc(t.code)}</span>
        <span><span class="who">${esc(t.name)}</span> <span class="kind">· ${esc(t.kindLabel)}</span></span>
        <span class="wait mono" data-at="${esc(t.createdAt)}">${ago(t.createdAt)}</span>
      </div>`
        )
        .join("")
    : `<div class="row"><span class="code mono">—</span><span class="who" style="color:var(--dim)">no one is waiting</span><span></span></div>`;

  // now serving, board + desk panels
  const serving = s.called;
  $("serving-code").textContent = serving ? serving.code : "—";
  $("serving-code").classList.toggle("empty", !serving);
  $("serving-who").textContent = serving ? serving.name : "nobody called yet";
  $("serving-reason").textContent = serving ? serving.kindLabel + " · called at " + clock(serving.calledAt) : "";
  $("serving-since").textContent = serving ? "waiting " + ago(serving.createdAt) + " · in hand " + ago(serving.calledAt) : "";
  $("serving-kind").textContent = serving ? serving.kindLabel : "";

  $("desk-code").textContent = serving ? serving.code : "—";
  $("desk-who").textContent = serving ? serving.name + " · " + serving.kindLabel : "nothing called";

  const hasCalled = Boolean(serving);
  $("btn-next").disabled = hasCalled || s.waiting.length === 0;
  $("btn-done").disabled = !hasCalled;
  $("btn-skip").disabled = !hasCalled;
  $("desk-done").disabled = !hasCalled;
  $("desk-skip").disabled = !hasCalled;

  // The tickets behind the one being served, straight from the same snapshot.
  const upnext = s.waiting.slice(0, 3);
  $("upnext").innerHTML = upnext.length
    ? upnext
        .map(
          (t, i) => `
      <div class="u${i === 0 ? " next" : ""}">
        <span class="code mono">${esc(t.code)}</span>
        <span class="nm">${esc(t.name)}</span>
        <span class="mono">${ago(t.createdAt)}</span>
      </div>`
        )
        .join("")
    : `<div class="u empty"><span class="code mono">—</span><span>queue is empty</span><span></span></div>`;

  // desk table
  $("desk-count").textContent = s.counts.waiting + " waiting";
  $("desk-rows").innerHTML = s.waiting.length
    ? s.waiting
        .map(
          (t, i) => `
      <tr>
        <td class="code mono">${esc(t.code)}</td>
        <td>${esc(t.name)}</td>
        <td style="color:var(--muted)">${esc(t.kindLabel)}</td>
        <td class="right num" data-at="${esc(t.createdAt)}">${ago(t.createdAt)}</td>
        <td class="right">${
          i === 0 && !hasCalled
            ? `<button class="btn" style="padding:5px 12px;font-size:13px" data-call="${esc(t.id)}">Call</button>`
            : ""
        }</td>
      </tr>`
        )
        .join("")
    : `<tr><td colspan="5" style="color:var(--dim)">queue is empty</td></tr>`;

  // finished column
  $("d-count").textContent = s.done.length;
  $("done").innerHTML = s.done.length
    ? s.done
        .map(
          (t) => `
      <div class="done-row${t.status === "skipped" ? " skipped" : ""}">
        <span class="code mono">${esc(t.code)}</span>
        <span>${esc(t.name)}</span>
        <span class="mono">${t.doneAt ? clock(t.doneAt) : ""}</span>
      </div>`
        )
        .join("")
    : `<div class="done-row"><span class="code mono">—</span><span>nothing finished yet</span><span></span></div>`;

  // events strip
  $("events").innerHTML = s.events
    .map(
      (e) =>
        `<span><b class="mono">${clock(e.at)}</b> · ${esc(
          e.type === "taken"
            ? (e.payload.name || "someone") + " took " + (e.payload.code || "")
            : (e.payload.code || "") + " " + e.type
        )}</span>`
    )
    .join("");
}

async function call(path, body, headers) {
  notice("");
  const res = await fetch(path, {
    method: "POST",
    headers: Object.assign({ "Content-Type": "application/json" }, headers || {}),
    body: body ? JSON.stringify(body) : "{}",
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    notice(data.error || res.status + " " + res.statusText);
    throw new Error(data.error || "request failed");
  }
  return data;
}

async function refresh() {
  const res = await fetch("/api/state");
  if (res.ok) render(await res.json());
}

function wire() {
  $("btn-next").onclick = () => call("/api/call-next").catch(() => {});
  $("desk-done").onclick = () => {
    if (!state || !state.called) return;
    call("/api/tickets/" + state.called.id + "/done").catch(() => {});
  };
  $("desk-skip").onclick = () => {
    if (!state || !state.called) return;
    call("/api/tickets/" + state.called.id + "/skip").catch(() => {});
  };
  $("btn-done").onclick = $("desk-done").onclick;
  $("btn-skip").onclick = $("desk-skip").onclick;

  $("desk-rows").onclick = (e) => {
    const btn = e.target.closest("[data-call]");
    if (btn) call("/api/call-next").catch(() => {});
  };

  $("k-take").onclick = async () => {
    const name = $("k-name").value.trim();
    const kind = $("k-kind").value;
    if (!name) {
      notice("enter your name first");
      $("k-name").focus();
      return;
    }
    // Same key on a double-click: the retry returns the ticket already created.
    const key = (crypto.randomUUID && crypto.randomUUID()) || String(Date.now()) + Math.random();
    try {
      const data = await call("/api/tickets", { name, kind }, { "Idempotency-Key": key });
      const t = data.ticket;
      $("k-code").textContent = t.code;
      $("k-ahead").textContent =
        (t.ahead === 0 ? "you are next" : t.ahead + (t.ahead === 1 ? " person ahead of you" : " people ahead of you")) +
        " · " +
        t.kindLabel;
      $("k-result").classList.add("on");
      $("k-name").value = "";
    } catch (e) {
      /* notice already shown */
    }
  };

  $("k-name").addEventListener("keydown", (e) => {
    if (e.key === "Enter") $("k-take").click();
  });

  window.addEventListener("hashchange", showView);
}

function showView() {
  const view = (location.hash || "#board").slice(1);
  for (const name of ["board", "desk", "kiosk"]) {
    $("view-" + name).hidden = name !== view;
  }
  document.querySelectorAll("nav.views a").forEach((a) => {
    a.classList.toggle("on", a.dataset.view === view);
  });
}

function stream() {
  const es = new EventSource("/api/stream");
  es.onmessage = (e) => {
    try {
      render(JSON.parse(e.data));
    } catch (err) {
      /* keep the last good frame */
    }
  };
  // EventSource reconnects on its own; if it is unavailable, fall back to polling.
  es.onerror = () => {
    es.close();
    setTimeout(stream, 4000);
  };
}

function tick() {
  document.querySelectorAll("[data-at]").forEach((el) => {
    el.textContent = ago(el.getAttribute("data-at"));
  });
  if (state && state.called) {
    $("serving-since").textContent =
      "waiting " + ago(state.called.createdAt) + " · in hand " + ago(state.called.calledAt);
  }
}

wire();
showView();
refresh();
// The stream keeps a headless screenshot waiting forever, so allow ?nostream
// for captures and any environment where SSE is blocked.
if (!location.search.includes("nostream")) stream();
setInterval(tick, 1000);
