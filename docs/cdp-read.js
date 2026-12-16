// Open a page over CDP and print what it actually renders (plus any JS errors).
const http = require("node:http");

const url = process.argv[2];
const needle = process.argv[3] || "";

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
  const errors = [];
  await new Promise((r) => (ws.onopen = r));
  ws.onmessage = (m) => {
    const msg = JSON.parse(m.data);
    if (msg.id && pending.has(msg.id)) { pending.get(msg.id)(msg); pending.delete(msg.id); }
    else if (msg.method === "Runtime.exceptionThrown") errors.push(msg.params.exceptionDetails.text + " line " + msg.params.exceptionDetails.lineNumber);
  };
  const send = (method, params) => new Promise((res) => { const n = ++id; pending.set(n, res); ws.send(JSON.stringify({ id: n, method, params })); });

  await send("Runtime.enable", {});
  await send("Page.enable", {});
  await send("Page.navigate", { url });
  await new Promise((r) => setTimeout(r, 3000));
  const out = await send("Runtime.evaluate", { expression: "document.body.innerText", returnByValue: true });
  const text = (out.result && out.result.result && out.result.result.value) || "";
  console.log("URL:", url);
  console.log("TEXT:", text.replace(/\n+/g, " | ").slice(0, 420));
  if (needle) console.log("CONTAINS", needle + ":", text.includes(needle));
  console.log("JS errors:", errors.length ? errors.join(" ; ") : "none");
  ws.close();
})().catch((e) => { console.error("harness:", e.message); process.exit(1); });
