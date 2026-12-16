"use strict";
// Data layer: node:sqlite (built into Node 22+), no packages.
// The sequence counter lives in meta so a restart never reissues a number.

const { DatabaseSync } = require("node:sqlite");
const path = require("node:path");

const DB_PATH = process.env.TURNBOARD_DB || path.join(__dirname, "turnboard.db");
const db = new DatabaseSync(DB_PATH);

db.exec(`
  PRAGMA journal_mode = WAL;
  PRAGMA busy_timeout = 5000;
  CREATE TABLE IF NOT EXISTS tickets (
    id         TEXT PRIMARY KEY,
    seq        INTEGER UNIQUE NOT NULL,
    name       TEXT NOT NULL,
    kind       TEXT NOT NULL,
    status     TEXT NOT NULL CHECK (status IN ('new','called','done','skipped')),
    created_at TEXT NOT NULL,
    called_at  TEXT,
    done_at    TEXT,
    idem_key   TEXT UNIQUE
  );
  CREATE TABLE IF NOT EXISTS events (
    id        INTEGER PRIMARY KEY AUTOINCREMENT,
    at        TEXT NOT NULL,
    ticket_id TEXT,
    type      TEXT NOT NULL,
    payload   TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
`);

const KINDS = {
  helpdesk: { label: "Help desk", letter: "H" },
  library: { label: "Library", letter: "L" },
  accounts: { label: "Accounts", letter: "A" },
};

function now() {
  return new Date().toISOString();
}

function getMeta(key, fallback) {
  const row = db.prepare("SELECT value FROM meta WHERE key = ?").get(key);
  if (!row) {
    db.prepare("INSERT INTO meta (key, value) VALUES (?, ?)").run(key, String(fallback));
    return fallback;
  }
  return Number(row.value);
}

function setMeta(key, value) {
  db.prepare("INSERT INTO meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value")
    .run(key, String(value));
}

function ticketCode(seq, kind) {
  const letter = (KINDS[kind] || { letter: "X" }).letter;
  return letter + "-" + String(seq).padStart(3, "0");
}

function logEvent(ticketId, type, payload) {
  db.prepare("INSERT INTO events (at, ticket_id, type, payload) VALUES (?, ?, ?, ?)")
    .run(now(), ticketId || null, type, JSON.stringify(payload || {}));
}

function decorate(row, ahead) {
  return {
    id: row.id,
    seq: row.seq,
    code: ticketCode(row.seq, row.kind),
    name: row.name,
    kind: row.kind,
    kindLabel: (KINDS[row.kind] || { label: row.kind }).label,
    status: row.status,
    createdAt: row.created_at,
    calledAt: row.called_at,
    doneAt: row.done_at,
    ahead: ahead === undefined ? null : ahead,
  };
}

// One snapshot is the only shape the UI ever renders. Deltas would need a cursor
// per client and a replay log; a snapshot is idempotent, so a client that missed
// events is still correct on the next frame.
// A board can be scoped to one service ("kind"). The queue stays globally ordered,
// so serving a hospital token never renumbers the bank board.
function snapshot(kind) {
  const scope = kind && Object.prototype.hasOwnProperty.call(KINDS, kind);
  const where = scope ? " AND kind = ?" : "";
  const param = scope ? [kind] : [];
  const waiting = db.prepare("SELECT * FROM tickets WHERE status = 'new'" + where + " ORDER BY seq").all(...param);
  const called = db.prepare("SELECT * FROM tickets WHERE status = 'called'" + where + " ORDER BY called_at DESC LIMIT 1").all(...param);
  const done = db.prepare("SELECT * FROM tickets WHERE status IN ('done','skipped')" + where + " ORDER BY done_at DESC LIMIT 8").all(...param);
  const events = db.prepare("SELECT * FROM events ORDER BY id DESC LIMIT 6").all();

  const waitingRows = waiting.map((row, i) => decorate(row, i));
  const calledRow = called.length ? decorate(called[0]) : null;
  // "3 ahead of you" counts the called ticket too: you move up only when it is done.
  if (calledRow) calledRow.ahead = null;

  const today = new Date().toISOString().slice(0, 10);
  const servedToday = db.prepare("SELECT COUNT(*) c FROM tickets WHERE status = 'done' AND substr(done_at,1,10) = ?").get(today).c;
  const skippedToday = db.prepare("SELECT COUNT(*) c FROM tickets WHERE status = 'skipped' AND substr(done_at,1,10) = ?").get(today).c;

  return {
    now: now(),
    kind: scope ? kind : null,
    counts: {
      waiting: waitingRows.length,
      served: servedToday,
      skipped: skippedToday,
      nextSeq: getMeta("seq", 0) + 1,
    },
    waiting: waitingRows,
    called: calledRow,
    done: done.map((row) => decorate(row)),
    events: events.map((e) => ({ at: e.at, type: e.type, payload: JSON.parse(e.payload) })),
  };
}

function takeTicket(name, kind, idemKey) {
  const clean = String(name || "").trim().replace(/\s+/g, " ");
  if (!clean) {
    const err = new Error("name must not be empty");
    err.status = 400; err.field = "name"; throw err;
  }
  if (clean.length > 60) {
    const err = new Error("name must be 60 characters or fewer");
    err.status = 400; err.field = "name"; throw err;
  }
  if (!Object.prototype.hasOwnProperty.call(KINDS, kind)) {
    const err = new Error("kind must be one of " + Object.keys(KINDS).join(", "));
    err.status = 400; err.field = "kind"; throw err;
  }

  if (idemKey) {
    const existing = db.prepare("SELECT * FROM tickets WHERE idem_key = ?").get(idemKey);
    if (existing) {
      const ahead = db.prepare("SELECT COUNT(*) c FROM tickets WHERE status IN ('new','called') AND seq < ?").get(existing.seq).c;
      return { ticket: decorate(existing, ahead), replayed: true };
    }
  }

  // BEGIN IMMEDIATE takes the write lock up front, so the counter cannot be read
  // twice; the seq bump, the insert and the meta update commit together.
  db.exec("BEGIN IMMEDIATE");
  try {
    const seq = getMeta("seq", 0) + 1;
    setMeta("seq", seq);
    const id = "t_" + Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
    db.prepare(
      "INSERT INTO tickets (id, seq, name, kind, status, created_at, idem_key) VALUES (?, ?, ?, ?, 'new', ?, ?)"
    ).run(id, seq, clean, kind, now(), idemKey || null);
    db.exec("COMMIT");
    logEvent(id, "taken", { code: ticketCode(seq, kind), name: clean });
    const ahead = db.prepare("SELECT COUNT(*) c FROM tickets WHERE status IN ('new','called') AND seq < ?").get(seq).c;
    const row = db.prepare("SELECT * FROM tickets WHERE id = ?").get(id);
    return { ticket: decorate(row, ahead), replayed: false };
  } catch (e) {
    db.exec("ROLLBACK");
    throw e;
  }
}

function callNext(kind) {
  const scope = kind && Object.prototype.hasOwnProperty.call(KINDS, kind);
  db.exec("BEGIN IMMEDIATE");
  let target = null;
  let failure = null;
  try {
    const current = scope
      ? db.prepare("SELECT * FROM tickets WHERE status = 'called' AND kind = ? ORDER BY called_at DESC LIMIT 1").get(kind)
      : db.prepare("SELECT * FROM tickets WHERE status = 'called' ORDER BY called_at DESC LIMIT 1").get();
    if (current) {
      // The desk must finish the ticket in hand before pulling another one.
      failure = new Error("finish " + ticketCode(current.seq, current.kind) + " before calling the next ticket");
      failure.status = 409;
      failure.code = "already_advanced";
    } else {
      target = scope
        ? db.prepare("SELECT * FROM tickets WHERE status = 'new' AND kind = ? ORDER BY seq LIMIT 1").get(kind)
        : db.prepare("SELECT * FROM tickets WHERE status = 'new' ORDER BY seq LIMIT 1").get();
      if (!target) {
        failure = new Error("nobody is waiting");
        failure.status = 409;
        failure.code = "queue_empty";
      } else {
        // Guarded single statement: the WHERE clause is the race guard, not an if before it.
        const res = db.prepare(
          "UPDATE tickets SET status = 'called', called_at = ? WHERE id = ? AND status = 'new'"
        ).run(now(), target.id);
        if (res.changes === 0) {
          failure = new Error("someone else already called this ticket");
          failure.status = 409;
          failure.code = "already_advanced";
          target = null;
        }
      }
    }
    db.exec(failure ? "ROLLBACK" : "COMMIT");
  } catch (e) {
    try { db.exec("ROLLBACK"); } catch (_) {}
    throw e;
  }
  if (failure) throw failure;
  logEvent(target.id, "called", { code: ticketCode(target.seq, target.kind) });
  return decorate(db.prepare("SELECT * FROM tickets WHERE id = ?").get(target.id));
}

function finish(id, status) {
  const row = db.prepare("SELECT * FROM tickets WHERE id = ?").get(id);
  if (!row) {
    const err = new Error("no such ticket");
    err.status = 404; throw err;
  }
  if (row.status !== "called") {
    const err = new Error("only a called ticket can be finished or skipped");
    err.status = 409; err.code = "invalid_transition"; throw err;
  }
  const res = db.prepare("UPDATE tickets SET status = ?, done_at = ? WHERE id = ? AND status = 'called'")
    .run(status, now(), id);
  if (res.changes === 0) {
    const err = new Error("ticket changed while you were pressing");
    err.status = 409; err.code = "invalid_transition"; throw err;
  }
  logEvent(id, status, { code: ticketCode(row.seq, row.kind) });
  return decorate(db.prepare("SELECT * FROM tickets WHERE id = ?").get(id));
}

function reset() {
  db.exec("BEGIN IMMEDIATE");
  try {
    db.exec("DELETE FROM tickets; DELETE FROM events; DELETE FROM meta;");
    db.exec("COMMIT");
  } catch (e) {
    try { db.exec("ROLLBACK"); } catch (_) {}
    throw e;
  }
  return snapshot();
}

// A receptionist or doctor can drop somebody from the queue (they left, wrong
// department). Only a waiting ticket can be removed; called tickets must be closed
// so the audit strip still shows what happened to them.
function removeTicket(id) {
  const row = db.prepare("SELECT * FROM tickets WHERE id = ?").get(id);
  if (!row) {
    const err = new Error("no such ticket");
    err.status = 404; throw err;
  }
  if (row.status !== "new") {
    const err = new Error("only a waiting ticket can be removed");
    err.status = 409; err.code = "invalid_transition"; throw err;
  }
  const res = db.prepare("DELETE FROM tickets WHERE id = ? AND status = 'new'").run(id);
  if (res.changes === 0) {
    const err = new Error("ticket changed while you were pressing");
    err.status = 409; err.code = "invalid_transition"; throw err;
  }
  logEvent(null, "removed", { code: ticketCode(row.seq, row.kind), name: row.name });
  return { removed: ticketCode(row.seq, row.kind) };
}

module.exports = { db, KINDS, snapshot, takeTicket, callNext, finish, removeTicket, reset, ticketCode, now };
