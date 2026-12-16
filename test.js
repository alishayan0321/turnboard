"use strict";
// Smoke test for the guarantees in the README. Zero dependencies: it starts the
// real server on a throwaway database, presses the same buttons a browser would,
// and fails loudly if any rule stops holding.
//
//   node test.js

const { spawn } = require("node:child_process");
const http = require("node:http");
const fs = require("node:fs");
const path = require("node:path");

const PORT = 8129;
const DB = path.join(__dirname, "test-turnboard.db");
const BASE = "http://127.0.0.1:" + PORT;

let passed = 0;
let failed = 0;

function check(name, ok, detail) {
  if (ok) {
    passed++;
    console.log("  pass  " + name);
  } else {
    failed++;
    console.log("  FAIL  " + name + (detail ? " — " + detail : ""));
  }
}

async function call(method, url, body, headers) {
  const res = await fetch(BASE + url, {
    method,
    headers: Object.assign({ "Content-Type": "application/json" }, headers || {}),
    body: body ? JSON.stringify(body) : undefined,
  });
  let data = null;
  try {
    data = await res.json();
  } catch (_) {
    data = null;
  }
  return { status: res.status, data };
}

function firstFrame() {
  // Reads one SSE frame, proving the stream pushes state on connect.
  return new Promise((resolve, reject) => {
    const req = http.get(BASE + "/api/stream", (res) => {
      if (res.headers["content-type"] !== "text/event-stream") {
        reject(new Error("wrong content type: " + res.headers["content-type"]));
        return;
      }
      let buf = "";
      res.on("data", (chunk) => {
        buf += chunk.toString();
        const m = /data: (\{.*\})\n\n/s.exec(buf);
        if (m) {
          req.destroy();
          resolve(JSON.parse(m[1]));
        }
      });
      setTimeout(() => reject(new Error("no frame in 4000ms")), 4000);
    });
    req.on("error", () => {});
  });
}

async function waitForServer(timeoutMs) {
  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    try {
      const res = await fetch(BASE + "/api/state");
      if (res.ok) return true;
    } catch (_) {}
    await new Promise((r) => setTimeout(r, 150));
  }
  return false;
}

async function main() {
  for (const f of [DB, DB + "-wal", DB + "-shm"]) {
    try {
      fs.unlinkSync(f);
    } catch (_) {}
  }

  const child = spawn(process.execPath, ["server.js"], {
    cwd: __dirname,
    env: Object.assign({}, process.env, { PORT: String(PORT), TURNBOARD_DB: DB }),
    stdio: ["ignore", "pipe", "pipe"],
  });
  let serverErr = "";
  child.stderr.on("data", (d) => (serverErr += d.toString()));

  const up = await waitForServer(8000);
  check("server boots on a fresh database", up, serverErr.slice(0, 200));
  if (!up) {
    child.kill();
    process.exit(1);
  }

  const s0 = await call("GET", "/api/state");
  check("seed data is waiting", s0.status === 200 && s0.data.counts.waiting > 0);

  const a = await call("POST", "/api/call-next");
  check("call next serves the head of the queue", a.status === 200 && a.data.ticket.status === "called");
  const b = await call("POST", "/api/call-next");
  check("second call next is refused with 409", b.status === 409 && b.data.code === "already_advanced");

  const done1 = await call("POST", "/api/tickets/" + a.data.ticket.id + "/done");
  check("finishing the called ticket works", done1.status === 200 && done1.data.ticket.status === "done");
  const done2 = await call("POST", "/api/tickets/" + a.data.ticket.id + "/done");
  check("finishing it twice is refused with 409", done2.status === 409 && done2.data.code === "invalid_transition");

  const key = "test-" + Date.now();
  const t1 = await call("POST", "/api/tickets", { name: "Smoke Student", kind: "helpdesk" }, { "Idempotency-Key": key });
  const t2 = await call("POST", "/api/tickets", { name: "Smoke Student", kind: "helpdesk" }, { "Idempotency-Key": key });
  check("the same idempotency key issues one ticket", t1.status === 201 && t2.status === 200 && t1.data.ticket.id === t2.data.ticket.id);

  const blank = await call("POST", "/api/tickets", { name: "   ", kind: "helpdesk" });
  check("a blank name is rejected with a named field", blank.status === 400 && blank.data.field === "name");
  const badKind = await call("POST", "/api/tickets", { name: "X", kind: "nope" });
  check("an unknown reason is rejected", badKind.status === 400 && badKind.data.field === "kind");

  const frame = await firstFrame().catch((e) => ({ error: String(e) }));
  check("the SSE stream pushes a snapshot on connect", Boolean(frame && frame.counts), JSON.stringify(frame).slice(0, 120));

  const before = (await call("GET", "/api/state")).data;
  child.kill();
  await new Promise((r) => setTimeout(r, 600));
  const child2 = spawn(process.execPath, ["server.js"], {
    cwd: __dirname,
    env: Object.assign({}, process.env, { PORT: String(PORT), TURNBOARD_DB: DB }),
    stdio: ["ignore", "pipe", "pipe"],
  });
  const up2 = await waitForServer(8000);
  const after = up2 ? (await call("GET", "/api/state")).data : { counts: { waiting: -1 } };
  check(
    "the queue survives a restart",
    up2 && after.counts.waiting === before.counts.waiting && after.counts.served === before.counts.served
  );
  child2.kill();

  console.log("\n" + passed + " passed, " + failed + " failed");
  process.exit(failed === 0 ? 0 : 1);
}

main().catch((e) => {
  console.error("harness error:", e.message);
  process.exit(1);
});
