# Turnboard — live queue board

**ICT Lab — Final Project**
Muhammad Ali Shayan · 20261-42936 · BS Computer Science

A token queue for a busy help desk. A student takes a token at the kiosk, the desk calls the next one,
and every open browser updates from the server within milliseconds — no refresh, no polling, no
frameworks. The whole project is one Node process with **zero npm packages**.

## Run it

```
node server.js
```

Then open **http://127.0.0.1:8123** (or double-click `run.bat`).

| View | URL | Who uses it |
| --- | --- | --- |
| Board | `/#board` | projected in the room; also has the desk buttons, so one window demos the whole loop |
| Desk | `/#desk` | the person serving: call next, mark done, skip |
| Kiosk | `/#kiosk` | a student taking a token |

Open the kiosk in a second tab and take a token while watching the board: it appears without a refresh.
That is the server pushing, not the page asking.

### Reset the demo data

```
curl -X POST http://127.0.0.1:8123/api/reset
```

## How it is built

```
server.js     node:http router, JSON body reader with a 64 KB cap, static files confined to public/,
              and the SSE hub (one frame per change, sent to every open tab)
db.js         node:sqlite schema, guarded state transitions, snapshot builder
seed.js       hand-written demo data, seeded only when the database is empty
public/       index.html + style.css + app.js (one page, three views, no dependencies)
docs/         screenshots of the three views
```

### Data model

`tickets(id, seq, name, kind, status, created_at, called_at, done_at, idem_key)`
`status ∈ new → called → done | skipped`

`events(id, at, ticket_id, type, payload)` — append-only strip of what happened, shown at the bottom.
`meta(key, value)` — holds the sequence counter, so a restart continues from the last number instead
of reissuing 001.

### Endpoints

| Method | Path | Behaviour |
| --- | --- | --- |
| GET | `/api/state` | one snapshot: counts, waiting, called, done, recent events |
| GET | `/api/stream` | SSE; sends a snapshot on connect and after every change |
| POST | `/api/tickets` | `{name, kind}` + `Idempotency-Key` → 201, or 200 replaying the same ticket |
| POST | `/api/call-next` | 200 with the next ticket, or 409 `queue_empty` / `already_advanced` |
| POST | `/api/tickets/:id/done` | 200, or 409 `invalid_transition` |
| POST | `/api/tickets/:id/skip` | 200, or 409 `invalid_transition` |
| POST | `/api/reset` | wipes and reseeds the demo |

## The four rules that are actually enforced

1. **One ticket, not two.** A double-click on "Take a token" sends the same `Idempotency-Key`; the
   `UNIQUE` constraint on `idem_key` makes the retry return the existing ticket with 200.
2. **The queue cannot skip or repeat.** `call-next` is a single guarded
   `UPDATE ... WHERE id = ? AND status = 'new'`; `changes === 0` means somebody else won the race and
   the loser gets 409, never a second "now serving".
3. **No finishing what was never called.** `done`/`skip` only accept a ticket in `called`, so the same
   ticket cannot be closed twice.
4. **The number survives a restart.** `seq` lives in `meta` and is bumped inside `BEGIN IMMEDIATE`, so
   killing the process and starting it again continues the queue.

## Things a teacher can break in 30 seconds

- Press "Call next" twice, or in two tabs → 409 `already_advanced`, queue unchanged.
- Call next with an empty queue → 409 `queue_empty`; the board says "no one is waiting".
- Press Done twice → 409 `invalid_transition`.
- Submit a blank name → 400 naming the field; a 300-character name → 400.
- Refresh mid-session → the ticket is still there and the stream reconnects.
- Kill the server, restart → the queue and the next number are still correct.

## Viva answers, short

- **Why SSE and not WebSockets?** The desk only needs server → browser messages. SSE is about twenty
  lines on the built-in `http` module and `EventSource` reconnects by itself; a WebSocket needs an
  upgrade handshake, framing and ping/pong for the same result.
- **Why send the whole state instead of a diff?** A snapshot is idempotent, so a browser that missed
  three frames is still correct. Diffs need a per-client cursor and a replay log.
- **Where is the race between two "Call next" presses removed?** In the `WHERE` clause of the
  `UPDATE` inside a `BEGIN IMMEDIATE` transaction, not in an `if` before it.
- **Why a database rather than an array in memory?** Because the first thing that would happen in the
  demo is a restart, and an array would forget every ticket.

## Limitations

- One desk, one queue. There is no per-counter separation, no appointments and no login.
- Tickets are in memory of the queue for the day; there is no archive view beyond the last eight.
- Numbers are per service prefix (H/L/A) but order globally, which is deliberate for a single desk.

## Screenshots

`docs/ui-board.png`, `docs/ui-desk.png`, `docs/ui-kiosk.png`.
