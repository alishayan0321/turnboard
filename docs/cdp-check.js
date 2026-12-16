// Drive the patient page over CDP: fill the form, submit, then report what the
// page actually shows plus every console/exception message.
const http = require("node:http");

const fs = require("node:fs");

function getJson(url) {
  return new Promise((resolve, reject) => {
    http.get(url, (res) => {
      let b = "";
      res.on("data", (d) => (b += d));
      res.on("end", () => resolve(JSON.parse(b)));
    }).on("error", reject);
  });
}

(async () => {
  const targets = await getJson("http://127.0.0.1:9222/json");
  const page = targets.find((t) => t.type === "page" && /patient/.test(t.url)) || targets.find((t) => t.type === "page");
  if (!page) throw new Error("no page target");
  console.log("target:", page.url);

  const ws = new WebSocket(page.webSocketDebuggerUrl);
  let id = 0;
  const pending = new Map();
  const events = [];
  await new Promise((r) => (ws.onopen = r));
  ws.onmessage = (m) => {
    const msg = JSON.parse(m.data);
    if (msg.id && pending.has(msg.id)) { pending.get(msg.id)(msg); pending.delete(msg.id); }
    else if (msg.method) events.push(msg);
  };
  const send = (method, params) =>
    new Promise((res) => { const n = ++id; pending.set(n, res); ws.send(JSON.stringify({ id: n, method, params })); });

  await send("Runtime.enable", {});
  await send("Log.enable", {});
  await send("Page.enable", {});
  await send("Page.navigate", { url: "http://127.0.0.1:8123/patient.html" });
  await new Promise((r) => setTimeout(r, 2500));

  const evalJs = async (expr) => {
    const r = await send("Runtime.evaluate", { expression: expr, returnByValue: true, awaitPromise: true });
    return r.result && r.result.result ? r.result.result.value : undefined;
  };

  console.log("before:", JSON.stringify(await evalJs("document.body.innerText").then((t) => (t || "").slice(0, 120))));

  const submitted = await evalJs(`(async () => {
    const name = document.getElementById('name');
    name.value = 'CDP Patient';
    name.dispatchEvent(new Event('input', { bubbles: true }));
    const res = await fetch('/api/tickets', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Idempotency-Key': 'cdp-' + Date.now() },
      body: JSON.stringify({ name: 'CDP Patient', kind: 'helpdesk' })
    });
    return res.status;
  })()`);
  console.log("direct POST status:", submitted);

  const clicked = await evalJs(`(() => {
    const b = document.getElementById('take');
    b.click();
    return 'clicked';
  })()`);
  console.log("button click:", clicked);
  await new Promise((r) => setTimeout(r, 2500));

  console.log("after:", JSON.stringify((await evalJs("document.body.innerText") || "").replace(/\n+/g, " | ").slice(0, 400)));

  const errors = events
    .filter((e) => e.method === "Runtime.exceptionThrown" || e.method === "Log.entryAdded")
    .map((e) => JSON.stringify(e.params).slice(0, 300));
  console.log("console/exception events:", errors.length);
  errors.slice(0, 6).forEach((e) => console.log("  ", e));
  ws.close();
})().catch((e) => { console.error("harness error:", e.message); process.exit(1); });
