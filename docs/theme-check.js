// Proves the theme toggle: default light, click flips to dark, choice survives reload.
const http = require("node:http");

function getJson(u) {
  return new Promise((res, rej) => {
    http.get(u, (r) => { let b = ""; r.on("data", (d) => (b += d)); r.on("end", () => res(JSON.parse(b))); }).on("error", rej);
  });
}

(async () => {
  const targets = await getJson("http://127.0.0.1:9222/json");
  const page = targets.find((t) => t.type === "page");
  const ws = new WebSocket(page.webSocketDebuggerUrl);
  let id = 0;
  const pending = new Map();
  await new Promise((r) => (ws.onopen = r));
  ws.onmessage = (m) => { const msg = JSON.parse(m.data); if (msg.id && pending.has(msg.id)) { pending.get(msg.id)(msg); pending.delete(msg.id); } };
  const send = (method, params) => new Promise((res) => { const n = ++id; pending.set(n, res); ws.send(JSON.stringify({ id: n, method, params })); });
  const ev = async (expr) => { const r = await send("Runtime.evaluate", { expression: expr, returnByValue: true, awaitPromise: true }); return r.result && r.result.result ? r.result.result.value : undefined; };
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));

  await send("Runtime.enable", {});
  await send("Page.enable", {});
  await send("Page.navigate", { url: "http://127.0.0.1:8123/doctor.html" });
  await wait(2500);
  console.log("fresh load  -> theme:", await ev("document.documentElement.getAttribute('data-theme')"), "| bg:", await ev("getComputedStyle(document.body).backgroundColor"), "| button:", await ev("document.getElementById('themeToggle').textContent"));

  await ev("document.getElementById('themeToggle').click()");
  await wait(400);
  console.log("after click -> theme:", await ev("document.documentElement.getAttribute('data-theme')"), "| bg:", await ev("getComputedStyle(document.body).backgroundColor"), "| button:", await ev("document.getElementById('themeToggle').textContent"), "| stored:", await ev("localStorage.getItem('tb-theme')"));

  await send("Page.reload", {});
  await wait(2500);
  console.log("after reload-> theme:", await ev("document.documentElement.getAttribute('data-theme')"), "| bg:", await ev("getComputedStyle(document.body).backgroundColor"), "| button:", await ev("document.getElementById('themeToggle').textContent"));

  await ev("document.getElementById('themeToggle').click()");
  await wait(400);
  console.log("click back  -> theme:", await ev("document.documentElement.getAttribute('data-theme')"), "| bg:", await ev("getComputedStyle(document.body).backgroundColor"));
  ws.close();
})().catch((e) => { console.error("harness:", e.message); process.exit(1); });
