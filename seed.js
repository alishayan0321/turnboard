"use strict";
// Hand-written seed data so the board is never empty in the first second.
// Times are relative to boot, which is what makes the "waiting 4 min" column real.

const store = require("./db");

const NAMES = [
  ["Sara Ali", "helpdesk"],
  ["Bilal Ahmed", "library"],
  ["Ayesha Khan", "accounts"],
  ["Usman Tariq", "helpdesk"],
  ["Hina Shah", "library"],
  ["Daniyal Raza", "helpdesk"],
  ["Mehak Iqbal", "accounts"],
];

function minutesAgo(m) {
  return new Date(Date.now() - m * 60000).toISOString();
}

function seed(force) {
  const db = store.db;
  const count = db.prepare("SELECT COUNT(*) c FROM tickets").get().c;
  if (count > 0 && !force) return;

  const insert = db.prepare(
    "INSERT INTO tickets (id, seq, name, kind, status, created_at, called_at, done_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)"
  );
  const event = db.prepare("INSERT INTO events (at, ticket_id, type, payload) VALUES (?, ?, ?, ?)");

  // Three already-served tickets, so the done column and the "served today" count are real.
  const served = [
    ["t_seed_a1", 1, "Zainab Malik", "helpdesk", 52, 49, 46],
    ["t_seed_a2", 2, "Omar Farooq", "library", 47, 44, 41],
    ["t_seed_a3", 3, "Fatima Noor", "accounts", 39, 36, 33],
  ];
  for (const [id, seq, name, kind, c, ca, d] of served) {
    insert.run(id, seq, name, kind, "done", minutesAgo(c), minutesAgo(ca), minutesAgo(d));
    event.run(minutesAgo(d), id, "done", JSON.stringify({ code: store.ticketCode(seq, kind) }));
  }

  // Six waiting, deliberately spread over the three reasons for visiting the desk.
  NAMES.forEach(([name, kind], i) => {
    const seq = 4 + i;
    const id = "t_seed_w" + seq;
    const created = minutesAgo(28 - i * 4);
    insert.run(id, seq, name, kind, "new", created, null, null);
    event.run(created, id, "taken", JSON.stringify({ code: store.ticketCode(seq, kind), name }));
  });

  const last = 3 + NAMES.length;
  db.prepare("INSERT INTO meta (key, value) VALUES ('seq', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value")
    .run(String(last));
  return last;
}

module.exports = { seed };

if (require.main === module) {
  console.log("seeded up to seq", seed(true));
}
