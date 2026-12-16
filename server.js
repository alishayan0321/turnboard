"use strict";
// Turnboard server: node:http + node:sqlite, zero packages.
// One process serves the API, the SSE stream and the static UI.

const http = require("node:http");
const fs = require("node:fs");
const path = require("node:path");
const store = require("./db");

const PORT = Number(process.env.PORT || 8123);
const HOST = "127.0.0.1";
const PUBLIC = path.join(__dirname, "public");

const MIME = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".png": "image/png",
  ".svg": "image/svg+xml",
  ".ico": "image/x-icon",
};

// Live SSE clients. Each response stays open until the browser closes it.
const clients = new Set();

function html(res, status, body, type) {
  res.writeHead(status, { "Content-Type": type || "application/json; charset=utf-8", "Cache-Control": "no-store" });
  res.end(body);
}

function json(res, status, payload) {
  html(res, status, JSON.stringify(payload));
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on("data", (c) => {
      size += c.length;
      if (size > 64 * 1024) {
        reject(Object.assign(new Error("request body too large"), { status: 413 }));
        req.destroy();
        return;
      }
      chunks.push(c);
    });
    req.on("end", () => {
      const raw = Buffer.concat(chunks).toString("utf8").trim();
      if (!raw) return resolve({});
      try {
        resolve(JSON.parse(raw));
      } catch (e) {
        reject(Object.assign(new Error("body is not valid JSON"), { status: 400 }));
      }
    });
    req.on("error", reject);
  });
}

// Push one snapshot to every open browser. Snapshots, not deltas: a client that
// missed three frames is still correct on the next one.
function broadcast() {
  if (!clients.size) return;
  const frame = "data: " + JSON.stringify(store.snapshot()) + "\n\n";
  for (const res of clients) {
    try {
      res.write(frame);
    } catch (e) {
      clients.delete(res);
    }
  }
}

function fail(res, err) {
  json(res, err.status || 500, {
    error: err.message,
    code: err.code || null,
    field: err.field || null,
  });
}

async function route(req, res) {
  const url = new URL(req.url, "http://" + (req.headers.host || HOST));
  const p = url.pathname;

  const kind = url.searchParams.get("kind") || undefined;

  if (p === "/api/state") return json(res, 200, store.snapshot(kind));

  if (p === "/api/stream") {
    res.writeHead(200, {
      "Content-Type": "text/event-stream",
      "Cache-Control": "no-store",
      Connection: "keep-alive",
    });
    res.write("retry: 2000\n\n");
    res.write("data: " + JSON.stringify(store.snapshot(url.searchParams.get("kind") || undefined)) + "\n\n");
    clients.add(res);
    // Drop the stream when the tab closes, or the set grows on every refresh.
    req.on("close", () => clients.delete(res));
    return;
  }

  if (p === "/api/tickets" && req.method === "POST") {
    const body = await readBody(req);
    const result = store.takeTicket(body.name, body.kind, req.headers["idempotency-key"]);
    broadcast();
    return json(res, result.replayed ? 200 : 201, result);
  }

  if (p === "/api/call-next" && req.method === "POST") {
    const ticket = store.callNext(url.searchParams.get("kind") || undefined);
    broadcast();
    return json(res, 200, { ticket });
  }

  const finish = /^\/api\/tickets\/([A-Za-z0-9_]+)\/(done|skip)$/.exec(p);
  if (finish && req.method === "POST") {
    const ticket = store.finish(finish[1], finish[2] === "done" ? "done" : "skipped");
    broadcast();
    return json(res, 200, { ticket });
  }

  // DELETE removes a waiting ticket entirely: the person left, or the entry was wrong.
  const drop = /^\/api\/tickets\/([A-Za-z0-9_]+)$/.exec(p);
  if (drop && req.method === "DELETE") {
    const result = store.removeTicket(drop[1]);
    broadcast();
    return json(res, 200, result);
  }

  if (p === "/api/reset" && req.method === "POST") {
    const state = store.reset();
    require("./seed").seed(true);
    broadcast();
    return json(res, 200, state);
  }

  // Static files, resolved and confined to public/.
  let rel = p === "/" ? "index.html" : p.replace(/^\/+/, "");
  const file = path.resolve(PUBLIC, rel);
  if (!file.startsWith(PUBLIC + path.sep)) return json(res, 403, { error: "outside public/" });
  fs.readFile(file, (err, buf) => {
    if (err) return json(res, 404, { error: "not found" });
    html(res, 200, buf, MIME[path.extname(file)] || "application/octet-stream");
  });
}

const server = http.createServer((req, res) => {
  route(req, res).catch((err) => fail(res, err));
});

require("./seed").seed(false);

server.listen(PORT, HOST, () => {
  const s = store.snapshot();
  console.log("turnboard on http://" + HOST + ":" + PORT);
  console.log("queue: " + s.counts.waiting + " waiting, " + s.counts.served + " served today");
});
