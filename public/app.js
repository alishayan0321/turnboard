"use strict";
// One snapshot in, one render out. The SSE stream just hands us snapshots, so the
// view never has to reconcile deltas or remember what it already drew.

const $ = (id) => document.getElementById(id);
let state = null;

const clock = (iso) => new Date(iso).toLocaleTimeString("en-GB", { hour12: false });

function seconds(iso) {
  return Math.max(0, (Date.now() - new Date(iso).getTime()) / 1000);
}

function ago(iso) {
  if (!iso) return "";
  const s = seconds(iso);
  if (s < 60) return Math.round(s) + "s";
  const m = Math.floor(s / 60);
  if (m < 60) return m + " min";
  return Math.floor(m / 60) + "h " + (m % 60) + "m";
}

const esc = (s) =>
  String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));

function notice(message) {
  for (const id of ["notice", "desk-notice"]) {
    const el = $(id);
    if (!el) continue;
    el.textContent = message || "";
    el.classList.toggle("on", Boolean(message));
  }
}

function render(s) {
  state = s;

  $("s-waiting").textContent = s.counts.waiting;
  $("s-served").textContent = s.counts.served;
  $("s-called").textContent = s.called ? s.called.code : "—";
  $("s-next").textContent = s.waiting.length ? s.waiting[s.waiting.length - 1].code : "—";

  // Wait bars are scaled against the longest current wait, so the newest ticket
  // always reads as "just arrived" without a legend.
  const longest = Math.max(1, ...s.waiting.map((t) => seconds(t.createdAt)));
  $("w-count").textContent = s.counts.waiting;
  $("waiting").innerHTML = s.waiting.length
    ? s.waiting
        .map((t, i) => {
          const load = (seconds(t.createdAt) / longest).toFixed(3);
          return `<li class="row${i === 0 ? " lead" : ""}" data-at="${esc(t.createdAt)}">
            <span class="pos mono">${String(i + 1).padStart(2, "0")}</span>
            <span class="code mono">${esc(t.code)}</span>
            <span class="who">${esc(t.name)} <span class="kind">· ${esc(t.kindLabel)}</span></span>
            <span class="wait mono">${ago(t.createdAt)}</span>
            <span class="bar" style="--load:${load}"></span>
          </li>`;
        })
        .join("")
    : `<li class="row"><span class="pos mono">—</span><span class="code mono" style="color:var(--dim)">—</span><span class="who">no one is waiting</span><span class="wait mono"></span></li>`;

  const serving = s.called;
  $("serving-code").textContent = serving ? serving.code : "—";
  $("serving-code").classList.toggle("empty", !serving);
  $("serving-who").textContent = serving ? serving.name : "nobody called yet";
  $("serving-kind").textContent = serving ? serving.kindLabel : "";
  $("serving-reason").textContent = serving ? "called at " + clock(serving.calledAt) : "";
  $("serving-since").textContent = serving
    ? "arrived " + ago(serving.createdAt) + " · in hand " + ago(serving.calledAt)
    : "";

  const inHand = Boolean(serving);
  $("btn-next").disabled = inHand || s.waiting.length === 0;
  $("btn-done").disabled = !inHand;
  $("btn-skip").disabled = !inHand;
  $("desk-done").disabled = !inHand;
  $("desk-skip").disabled = !inHand;

  $("upnext").innerHTML = s.waiting.length
    ? s.waiting
        .slice(0, 3)
        .map(
          (t) => `<li><span class="code mono">${esc(t.code)}</span>
                  <span class="nm">${esc(t.name)}</span>
                  <span class="mono">${ago(t.createdAt)}</span></li>`
        )
        .join("")
    : `<li class="empty"><span class="code mono">—</span><span>queue is empty</span><span></span></li>`;

  $("desk-code").textContent = serving ? serving.code : "—";
  $("desk-code").classList.toggle("empty", !serving);
  $("desk-who").textContent = serving ? serving.name + " · " + serving.kindLabel : "nothing called";

  $("desk-count").textContent = s.counts.waiting + " waiting";
  $("desk-rows").innerHTML = s.waiting.length
    ? s.waiting
        .map(
          (t, i) => `<div class="drow">
            <span class="code mono">${esc(t.code)}</span>
            <span class="nm">${esc(t.name)}</span>
            <span class="rs">${esc(t.kindLabel)}</span>
            <span class="wait mono right">${ago(t.createdAt)}</span>
            <span class="act">${
              i === 0 && !inHand
                ? `<button class="btn" style="padding:4px 11px;font-size:12.5px" data-call="${esc(t.id)}">Call</button>`
                : ""
            }</span>
          </div>`
        )
        .join("")
    : `<div class="drow"><span class="code mono">—</span><span class="nm" style="color:var(--dim)">queue is empty</span><span class="rs"></span><span class="wait"></span><span class="act"></span></div>`;

  $("d-count").textContent = s.done.length;
  $("done").innerHTML = s.done.length
    ? s.done
        .map(
          (t) => `<li class="done-row${t.status === "skipped" ? " skipped" : ""}">
            <span class="code mono">${esc(t.code)}</span>
            <span>${esc(t.name)}</span>
            <span class="mono">${t.doneAt ? clock(t.doneAt) : ""}</span>
          </li>`
        )
        .join("")
    : `<li class="done-row"><span class="code mono">—</span><span>nothing finished yet</span><span></span></li>`;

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

function showView() {
  const view = (location.hash || "#board").slice(1);
  for (const name of ["board", "desk", "kiosk"]) $("view-" + name).hidden = name !== view;
  document.querySelectorAll("nav.views a").forEach((a) => a.classList.toggle("on", a.dataset.view === view));
}

function wire() {
  $("btn-next").onclick = () => call("/api/call-next").catch(() => {});
  const done = () => state && state.called && call("/api/tickets/" + state.called.id + "/done").catch(() => {});
  const skip = () => state && state.called && call("/api/tickets/" + state.called.id + "/skip").catch(() => {});
  $("btn-done").onclick = done;
  $("desk-done").onclick = done;
  $("btn-skip").onclick = skip;
  $("desk-skip").onclick = skip;

  $("desk-rows").onclick = (e) => {
    if (e.target.closest("[data-call]")) call("/api/call-next").catch(() => {});
  };

  $("k-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    const name = $("k-name").value.trim();
    const kind = $("k-kind").value;
    if (!name) {
      notice("enter your name first");
      $("k-name").focus();
      return;
    }
    const key = (crypto.randomUUID && crypto.randomUUID()) || String(Date.now()) + Math.random();
    try {
      const data = await call("/api/tickets", { name, kind }, { "Idempotency-Key": key });
      const t = data.ticket;
      const apply = () => {
        $("k-code").textContent = t.code;
        $("k-ahead").textContent =
          (t.ahead === 0 ? "you are next" : t.ahead + (t.ahead === 1 ? " person ahead of you" : " people ahead of you")) +
          " · " +
          t.kindLabel;
        $("k-result").classList.add("on");
        $("k-name").value = "";
      };
      // View Transitions: supported in Chrome, harmless where it is not.
      if (document.startViewTransition) document.startViewTransition(apply);
      else apply();
    } catch (_) {
      /* notice already shown */
    }
  });

  window.addEventListener("hashchange", showView);
}

function stream() {
  const es = new EventSource("/api/stream");
  es.onmessage = (e) => {
    try {
      render(JSON.parse(e.data));
    } catch (_) {}
  };
  es.onerror = () => {
    es.close();
    setTimeout(stream, 4000);
  };
}

function tick() {
  const now = new Date().toLocaleTimeString("en-GB", { hour12: false });
  const clockEl = document.getElementById("clock");
  if (clockEl) clockEl.textContent = now;

  // Update labels and wait bars in place: a full re-render every second would
  // rebuild the rows and restart their transitions under the cursor.
  const rows = [...document.querySelectorAll("#waiting .row[data-at]")];
  if (!rows.length) return;
  const longest = Math.max(1, ...rows.map((r) => seconds(r.dataset.at)));
  for (const row of rows) {
    const s = seconds(row.dataset.at);
    const wait = row.querySelector(".wait");
    if (wait) wait.textContent = ago(row.dataset.at);
    const bar = row.querySelector(".bar");
    if (bar) bar.style.setProperty("--load", (s / longest).toFixed(3));
  }
  if (state && state.called) {
    const since = document.getElementById("serving-since");
    if (since) since.textContent = "arrived " + ago(state.called.createdAt) + " · in hand " + ago(state.called.calledAt);
  }
}

wire();
showView();
refresh();
if (!location.search.includes("nostream")) stream();
setInterval(tick, 1000);
