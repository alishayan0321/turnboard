# Turnboard

A live token queue for a university help desk. A student takes a token at the kiosk, the desk calls the
next one, and every open browser updates from the server in milliseconds — no refresh, no polling, no
frameworks, **no npm dependencies**.

![The board view](docs/ui-board.png)

Built for the ICT Lab final project by **Muhammad Ali Shayan** (20261-42936), BS Computer Science.

## Run it

```
node server.js
```

Open **http://127.0.0.1:8123**. On Windows, `run.bat` does the same and opens the browser.

Requires Node.js 22 or newer (uses built-in `node:sqlite`; developed on v26.13.1).

| View | URL | Who uses it |
| --- | --- | --- |
| Board | `/#board` | what the room sees; the desk buttons live here too, so one window demos the entire loop |
| Desk | `/#desk` | the person serving: call next, mark done, skip |
| Kiosk | `/#kiosk` | a student taking a token |

Open the kiosk in a second tab, take a token, and watch the board pick it up without a refresh —
that is server push, not client polling.

Reset the demo data at any time:

```
curl -X POST http://127.0.0.1:8123/api/reset
```

## Screenshots

| Patient | Doctor | Public screen |
| --- | --- | --- |
| ![Patient](docs/role-patient.png) | ![Doctor](docs/role-doctor.png) | ![Screen](docs/role-screen.png) |

## Three waiting rooms, one engine

The same server drives three role-specific pages. They are not skins of one screen: each one has its
own layout system, its own data exposure and its own controls.

| Page | Who opens it | Shows | Can do |
| --- | --- | --- | --- |
| `patient.html` | the person waiting, on a kiosk or phone | a form, then one large token and how many are ahead | create a token (idempotent) |
| `doctor.html` | the doctor or reception desk | the full queue **with names**, waiting time per patient, who is in the room | call next, mark the visit done, mark a no-show, **remove a row from the queue** |
| `screen.html` | the corridor screen everyone reads | **numbers only** — current token, the next eight tokens, recently called | nothing; it is read-only |

That split is deliberate and is the part worth defending in a viva: **names never reach the public
screen.** `screen.html` fetches `/api/state` and writes only `code` fields into its DOM, so a patient's
name cannot appear on a projector even by accident. `doctor.html` is the only page that renders names,
and `DELETE /api/tickets/:id` lets the desk remove a ticket that should not exist (wrong department,
patient left, duplicate) — the server refuses to delete anything that is not still `waiting`, so a
served record can never be erased from the history.

Captured at 1366×900: `docs/role-patient.png`, `docs/role-doctor.png`, `docs/role-screen.png`.

### How the pages differ technically

| Page | The layout technique doing the work |
| --- | --- |
| patient | registered `@property` number mark, View Transitions between form and ticket, `:has()` on an empty field |
| doctor | container queries per panel, `subgrid` rows that stay aligned, inline confirm that expands inside the row it belongs to |
| screen | container-query type scale (`clamp` + `cqi`), subgrid queue, masked recent-calls strip, `@property` pulse on the newest call |

## How it works

```
public/  index.html, style.css, app.js   one page, three views, no dependencies
server.js                               node:http router, JSON bodies, static files, SSE hub
db.js                                   node:sqlite schema, guarded transitions, snapshots
seed.js                                 demo data, seeded only when the database is empty
```

The server keeps one snapshot of the queue and pushes it to every connected browser whenever the queue
changes. The client renders that snapshot and nothing else, so a tab that missed three frames is still
correct on the next one.

### Data model

```
tickets(id, seq, name, kind, status, created_at, called_at, done_at, idem_key)
    status: new -> called -> done | skipped
events (id, at, ticket_id, type, payload)     append-only strip shown at the bottom of the board
meta   (key, value)                           holds the sequence counter
```

The sequence counter lives in `meta`, so restarting the process continues the queue instead of
reissuing 001.

### Endpoints

| Method | Path | Result |
| --- | --- | --- |
| GET | `/api/state` | one snapshot: counts, waiting, called, finished, recent events |
| GET | `/api/stream` | `text/event-stream`; a snapshot on connect and after every change |
| POST | `/api/tickets` | `{name, kind}` plus an `Idempotency-Key` header → 201, or 200 for a replay |
| POST | `/api/call-next` | 200 with the next ticket, or 409 `queue_empty` / `already_advanced` |
| POST | `/api/tickets/:id/done` | 200, or 409 `invalid_transition` |
| POST | `/api/tickets/:id/skip` | 200, or 409 `invalid_transition` |
| DELETE | `/api/tickets/:id` | removes a `waiting` ticket → 200 `{removed}`; 409 if it was already called, 404 if gone |
| POST | `/api/reset` | wipes and reseeds the demo |

## What the server guarantees

1. **One ticket per press.** The kiosk sends an `Idempotency-Key`; `idem_key` is `UNIQUE`, so a
   double-click or a retried request returns the existing ticket with 200 instead of issuing a second one.
2. **No skipped or repeated numbers.** `call-next` is a single guarded
   `UPDATE ... WHERE id = ? AND status = 'new'` inside `BEGIN IMMEDIATE`. If `changes === 0`, another
   request won the race and this one gets 409.
3. **Nothing is finished before it is called.** `done` and `skip` accept only a ticket in `called`.
4. **The number survives a restart.** `seq` is bumped in the same transaction as the insert.

## Try to break it

| Action | Expected |
| --- | --- |
| Press "Call next" twice, or in two tabs | 409 `already_advanced`, queue unchanged |
| Call next on an empty queue | 409 `queue_empty`, board says "no one is waiting" |
| Press Done twice on the same ticket | 409 `invalid_transition` |
| Submit a blank name, or a 300-character name | 400 naming the field |
| Refresh mid-session | ticket intact, stream reconnects |
| Kill the server and restart | queue and next number still correct |

## Tests

```
node test.js
```

The smoke test starts the real server on a throwaway database and presses the same buttons a browser
would: it checks the queue head, the double-call refusal, the double-finish refusal, idempotent ticket
creation, both 400s, that the SSE stream pushes a frame on connect, and that the queue survives a
restart. Eleven checks, exit code 0 when they all hold.

## Design decisions worth defending

- **SSE instead of WebSockets.** The desk only needs server → browser messages. SSE is twenty lines on
  the built-in `http` module, and `EventSource` reconnects by itself; a WebSocket needs an upgrade
  handshake, framing and ping/pong for the same result.
- **Snapshots instead of diffs.** A snapshot is idempotent. Diffs would need a per-client cursor and a
  replay log to survive a dropped connection.
- **The race is removed in SQL, not in JavaScript.** `BEGIN IMMEDIATE` plus a guarded `UPDATE` means
  there is no read-then-write window between two requests.
- **A database rather than an in-memory array.** The first thing a demo does is restart, and an array
  would forget everything.

## Limitations

- One desk, one queue: no per-counter separation, no appointments, no authentication.
- History stops at the last eight finished tickets; there is no archive view.
- Numbers are prefixed per service (H/L/A) but ordered globally, which is deliberate for a single desk.

## The five pages

`/` is the picker. Each console is the same `console.js` with a different `data-kind`,
so a token only ever appears at the desk it was asked for:

| Page | Queue it owns | Token prefix |
| --- | --- | --- |
| `patient.html` | creates tokens for any of the three | — |
| `doctor.html` | General OPD | `O-` |
| `pharmacist.html` | Pharmacy | `P-` |
| `librarian.html` | Library | `L-` |
| `screen.html` | read-only, every number, never a name | — |

Adding a fourth desk is one kind in `db.js`, one `<select>` option, and a 30-line HTML
shell with `data-kind` — no new logic.

## Theme

Light is the default on every page. The Dark button in each header flips the page and remembers the
choice in localStorage; the choice is applied before first paint, so there is no flash.

## Licence

MIT — see [LICENSE](LICENSE).
