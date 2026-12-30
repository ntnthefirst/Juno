# Decisions

The choices everything else assumes. One entry per decision: what was chosen, and
the reason that would have to stop being true for it to change.

---

## 1. Electron + React + TypeScript + Vite

Mirrors `parrel-cockpit-desktop`, which already works, ships and has CI. A second
desktop stack would mean learning two sets of traps for no gain.

## 2. The services layer is the API. IPC and MCP are thin adapters.

**The most important rule in the project.** Every capability is implemented once,
in `electron/main/services/<domain>.ts`. Two adapters sit on top and neither is
allowed to contain logic:

```
electron/main/services/clients.ts     <- the only place client logic exists
electron/main/ipc/clients.ts          <- thin: unwraps args, calls the service
electron/main/mcp/clients.ts          <- thin: declares the tool, calls the service
```

Consequences, all intentional:

- Anything the UI can do, an agent can do, on the day the feature ships.
- An automation is a recorded sequence of service calls, not a second engine.
- Writing a feature twice, once for the UI and once for the agent, is a bug.

If a service function is hard to expose as an MCP tool, the service has the wrong
shape. Fix the service, don't special-case the adapter.

## 3. SQLite via better-sqlite3, typed with Drizzle

**Amended by decision 18**, which swapped the driver for `node:sqlite` behind a shim and kept Drizzle.

Local file, synchronous API, no server, no daemon. Drizzle gives a typed schema
and generated migrations, which matters because the schema is large and most of
the code is written against it.

Migrations are committed and run forward on launch. Never edit a migration that
has been applied on a real machine; add a new one.

**Amended:** before a launch applies a pending migration to a database that has
data, a `VACUUM INTO` copy goes to the backups folder (`juno-before-update-*`, last
three kept), and a failed copy stops the launch.

## 4. Every row: UUIDv7 id, `owner_id`, `created_at`, `updated_at`, `deleted_at`

Non-negotiable, on every table, from the first migration.

- **UUIDv7**, not autoincrement: two machines syncing integer ids is unfixable.
  v7 over v4 because it is time-sortable, so it indexes well.
- **`owner_id`** even while there is exactly one owner. It is the column that
  decides who sees what the day a colleague or a sync server appears.
- **`deleted_at`** soft deletes: a sync that hard-deletes cannot distinguish
  "deleted" from "not yet received".
- **UTC ISO-8601** for every timestamp. Local time is a display concern only.

Retrofitting any of these is a rewrite. Adding them now is four columns.

## 5. Local-first, and offline is the normal case

The SQLite file is the source of truth, always. Mail is pulled down and stored
locally; the app opens and works with no network. Anything remote is a sync that
reconciles into local state, never a read the UI blocks on.

This is also what makes the app free to run: there is no server to pay for.

## 6. Credentials never touch the renderer or the database

Mail passwords and tokens go in Electron `safeStorage` (Windows DPAPI, macOS
Keychain), keyed by account id. The database stores a *reference*, never a secret.
Every network call using a credential is made in the main process.

The renderer says "sync account X". It has no API that returns a password. This
mirrors the model already proven in `parrel-cockpit-desktop`.

Nothing account-related belongs in the build: no `.env`, no `electron-builder`
entry, no CI secret. Accounts are data the user enters at runtime. Only the
code-signing certificate and the update-feed URL are build configuration.

## 7. Mail: imapflow + mailparser + nodemailer

Maintained, promise-based, and they do not assume a browser. Sync is read-only
first: pull, store, display, link to a client. Composing and sending come later,
as a separate phase, because they are separate risk.

## 8. Documents: docxtemplater, Electron `printToPDF`, pdf-lib

- **docxtemplater** fills the existing `.docx` contracts with placeholders. The
  templates stay editable in Word, which matters because they are legal text.
- **`printToPDF`** renders HTML templates to PDF using the Electron already
  present. No headless browser, no LibreOffice, no extra binary.
- **pdf-lib** stamps a signature PNG onto a PDF and writes the audit page as a
  `.cert.pdf` beside it, so the signed file ends where its author ended it.

**Signing scope:** a signature image plus timestamp plus audit trail. That is
appropriate for low-stakes and internal documents. It is *not* a qualified
electronic signature under eIDAS. Do not claim in the UI or the docs that it is.
High-stakes contracts keep going through a provider. Decision 38 adds an
optional cryptographic signature on top of the stamp and keeps that sentence
true.

## 9. No invoicing, no payments, ever

Juno reminds you to invoice and tracks what is owed. It does not generate,
number, or send invoices, and it never moves money. Invoicing carries legal
requirements that vary by country and change; a reminder that points at the real
accounting tool carries none of them.

This is a scope boundary, not a missing feature. Keep it.

## 10. Fonts are bundled, not fetched

Inter and JetBrains Mono ship inside the app. A `<link>` to Google Fonts is a
network dependency in an application whose whole promise is that it works
offline, and it leaks a request to a third party on every launch.

## 11. Calendar is local, with import before sync

Own tables, `rrule` for recurrence, `ical.js` for `.ics` import and export.
CalDAV is a later, additive phase. A local calendar tied to project deadlines is
useful long before two-way sync is.

## 12. `.claude/` is committed

Unlike the client website kit, where it is gitignored to keep an AI out of a
client's repo, here the rules are part of the project and worth versioning.

The **no AI attribution in git history** rule still applies. See
[../.claude/rules/git.md](../.claude/rules/git.md). Commits should read as though a
developer wrote them, because the decisions in them are the developer's.

## 13. Licence: all rights reserved, permanently

The repo has no `LICENSE` file, which means default copyright, meaning all
rights reserved. That is not a placeholder waiting on a decision: it is the
decision. A company must not be able to take Juno, host it, and sell it back,
and a permissive licence is the one thing that is easy to grant and impossible
to take back once someone has built on it.

If the repo goes public later, it goes public still unlicensed. Public without
a `LICENSE` file remains "look, don't reuse" under copyright law; nothing about
visibility changes what this decision settled.

## 14. Theme is a three-state setting, not a toggle

`system`, `light`, `dark`, defaulting to `system`. A two-state toggle cannot
express "follow the OS", which is what most people want most of the time.

The choice is an application setting, not a database row, because it belongs to
the installation rather than to the data. It is applied by setting `data-theme`
on `<html>`, and the main process sets `nativeTheme.themeSource` to the same
value so the title bar, menus and native dialogs match. Setting only one of the
two produces a light title bar over a dark window.

The order matters as much as the pair. The pages go first: the main process
sends the theme to every window, each applies it with transitions held off and
answers after the frame that shows it, and only then are `themeSource`, the
caption-button overlay and the window background changed
(`electron/main/windows/theme-switch.ts`). The other way round, the caption
buttons flipped a third of a second before the page did. The stored theme is
set on `themeSource` at startup, before the splash, so the first frame is
already in it.

The token cascade in `brand/tokens.css` already handles all three: `:root` is
light, the `prefers-color-scheme` block follows the OS, and an explicit
`data-theme` overrides both. Do not add a second mechanism.

## 15. The lock has three layers, and only one of them is a lock screen

The user chooses how Juno locks. Be precise about what each choice protects
against, because a lock screen over an unencrypted database is theatre.

| Layer | Protects against | Cost |
| --- | --- | --- |
| **OS account** (always on) | Another person's login on the same machine. Credentials are already in DPAPI or Keychain, tied to the OS user | None, it is the baseline |
| **Lock screen** (optional, default on) | Someone walking up to your unlocked, running laptop | Small |
| **Database encryption** (optional, off by default) | Someone who steals the machine or copies the file | Real, see below |

**The lock screen** blanks the window, drops sensitive state out of the renderer,
pauses mail sync, and requires re-authentication. Triggers: idle timeout, on
sleep or OS lock, on minimise (optional), and manually. It does **not** protect
the file on disk, and the settings screen must say so in one plain sentence.

**Database encryption** uses `better-sqlite3-multiple-ciphers` with SQLCipher,
replacing plain `better-sqlite3`. It is off by default because the trade is real:
the key must be held in memory while unlocked, a forgotten passphrase means the
data is unrecoverable, and there is no reset. Turning it on must state that in
those words and require the passphrase to be entered twice.

**Database encryption is dropped, and not built.** What it protects against, a
stolen laptop or a copied file, is what BitLocker and FileVault already cover
for the whole disk, and they are on by default on most machines Juno runs on.
Building it would also mean leaving `node:sqlite` (decision 18) for a SQLite
that can do SQLCipher. The two layers that exist are the OS account and the
lock screen. Revisit only if Juno ever syncs the file off the machine.

**Unlock methods**, in order of how much work they are:

- **Passphrase.** Argon2id, per-install random salt, parameters stored alongside.
- **PIN.** Convenience only. Rate-limited, with a lockout that escalates.
- **Windows Hello / Touch ID.** Touch ID is reachable through
  `systemPreferences.promptTouchID()`. Windows Hello needs a native module, so it
  is the most expensive option and should be last.

**The rule that keeps a PIN from being a hole:** a PIN is never the key-derivation
input for database encryption. The encryption key is random, generated once, and
stored wrapped by `safeStorage`. The PIN or the biometric unwraps it. A four-digit
PIN used directly as a KDF input is brute-forceable offline in seconds, and doing
this correctly costs one extra indirection.

Lock state lives in the main process. A renderer that believes it is locked is a
renderer that can be told it is not.

## 16. Reference data ships seeded, stays editable, and is never hard-deleted

Document types, statuses, labels, reminder presets and email templates all arrive
with sensible defaults on first run, so the app is usable before it is
configured. All of them are editable, and each set can be reset.

Every row in a seeded set carries:

| Column | Why |
| --- | --- |
| `is_system` | It shipped with Juno, rather than being user-created |
| `hidden_at` | The user "removed" it. See below |
| `sort_order` | The user's ordering, not the shipped one |
| `seed_key` | Stable identifier, so an upgrade can update the right row |
| `customised_at` | Set on first edit. An upgrade must not overwrite an edited row |

**Removing a system row hides it, it does not delete it.** A status that twelve
documents already point at cannot be deleted without either breaking those rows
or silently rewriting history. Hidden means: not offered for new records, still
rendered correctly on the records that already use it. The same applies to a
user-created row once anything references it.

**Reset** is per set ("reset statuses") and also global. It restores system rows
to their shipped values, clears `hidden_at` and `customised_at`, and asks
separately what to do with user-created rows, because deleting someone's own
labels without asking is not a reset, it is data loss.

**Upgrades** carry a `seed_version`. A new version may add rows and may update
rows whose `customised_at` is null. It may never touch an edited row, and it may
never resurrect a hidden one.

**Mail templates stopped being seeded.** The four that shipped were
`contract_cover`, `project_kickoff`, `invoice_due` and `hosting_renewal`. Their
definitions left the code: an install that has them keeps the rows exactly as
they are, since nothing adds, updates, hides or removes them any more, and a new
install never gets them. A first install, meaning a settings file that has never
seeded the set and a table with no row in it, is given one example laid out on
the canvas instead. It is written by `create` like any template, so it is not a
system row: it is the owner's from the start, a delete is a delete, and nothing
brings it back. Nothing may point at a mail template by key, because most
installs will not have the one you want.

**Document templates stopped being seeded, the same way.** The five that shipped
were `nda`, `development_agreement`, `hosting_agreement`, `project_scope` and
`addendum`, all invented and none reviewed. Their definitions left the code: an
install that has them keeps the rows exactly as they are, and a new install
never gets them. A first install, meaning a settings file that has never seeded
the set (`documentTemplateSeedVersion`) and a table with no row in it, is given
one example laid out on the page editor's model, with inputs and two pages. It
is written by `create`, so it is not a system row, it starts unreviewed like
every template, and a delete is a delete. Nothing may point at a document
template by key.

## 17. Phase 0 derives the lock secret with scrypt, not Argon2id

Amends decision 15. `crypto.scryptSync` is in the Node standard library, so it
adds no native module, no ABI rebuild and no prebuilt-binary risk to the one
phase that has to boot before anything else can be built on it. scrypt is
memory-hard and is a legitimate choice for this.

The lock screen is layer 2: it stops someone using the running machine. Database
encryption, which is where key derivation actually carries weight, is out of
scope for now and named as such in the plan.

**Revisit when encryption lands.** At that point move to Argon2id via
`@node-rs/argon2`, which is a NAPI binding and therefore does not need rebuilding
against Electron's ABI. Migrate existing hashes by re-deriving on next successful
unlock, and store the algorithm and its parameters next to the hash from the
start so that migration is possible at all.

## 18. Storage is `node:sqlite`, with a shim so Drizzle can drive it

Amends decision 3, which named `better-sqlite3`.

`better-sqlite3` compiles through `node-gyp`. The development machine has Visual
Studio 2026 without the C++ workload and no Windows SDK, so `npm install` fails
at `find VS`. A compiler would also mean rebuilding against Electron's ABI on
every Electron bump, which is already listed as a trap in
[../.claude/rules/verify.md](../.claude/rules/verify.md).

`node:sqlite` is in the Node standard library. It is synchronous, which is the
property decision 3 actually wanted, needs no compilation, has no ABI to
mismatch, and keeps `.node` files out of the packaging problem entirely. It also
means the project builds on a machine with no compiler, which matters if Juno
is ever handed to another small business owner.

Verified before adopting: Electron 41.10.7 bundles Node 24.18.0 with `node:sqlite`
present and SQLite 3.53.1, and a real query ran inside Electron.

**Drizzle has no `node:sqlite` driver.** A small shim in
`electron/main/db/node-sqlite-shim.cjs` presents the `better-sqlite3` interface
over it, so `drizzle-orm/better-sqlite3` can be used unchanged. Only two things
need translating: `stmt.raw(bool)` becomes `stmt.setReturnArrays(bool)`, and
`db.transaction(fn)` is implemented with `BEGIN` / `COMMIT` / `ROLLBACK`. Both
were verified by inspecting the real method surface inside Electron.

`drizzle-orm/sqlite-proxy` was the supported alternative and was rejected: it
forces an async API and supports transactions poorly, which is a worse trade than
a shim over an interface that has been measured rather than assumed.

**What would reverse this:** `node:sqlite` leaving experimental with a breaking
change, Drizzle shipping a real `node:sqlite` driver (switch to it), or the
project needing SQLCipher (decision 15), which `node:sqlite` cannot do. That last
one is the important one: **turning on database encryption means revisiting this
decision**, and the likely answer then is `@libsql/client`, which ships prebuilt
NAPI binaries and supports encryption without a compiler.

Pin Drizzle's minor version and read its changelog before upgrading, because the
shim depends on how its better-sqlite3 session calls the driver.

## 19. Templates are HTML, rendered to PDF. `.docx` is an export, not the source.

Amends decision 8, which had `docxtemplater` filling the existing `.docx`
contracts and `printToPDF` rendering HTML templates, without saying how a filled
`.docx` was supposed to become the PDF that gets signed.

It cannot, without an external converter. Turning `.docx` into PDF means
LibreOffice, a print service, or a paid API. LibreOffice is a several hundred
megabyte dependency that has to be installed separately and driven by spawning a
process, which breaks the promise that Juno is one installer that works
offline. There is no pure-JavaScript `.docx` to PDF renderer worth trusting with
a contract's layout.

So the canonical template body is **HTML**, with a small documented placeholder
syntax. The pipeline is one path, entirely inside Electron:

```
template HTML + record data  ->  rendered HTML
rendered HTML  ->  printToPDF  ->  PDF
PDF + signature PNG  ->  pdf-lib  ->  signed PDF with an audit page
```

What this costs: the legal text is edited as HTML rather than in Word. That is a
real loss for a non-technical owner and an acceptable one here, since the person
editing it writes software. Templates are stored in the database and edited in
the app, so a text editor is not required either.

What it buys: one rendering path, no external binary, identical output on every
machine, and page layout that is actually controllable, which Word round-trips
are not.

`.docx` is not gone, it is demoted. Importing one to bootstrap a template body,
and exporting a generated document as `.docx` for a client who asks, are both
reasonable later additions. Neither is on the path to a signed PDF.

**Client data is escaped on the way into the template.** A client called
`<script>` or a note containing HTML must not become markup. The renderer escapes
every substituted value, and a template that genuinely needs markup in a value
has to opt in per field.

## 20. Mail bodies are sanitised with sanitize-html and shown from their own origin

`.claude/rules/security.md` asks for a maintained sanitiser and names DOMPurify
as the obvious choice. DOMPurify needs a DOM, which in the main process means
jsdom, a large dependency whose only job here would be to host the sanitiser.
`sanitize-html` parses with htmlparser2, needs no DOM, and is configured by
allow-list. It is used with `parseStyleAttributes` off and the style
declarations inspected by hand, because postcss rejects the odd but harmless
markup mail clients produce.

The sanitised body is not handed to the renderer as a string. It is served as a
complete document over `app://mail/message/<id>` with its own
Content-Security-Policy header (`default-src 'none'`, inline styles, `data:`
images, and `https:` images only when the person asked for them on that one
message), and the reader shows it in a frame with an empty `sandbox`. The main
window's policy allows `frame-src app://mail` and nothing else. So a body is
four layers away from the application: the sanitiser, the frame's own origin,
the frame's own policy, and the sandbox. Links inside the body do not navigate;
their targets are listed under the frame and opened through the shell after a
protocol check.

One consequence: the main window's `onHeadersReceived` must not stamp the
application policy onto `app://mail` responses, because that policy carries
`frame-ancestors 'none'` and would block the frame. The smoke run found this.

**What would reverse this:** sanitize-html going unmaintained (switch to
DOMPurify over a lightweight DOM), or Electron gaining a way to give a frame its
own policy without a second origin.

## 21. Mail search is FTS5, kept in sync by triggers, in the migration

`data.md` section 7 says full-text search is a separate FTS5 virtual table kept
in sync by the service. The table exists (`mail_messages_fts`), but it is kept
in sync by three triggers on `mail_messages` rather than by service code,
because a service that forgets to update the index in one code path produces a
message that exists and cannot be found, and nothing tells you. Triggers cannot
forget.

Drizzle cannot declare a virtual table or a trigger, so both are appended by
hand to the generated migration, `0003_mail.sql`, after the generated part. A
future `drizzle-kit generate` does not know about them and will not drop them,
because it diffs schema snapshots, not the database.

The FTS table is standalone rather than an external-content table over
`mail_messages`, because external content needs a stable integer rowid and a
table with a text primary key can have its implicit rowids renumbered by
`VACUUM`. The cost is that subject, text body and sender are stored twice. The
HTML body is not indexed at all.

Ranking has a shape SQLite insists on: `bm25()` and `snippet()` only work in
the query that runs the MATCH, and the planner flattens a plain subquery into
the surrounding join, which breaks that. The ranking lives in a `materialized`
CTE for that reason, and `mail-threads.ts` says so.

## 22. Sending is a queue with a gate, and the gate is a state

**Amended by decision 43.** An agent no longer asks to send at all. The state
table below is still how a message gets queued, but the `pending` route for an
agent, `approve` and `gatedInService` are gone.

Phase 4 sends mail, and `mcp.md` section 4 says a tool that sends requires a
person's explicit confirmation, enforced in the service, never in the adapter.
That rule became a table rather than a flag.

`mail_outbox` holds every composed message with a state: draft, pending,
queued, sending, sent, failed, cancelled. The sender reads `queued` and nothing
else. A message reaches `queued` through exactly two service functions.
`requestSend(id, { actor })` queues it when the actor is a person and parks it
in `pending` when the actor is an agent; `approve(id)` moves pending to queued.
The IPC adapter says `actor: "user"` because it is only reachable from the
window; the MCP tool says `actor: "agent"`; and `approve` has an IPC channel and
no MCP tool, so nothing an agent can call ever produces a queued row. The actor
is the one thing an adapter states, and it is a fact about the caller rather
than a decision.

Three consequences that follow from the state being the gate:

- A pending message edited by a person becomes that person's draft again, so an
  agent's request cannot be approved with different words than the agent asked
  for.
- A failed message is retried under the same Message-ID, without a second
  approval, because it was approved once and the retry is the same message.
- A template gap (`[ontbreekt: ...]`) is refused at the gate, not at render
  time, so no path from any adapter sends a placeholder to a client.

The message bytes are built once with nodemailer's MailComposer, sent as raw
bytes with an explicit envelope, and those same bytes are appended to the
account's Sent folder. Building twice would produce two messages that differ
in boundaries and dates and look, to a phone, like two messages. The append is
the one IMAP write in the project and lives beside the read-only source
interface rather than on it, so the phase 3 promise stays enforced by the type.

**What would reverse this:** a second sending channel (a queue in a cloud
worker, say) that could not share the SQLite row as its source of truth. Then
the gate would have to move to wherever the queue lives, and decision 5 would be
the first thing to reopen.

## 23. A calendar event is a wall clock in a zone, and exceptions are rows

Phase 5 stores `start_local` and `end_local` as `YYYY-MM-DDTHH:MM:SS` with no
zone suffix, beside an IANA `timezone`, and keeps `start_utc`, `end_utc` and
`series_end_utc` only as an index for range queries. The original plan had
sketched `starts_at` and `ends_at` as instants with a zone beside them; that
shape is wrong for the one case the phase exists for. "10:00 every Tuesday in
Brussels" is at 08:00Z until the clocks change and 09:00Z after, so a rule
expanded from an instant lands every later occurrence an hour off. Expansion
therefore runs in floating time, on the wall-clock values, and each occurrence
is converted to an instant with the event's zone afterwards. `Intl` does the
conversion; there is no zone table to bundle and no native module.

Exceptions live in `calendar_event_exceptions`, keyed by the wall-clock start
the rule produced, rather than in an `exdates` column and self-referencing
override rows. One row per changed occurrence carries `cancelled` or the
fields that differ, which is exactly what `EXDATE` and `RECURRENCE-ID` say in
a file, so import and export are a mapping rather than a translation. Editing a
series is three shapes and only three: `this` writes an exception, `following`
splits the series (UNTIL on the old master, a fresh master from the split with
the exceptions carried across), `all` changes the master and shifts the
exception keys by the same delta. The question is asked in the interface and
answered in the arguments; the service never guesses.

`rrule` expands rules and `ical.js` reads and writes files, per decision 11.
`rrule`'s own `tzid` option is not used: it depends on an optional library and
misbehaves at the boundaries this decision exists to get right. Exported timed
events carry a VTIMEZONE built from what `Intl` reports for the zone, sampled
over the year and reduced to the yearly rule the transitions follow, so a
reader without its own zone table still lands occurrences on the right hour.

**What would reverse this:** a sync target that owns the recurrence model
(CalDAV expands on the server; Google's API returns instances). Then Juno's
expansion becomes a cache of the server's and the exception rows become the
server's overrides, and the file boundary in `calendar-ics.ts` becomes the sync
boundary instead.

## 24. The agent reaches Juno through a bridge, and the gate is a table

The MCP server could not be the app. The database is open in the main process
and only there, the app takes a single-instance lock, and two processes on one
SQLite file is the corruption this project has avoided since decision 3. An
MCP client also insists on spawning its server itself and talking to it over
stdio, which a long-running window cannot provide.

So `scripts/mcp-bridge.mjs` is the server an agent starts: a plain Node script
with no database handle and no logic, which speaks MCP on stdio and forwards
every call to the running app over a named pipe on Windows or a socket file
elsewhere. `electron/main/mcp/socket.ts` listens, `host.ts` routes, and the
per-domain files declare the tools they always did. The wire is
newline-delimited JSON, one connection per call, because both ends ship
together and an agent makes a handful of calls a minute.

Nothing listens on a network port. `mcp.json` in userData carries the address
and a random token, and a connection without it is dropped. Be honest about
what that buys: it stops something that guessed the address, not a program
already running as this user, which can read the file, and could read
`juno.sqlite` directly anyway. The lock is the control that matters, and
every call checks it before anything else.

**The confirmation gate from `.claude/rules/mcp.md` section 4 is the
`agent_actions` table.** A side-effectful tool call does not execute: it parks
with its arguments rendered for a person, and the caller gets back a pending
action rather than a result. Approving runs the handler; rejecting, expiring
or ignoring it does not. `approve` has an IPC channel and no MCP tool, for the
same reason there is no `app.unlock`: the thing being gated is what would call
it. This is decision 22's shape generalised. (An agent could once also ask to
send through the outbox, which kept its own gate; decision 43 removed that, so
every confirmed tool goes through this one.)

An automation is a stored list of those same calls. It has no interpreter: a
step is a tool name and an argument object, replayed through the same host, so
a step needing approval stops the run and waits for a person, on a schedule as
much as by hand. That is what keeps "an agent may prepare a send and may never
fire it" true when the caller is a timer.

The audit table this gate writes to is not kept forever. Rows older than six
months are purged on launch (`purgeOldEvents` in
`electron/main/services/agent-audit.ts`), except a row a still-open action
still points at, which survives regardless of age until that action closes.
This is the one hard delete in the app rather than a soft one
(.claude/rules/data.md section 6): the log is not a record anything else is
built from (the client timeline reads notes, status changes, documents and
mail directly), so retention is the owner's call and runs unattended, with no
IPC channel and no MCP tool.

`@modelcontextprotocol/sdk` is used in the bridge only, as planned. It
costs about 19 MB in the installer through dependencies the stdio path never
loads (express, hono, jose and the rest are pulled in by other transports).
Hand-rolling the protocol would save that and take on being wrong about a
protocol that is still moving.

**What would reverse this:** an MCP client that can connect to something
already running, over a local transport that is not stdio. Then the bridge
disappears and `socket.ts` becomes the server itself. Nothing else about the
shape would change, which is why the bridge holds no logic.

**Amended by decision 57.** Read, change and draft tools may be set to run without parking. Send, sign, file and delete never are, and an automation never writes unattended.

**Reversed by decision 42.** That condition was met: MCP clients connect to a
server by URL. The bridge, the pipe and `mcp.json` are gone, and the rest of
this decision (the gate, the audit table, automations) stands.

## 25. The product is called Juno, and the palette is iris on porcelain

Juno Moneta was the aspect of the goddess who warned, and whose temple on the
Capitoline housed Rome's mint. It is where the word "money" comes from. A back
office that watches the books and warns you in time is the same job, which is
the whole reason the name was chosen over a word that merely described the
software.

The rename is complete rather than cosmetic: `appId`, `productName`, the
`window.juno` bridge, the `JUNO_*` environment variables, the database
filename, the named pipe, the backup prefix and the iCalendar UID domain all
moved together. Leaving any of them on the old name would have produced two
identities for one application, and the one that decides
`app.getPath("userData")` is the one that decides whether a user's data still
exists after an update.

The palette moved with it: cool porcelain surfaces, a deep iris accent, and
brass kept for signed and sealed. The previous warm paper and document-ink blue
were fine and generic. Iris is neither warm nor corporate, it survives the dark
palette without inverting into something else, and it is far enough from every
status colour that a selected row is never mistaken for a successful one.

**What would reverse this:** a trademark conflict on the name, which is the
only reason to pay the cost of moving `userData` a second time.

## 26. Settings is a modal window, not a screen

**Amended by decision 69**, which changes the window size. The reason stands.

Settings edits the things every other screen is made of: mail accounts,
reference data, the owner profile, the lock. A settings *screen* lets someone
remove a document status in one tab while another tab is showing twelve
documents that point at it, and both views are right until one of them
refreshes.

So it is a separate window, a modal child of the main one. The operating system
refuses input to the application behind it, which is a stronger guarantee than
any disabled state drawn in the renderer, and it costs one `modal: true`. It is
a fixed size because every section is a single column of fields: there is
nothing a wider window would show.

Both windows load the same bundle and pick their shell from the URL rather than
asking over IPC, so the right one paints on the first frame and a locked
application still knows what it is drawing.

**How it is cut to fit.** Six groups down the left, and each group is made of
short pages that show one subject (`features/settings/pages.ts` lists them).
Only the group being shown unfolds its pages, so the column never has to
scroll to say where you are. A page with one section drops that section's
heading, since the page's title says it. Several lists that used to sit under
each other, like the four sets of statuses and labels, are behind a picker
instead. The window is 980 by 700, which is as tall as a small laptop screen
allows. It was one long column per tab before, and every tab overflowed.

**The search is above the groups, not in the title bar**, and it answers with a
page of its own rather than a drop-down: every result with what it does and
where it lives, the matched words picked out, the first already chosen. Typos
within one letter still land, below anything that matched as typed. Every
search entry names an anchor, and `pages.ts` says which page draws that
anchor, which is how a result opens the right page; a test holds the two
together.

**What would reverse this:** settings growing a view that has to be read
alongside the work, like a live sync log. That is an argument for moving that
one view into the app, not for dissolving the window.

## 27. One main window, and the registry owns that rule

Two windows over one SQLite file means two caches of the same rows and no way
to tell which is stale. `requestSingleInstanceLock` already stopped a second
process; `main/windows/index.ts` stops a second window in the one process, and
is the only file allowed to construct one. A second launch, a dock click and a
tray click all focus what exists.

It also holds the consequences that are easy to miss: the session's
content-policy hook is installed once rather than per window, because a second
registration silently replaces the first; locking closes the settings window,
because it holds mail accounts; and focusing the main window focuses its modal
child instead, because a disabled parent with focus looks like a frozen app.

**What would reverse this:** a genuine second document window, like a message
composed in its own window. That is a new kind of window in the registry, not a
second main window.

## 28. Updates come from public GitHub releases, and never interrupt

The repository is public, so `electron-updater` against its releases needs no
feed to host and no secret beyond the token Actions already provides. A tag
builds installers on Windows and macOS and uploads them to a **draft** release,
so nothing is downloadable while the two platforms are still uploading.

Merging into `main` is what produces the tag. The version workflow reads the
highest tag rather than `package.json`, because the two drift: a release is cut
on main and the branch it came from keeps the older number. A pull request that
bumps `package.json` past the highest tag is asking for a minor or a major, and
is taken at its word. It calls the release workflow rather than letting its own
tag push start it, because a tag pushed with `GITHUB_TOKEN` starts nothing, and
an automatic release that waited for that event would quietly never run.

Publishing used to be a person's step, and it was the one that got forgotten.
Now a last job (`scripts/release-finish.mjs`) checks the draft instead:
the build finished on both platforms, the notes are there, and every installer,
blockmap and update feed is uploaded and not empty, with both feeds naming the
version. A complete draft is published, as the latest release, or as a
pre-release when the tag has a suffix (`v1.4.0-beta.1`), which the updater
skips unless the running copy is a pre-release itself. An incomplete one is
deleted together with its tag, so nobody can install half a release and the
next merge cuts the same version again. So a merge into `main` now reaches
every installed copy; `[skip release]` in the merge commit is how something
lands without one.

Only once a release is out, `scripts/release-prune.mjs` takes the uploaded files
off every published release but the five newest. The pages, notes and tags stay,
so what changed when stays readable; nobody installs a version that old, and
each one is half a gigabyte.

The updater is quiet by design. It checks 38 hours after the last check rather
than every 24, because a whole number of days lands every check in the same few
minutes of the working day forever, and an odd interval walks around the clock
instead. The last check is persisted, so opening and closing Juno four times in
an afternoon is four launches and no extra checks. It never checks while Juno is
locked, because locked means nobody is at the keyboard and nothing unattended
runs then (decision 15). It is also the only outbound request Juno makes that
the user did not configure themselves, which is why it lives in one small file
that says so.

Settings > General owns the rest of it: the running version, what the last check
found, a button that checks now, and a toggle. With the toggle on, a release
downloads in the background and is applied when Juno is next closed, so the
following launch is the new version. With it off, nothing is downloaded until
somebody presses Install, and that press is the only thing in the app that
restarts it. The button is rate-limited to three checks a minute, shared with
the agent's `updates.check`, so neither a stuck finger nor a loop hammers the
feed. There is no MCP tool that installs: restarting the application somebody is
working in is a person's decision, the same answer as the lock.

An install is never invisible, and it never looks like an installer. A silent
installer leaves nothing on screen between Juno closing and the new version
opening, which reads as a crash, and its wizard looks like somebody else's
software. So the installer runs silent and Juno draws the wait itself: a small
update window covers the download and the shutdown, and on Windows a PowerShell
helper (`update-animation.ts`) shows the same window once Juno's process has
exited, until the new version is up. It starts early but stays hidden until
then, so the two never overlap, and it lives outside the install folder so the
update neither locks nor replaces it. Closing Juno with a downloaded update goes
through the same path rather than the library's silent install-on-quit.

The MCP bridge used to be the other thing that could stop an install: an agent
ran it from Juno's own executable, so the installer could not replace that file.
Juno wrote an `updating` marker for the bridge to see and leave. The bridge is
gone (decision 42), so nothing of Juno's runs outside Juno any more and the
marker went with it. An agent connected by URL just finds the server closed for
the length of the update.

**What would reverse this:** shipping to clients who cannot reach GitHub, or a
signing certificate arriving with its own distribution channel.

## 29. A splash window, because the first few seconds are honestly slow

Opening the database, running migrations and seeding reference data all happen
before a window can paint anything truthful. On a cold start that is a few
seconds of nothing, and Electron's own answer, a window that exists but has not
painted, is a grey rectangle.

So a small frameless window says the name and the step it is on, and closes on
the main window's `ready-to-show` rather than on its creation. It is built from
a data URL rather than a file because it has to appear before the `app://`
scheme is registered. The progress bar is indeterminate: the work behind it has
no percentage to report, and a fake one that jumps to ninety and waits is worse
than none.

**What would reverse this:** startup getting fast enough that the splash is a
flash, which would make it noise rather than an answer.

## 30. A form is a page, a question is a modal, a row is a side panel

**Amended by decision 60**, which makes a new event, client, project or reminder a small modal window.

Three shapes, and picking the wrong one is the bug this decision prevents.

**A modal answers a question with two answers.** "Delete these 14 messages?"
is a modal. It is small, it interrupts on purpose, and the only thing to do is
answer it.

**A form is a page** (`components/FormPage.tsx`). It replaces the content and
offers a way back. A modal is narrower than the screen it covers, it traps
focus away from the record being described, and a long form inside one grows a
scrollbar inside a scrollbar. It also cannot show a sequence, which is what
made this decision necessary: adding a mail account is three questions, and
they do not fit in a dialog.

**A row you are still browsing is a side panel** (`components/SidePanel.tsx`),
along the right edge, non-modal. Clicking an appointment used to put a modal
over the month it was clicked in, hiding the context that made it mean
anything and forcing a close before the next one could be opened.

The settings window stays modal, and the difference is worth holding onto:
settings changes the shape of what the rest of the application is showing, so
work behind it has to stop (decision 26). Reading an appointment changes
nothing.

Consequences:

- A screen renders a form page *instead of* its list, not on top of it, so the
  state lives at the screen. Contacts and projects moved up from the client
  detail pane for this reason: that pane is 420px of a split view.
- A form page's submit button sits in the page footer, outside the `<form>`,
  and reaches it with `form={id}`.
- Sections in the settings window own their padding, because a section that
  turns into a form page draws its header and footer against the window edges.
- A side panel closes on a click outside it, the same way it closes on
  Escape, since a modeless panel that only Escape can dismiss is halfway to
  the shape it was chosen instead of. A click on the row that opens the next
  one swaps the panel's content rather than closing and reopening it, and a
  click inside a menu, a dialog or another popover the panel opened is not
  outside it, even though that content renders elsewhere in the tree.

## 31. Server settings are guessed, and the MX record is the second guess

Adding a mail account was fourteen fields, most of which the address already
answers. `services/mail-autoconfig.ts` answers them.

Two steps, deliberately separate:

- `guess(email)` is a table of providers plus the `imap.`/`smtp.` convention.
  No network at all. It covers an address at a provider's own domain.
- `resolveByMx(email)` asks DNS who handles mail for the domain. This is the
  one that gets a business onto the right servers, because a business has its
  own domain and the domain says nothing about who runs its mail. Testing
  against a real account is what found this: `info@digistra.be` fell through
  to `imap.digistra.be`, which does not answer, while the mail lives on
  `imap.mail.ovh.net`.

The lookup is not folded into the guess because it is the only part of adding
an account that leaves the machine. It is offered when the guess had to fall
back, and a person asks for it.

**No autoconfig endpoint is fetched.** A provider's autoconfig URL is a request
to a third party announcing which mail provider this person uses, sent before
they have agreed to anything. A DNS query for a domain's MX is what sending
mail to that domain does anyway.

Nothing a guess produces is saved on its own. It fills the form in, the hosts
stay visible and editable, and the connection test settles it.

## 32. Juno writes itself into agent clients, carefully

**Reversed by decision 51.** Juno no longer writes into any client's files.

Connecting an agent meant copying JSON into a file whose path differs per
client and per platform, and merging it by hand without breaking the servers
already there. `services/agent-install.ts` does it instead, for Claude Code,
Cursor, Windsurf, VS Code, Codex and Antigravity. (Claude Desktop was in the
list while the entry was a command to start. It cannot be given an address, so
it left with decision 42, and came back by another door in decision 46.)

It edits files other programs own, so the rules are strict and they are tested:

- Nothing is written until one client is asked for by name.
- The existing file is copied to `<name>.juno-backup.json` first.
- Only the entry named `juno` is added or replaced. Every other key and every
  other server is read, kept and written back.
- **A file that does not parse is refused, never replaced.** A parse error
  almost always means a format Juno has not seen, and overwriting it would
  destroy somebody's configuration.
- The entry is the server's URL and nothing else, in the shape each client
  reads: `type` and `url`, or `serverUrl`, or `url` in Codex's table. An entry
  from the design before this one has a command and no URL, so it shows as
  configured but out of date, and Update replaces it. Nothing rewrites it
  unasked.

**Detection answers two questions, not one.** `installed` looks for the
client's own data folder or install directory; `hasConfigFile` looks for the
file Juno would write. One flag used to stand for both, and the row said "no
configuration file yet" against an installed Claude Desktop, which reads as
"Juno cannot find Claude". A client with no MCP servers of its own yet has no
file, and is still offered: writing it is what makes the client find Juno the
next time it starts. A client that is not on the machine is offered too, at the
bottom of the list and greyed.

**Codex is TOML, so it is edited as text.** `[mcp_servers.juno]` and an old
`env` table beside it are replaced in place or appended, every other line kept byte for byte,
and a file that declares `mcp_servers` on one line is refused with the entry to
paste, because a writer that cannot read a shape must not rewrite it. No TOML
dependency: one section of one format, read and written by hand, is smaller
than the dependency and cannot surprise us on a minor version.

Each row carries the product's own mark, in `currentColor` from a single path
(`src/features/agent/client-logos.tsx`), because seven names in a column are
harder to scan than seven marks. No hex in a component, so no brand colours.

The agent gets both tools. Listing reads. Connecting files something into
another application, so it waits for a person, like everything else in that
class (.claude/rules/mcp.md section 4).

## 33. An event location is suggested locally, and looked up only when asked

The same shape as decision 31, applied to `services/geocoding.ts`. Two steps,
deliberately separate:

- `suggestLocations(query)` matches against a client's stored address and
  against locations typed on past events, both already in this database. No
  network at all, so it runs on every keystroke while the field is open.
- `lookupAddress(query)` sends the typed text to OpenStreetMap's Nominatim
  search, and only when the person presses the button for it. It is never
  called as the field is typed into.

**No live geocoding while typing.** Every keystroke reaching a third party
would mean every draft of an address, including the ones never saved, leaving
the machine. That is the same reasoning as decision 31's autoconfig endpoint,
applied to a different domain.

The field stays free text regardless of which suggestion, if any, gets used.
"Online", "at the client's" or a location that resolves to nothing are all
valid: a suggestion is offered, never required, and nothing here validates
what gets saved.

## 34. The first run is a window, and the profile it fills is two lists

**Reversed by decision 113** for the window and its questions. The two lists stay.

**Amended by decision 69**, which changes the window size and the steps it asks.

Setup used to replace the shell: the whole window, six steps, one of them
eleven fields long. On any monitor wider than a laptop that read as an
application of its own rather than a few questions, and the step with the
fields in it was a form nobody would fill in twice.

It is a window now, and a small one: 760 by 620, fixed, a modal child of the
main window, the same shape settings has had since decision 26. What that buys:

- The application paints behind it. Setup is configuring something you can
  already see, rather than standing in front of an empty screen.
- The operating system refuses input to the window behind, so setup cannot be
  half-answered and forgotten.
- **Setup cannot be skipped as a whole, and most of it can be skipped a step at
  a time.** Two answers are required, the owner's name and the business name,
  because every generated document carries both and a first run that walked
  away would print them as missing values. The VAT and establishment numbers
  are optional, and appearance, the lock and mail are each skippable on their
  own step.
- There is no "Skip setup", and the window's close button quits Juno rather
  than dismissing the questions, which the first step says in one line. The
  only close the window honours is the one the flow asks for itself, so a
  close from anywhere else means quit; `before-quit` is what tells it the
  difference.

`main/windows/index.ts` is still the only file that constructs a window, and it
still allows one main window (decision 27). It now allows **one modal child at
a time**: opening setup closes settings and the other way round, because two
modal children of one parent fight over focus and on Windows the loser is not
reliably the one being looked at. When either closes, the main process focuses
the parent and sends `window.childClosed`, which is how setup finishing and a
replay asked for in settings both reach the main window. Neither child has a
channel back, and neither needs one.

The questions changed with the shape. A first run asks for a name, then a
business (name, VAT number, establishment number), then appearance, the lock
and mail. **It no longer asks for an email address or a phone number**, because
those stopped being fields:

- `OwnerProfile` carries `emails` and `phones`, each entry an id, the value, a
  label and `isPrimary`, with exactly one primary while the list is not empty.
  The service settles that invariant on every change, so no read has to guess.
- The primary is what a generated document prints. `owner.email`,
  `owner.phone` and `owner.contactName` are still what a template asks for,
  derived in `shared/owner.ts` rather than stored three times.
- An address nobody reads is worth recording. The one on the old domain, the
  one a client insists on using, the one that only forwards: the list exists
  for those, and nothing validates whether mail arrives.
- Adding a mail account records its address on the profile. It never moves the
  primary: which address a contract carries is a decision, not a side effect of
  setting up a mailbox.

`contactName`, `email` and `phone` from the old shape are carried forward on
first read, so an install that answered version 1 keeps its answers. The
version is 2, which is what asks an existing install the two questions it has
never seen.

**What would reverse this:** nothing short of setup growing into something with
its own navigation, which would make it a screen again. If it ever needs more
than one field per line, the questions are wrong rather than the window.

## 35. A project is a workspace, and the command that starts it is not an agent's to write

Projects were a name, a client, a date and a value. They are now the place a
piece of work actually lives: its links, its files, the folder it is checked out
into, and the command that starts it.

Four things were decided along the way, and each one is the kind that is
expensive to reverse.

**A project need not belong to a client.** `projects.client_id` is nullable, and
migration 0012 rebuilds the table to make it so, which is also what made the
migration runner turn foreign keys off around each file and run `PRAGMA
foreign_key_check` inside the transaction instead. A rebuild drops the parent
table, and a drop is an implicit delete of every parent row; with enforcement on
it fails the moment a document points at a project, and deferring the check does
not help because nothing lowers the counter the drop raised. The work a one-person business
does for itself takes exactly the shape of the work it does for someone else,
and requiring a client for it would mean inventing one and putting a fiction in
the client list. Every read that wants a client name joins it left; the one
place that still joins inner is the invoice suggestion in `reminders-derive.ts`,
deliberately, because there is nobody to invoice.

**Files are held one of two ways, and the user picks.** A managed file is copied
into the project's folder and Juno owns it: it moves when the folder moves, it
is backed up with the folder, and deleting the record eventually deletes it. A
linked file stays where it is and the record points at it: nothing is copied,
which is the whole reason it exists, and Juno never writes to it or deletes it.
The cost of the second kind is that moving the original breaks the record, which
is why `exists` is on every asset the service returns and why the interface
shows it rather than drawing a blank square.

**Where the managed files live is per project, and the default is the app's own
folder.** `storage_mode` is `app` or `custom`. The app's folder is under
userData, so it travels with a backup; a project carrying four gigabytes of
video wants somewhere with room on it, and that is the whole feature. Changing
it moves the files first and writes the row second, because the other order
leaves a project whose row says one folder and whose files are in another, and
nothing would ever tell you which was right. A move renames when it can and
copies when it cannot, and deletes nothing from the source until the
destination has the file.

**A command runs in a real shell, so no agent may write one or run one.** This
is the one place Juno deliberately breaks the rule in decision 2 that anything
the interface can do an agent can do, and it is worth being exact about why.
`npm run dev` and `docker compose up` are shell lines; there is no weaker
version of this feature, because anything that can start a dev server can start
anything. The confirmation gate does not help: a tool that writes a command
plus a tool that runs one is a remote shell with a dialog in front of it asking
a person to read a command line and guess. So `projects.list_commands` is
read-only and there is no tool that creates, edits, deletes or runs one.
`.claude/rules/mcp.md` section 7 already says a tool does not take a raw
statement; this is that rule applied rather than an exception to it. The panel
that writes a command says in plain words what it does, the same way the lock
settings say the lock screen does not protect the file on disk (decision 15).

A run is held in memory rather than in the database. A process is not a record:
it does not survive a restart, and writing every line a dev server prints into
SQLite would be a log file with extra steps and a database that grows while
nothing happens. Output is pushed to the window as it arrives, the tree is
killed rather than the shell alone, and `before-quit` stops everything, because
a dev server left behind by a closed app is a port nobody can explain.

Thumbnails are served over `app://asset`, a third host on the custom scheme and
therefore a third origin, which the renderer's policy allows as an image source
and as nothing else. The handler takes an asset id and resolves the path
itself, so the renderer never names a file on disk, and it refuses to serve
anything that is not one of six image types it is willing to decode. SVG is
absent on purpose: it is a document that can carry script.

**What would reverse the command rule:** a sandbox that can run a build without
the user's privileges, which Electron does not have and which a back office has
no business building. **What would reverse the storage rule:** nothing short of
Juno becoming a sync client, at which point a folder outside its own tree stops
being something it can reason about at all.

## 36. A mail template links its fonts, and Juno fetches only Google's, by name

A template can set its text in a typeface no mail client has. The message links
the stylesheet in its head and the recipient's client loads it; Apple Mail, iOS,
Outlook for Mac and most Android clients do, and Gmail and Outlook on Windows do
not load web fonts at all. So a linked font is never trusted to arrive: each one
names a fallback, sans, serif or mono, and every block that uses it is written as
`'Family', <fallback stack>`.

The hard part is the editor, not the message. The canvas is a page in Juno's own
window, and that window loads styles and fonts from Juno and nowhere else
(`.claude/rules/security.md` section 3, and decision 10 for the app's own type).
Loosening the policy for a typeface would loosen it for everything the window
shows, including the mail reader's neighbours. It stays as it is.

Instead, **for a Google font, the main process fetches it once and hands the
canvas the faces inline**, which `font-src data:` already allows.
`services/mail-fonts.ts` does this, and three things about it are the decision:

- **It is asked for a family name, never an address.** The bridge must not carry
  a URL for the main process to fetch (security.md section 2). A name that passes
  `toFamily` cannot become one, the stylesheet address is built by
  `googleFontHref`, and a font file the stylesheet points at is fetched only from
  Google's own file host. There is no path from the renderer, or from an agent,
  to making Juno fetch an arbitrary address.
- **Only the Latin files are kept.** Google splits every weight into a file per
  script, and a Dutch letter only ever needs the Latin ones.
- **It fetches only when a person adds or changes a font**, and caches for as
  long as the app runs. That is one request to Google per font, with the IP it
  comes from, which is the same thing the recipient's client does on opening the
  message. A business that would rather not ask Google at all links Bunny Fonts,
  which serves the same families from the EU, and sees the fallback on the
  canvas in exchange.

**A linked font from anywhere else is not fetched, and the canvas shows its
fallback and says so.** Fetching it would mean fetching an address somebody
typed, which is exactly what the rule above refuses. The message still links it.

**There is no MCP tool for loading a font.** What the service returns is the bytes
of a typeface for a canvas to paint with, which an agent has no use for. What an
agent does need, putting a font on a template, is the layout's `fonts` field, and
that goes through `mail.templates.update` like every other edit, parked for a
person to approve (decision 24). This is the one piece of the editor with no
agent twin, and it is plumbing for the screen rather than a capability.

Revisit if: a font source other than Google needs to show on the canvas (then it
is a second named source with a builder of its own, never a typed address), or
the window's content policy is ever loosened for another reason, in which case
this indirection should go rather than sit beside a second way to do the same
thing.

## 37. A canvas message is sent with nothing around it, and changes by media query

A mail template laid out on the canvas used to go out inside the house shell:
a tinted page, a 600 pixel card with an accent line over it, and a footer with
the business name and address. That shell was made for text somebody typed,
which has no look of its own and needs one. A canvas has a look of its own, and
the shell put a border, a margin and a footer round it that the author never
drew and could not remove.

So **a canvas is the whole message** (`canvasShell` in services/mail-html.ts).
The frame fills the reader's mail client, or is given a width and sits in the
middle, and what is drawn is what is sent. The footer's business details are
not lost: they are what the author puts in a section, and a template that wants
them has them where the author can see and style them. Hand-written templates
and plain messages keep the house shell, because it is still what makes them
look like anything.

**The message changes at narrower widths by media query**, written in the head
of the message from the breakpoints on the canvas. Media queries are the only
way an email changes with the screen, and the clients most phones open mail in
read them: Apple Mail on iOS and Gmail's app among them. Outlook on Windows does
not, and shows the default, which is why the default is a
complete design and a breakpoint only ever changes it. Every declaration in a
breakpoint is `!important`, because the message's own styles are inline, and an
inline style gives way to nothing less.

Two things about this are the decision:

- **A breakpoint holds only what it changes**, per section and per block by id,
  and starts as a copy of the widths above it. A change to the default reaches
  every breakpoint that did not change the same thing, which is what somebody
  editing a design at two widths expects, and what the media queries do anyway.
- **Only how something looks can differ by width.** The words, the links and
  the pictures are the same at every width, because a message that says
  something different on a phone is two messages, and an agent or a person
  reading one of them would not know about the other.

Revisit if: a client that matters stops reading media queries, or the house
shell turns out to be something people want back round a canvas, in which case
it becomes a section the canvas can start with rather than a frame it cannot
remove.

## 38. A stamp is placed on the page, and a digital signature is the person's own certificate

Signing opens the PDF itself, with the stamp already on it, and nothing else:
no form beside it. The stamp is a picture, a name and a time. It is dragged
into place on the page it belongs on and sized by its corner, and the name is
changed by double-clicking the stamp. Sign stamps; the chevron beside it offers
"Sign digitally", which asks for the certificate passphrase and nothing more. The window
sends fractions of the page and the main process turns them into coordinates
and writes the file, so the position the person sees is the one that is drawn.
The proportions are one file (`electron/shared/stamp.ts`) used by both sides.

**A digital signature is optional, and it is made with a certificate the person
already has.** The file is a PKCS#12 (.p12 or .pfx) from a certificate
authority. It goes into the credential store as it came, and the passphrase is
never stored: it is typed at every signature, so a signature is an act by
whoever is at the keyboard and not something an unlocked window can do alone.
It may be empty, because some certificates are issued without one.
The signature is PAdES-style, a detached CMS signature with SHA-256 over every
byte of the final file, written with `@signpdf` and `node-forge`, so a PDF
reader shows who signed and whether the file changed. A test verifies the
signature by hand and checks that changing one byte breaks it.

**It is not a qualified electronic signature, and no text says it is.** The
certificate file, the sign page and Settings each say so. A key held as a software
file is at most an advanced signature. A qualified one needs the key on a
qualified signature creation device, which is what a provider sells.

**Why not itsme or eID.** itsme signs through an agreement with itsme and a
registered client, and qualified signing through it goes via a trust service
provider. That is credentials and a contract per business, and it cannot be
built or tested from this repository. The eID card holds a key that never
leaves the card, so using it needs the card reader's PKCS#11 driver and a
native module (decision 18 is why that is not free). Neither is ruled out; the
signing step takes a certificate and a passphrase today and that is the seam
they would replace.

Two things follow from where this sits:

- **Nothing about it is an agent's.** No tool signs, and no tool touches the
  certificate. The stamp is placed in the window and the passphrase is typed
  in the window.
- **A specimen still cannot be signed**, digitally or otherwise, in the
  service.

Revisit if: a provider agreement exists (itsme or a signing service), in which
case it is a second way to obtain the signature, chosen next to the certificate
and held to the same rules; or eID signing is wanted, which is a native module
and its own decision.

## 39. A document is every file it has been, and opens as the newest

A document used to be one PDF with signatures beside it. It is now a list of
**versions** (`document_versions`): the generated or imported file, each stamped
or digitally signed copy, and every file that comes back, from a client by mail
or dropped in. Nothing is replaced and nothing is edited. `documents.pdf_path`
follows the newest version, so opening, sending and signing get the latest file
without knowing versions exist, and signing stamps the newest, which is how a
copy the client signed gets countersigned rather than the original.

**Newest is the file's own date, not the moment it arrived.** An imported file
carries its last-modified date, and a mail attachment the date of its message.
An older copy that turns up late lands between the versions it came between
instead of pretending to be the latest. The window reports a file's date; the
service refuses a date in the future and takes now instead, so a machine with
its clock wrong cannot make a file the newest for years.

**An incoming file is recognised by its text, not its bytes.** A signature, a
stamp or a re-save changes every byte and not one word, so the service reads
the text layer with pdf.js (in the main process, as a plain library) and
compares words, after taking out what Juno's own signing adds: the audit page
(on files signed before the certificate became a file of its own) and the
stamp's date line. Two files are the same document when nearly all the
words of the shorter are in the longer and the two are of a similar length.
The same bytes are recognised too, and refused as a version twice. A file with
the same name as one of the client's documents is offered as a version of it
rather than refused. The person decides every time; nothing is filed as a
version on a guess.

The window never hands over a path. It sends bytes it read from a drop or from
the main process's own picker, or the id of a mail attachment, and the service
resolves each. The agent names a file by path, through its own functions.

Revisit if: scanned PDFs with no text layer become common, which would need
OCR to be matched at all; or versions need deleting, which would need the same
care as any delete (it changes what the document opens as).

## 40. A document opens as its PDF, and older versions are read, not used

Opening a document opens the viewer (`src/components/PdfViewer.tsx`)
on the newest version, with everything else about it in a column on the right:
details, a version picker and a timeline. Picking an older version shows it and
nothing more. It never changes which version the document opens as.

The timeline is read back out of the versions and the outbox, like the client
timeline, and is not a table of its own (`services/document-timeline.ts`). A
document has no status history and the timeline does not pretend to.

**Emailing and signing use the newest version whichever one is on screen.**
The outbox attaches a document, not a version, and signing stamps the newest.
Reading an old version and then pressing either would do something other than
what is on screen, so both ask first, in a native dialog that says which
version will be used. Downloading saves the version on screen and asks the same
question. The dialog is the main process's (`confirmVersionUse`), so the window
cannot skip it by asking a different way.

The viewer draws to a canvas, so text in it cannot be selected. The file opens
outside for that.

Revisit if: an email should carry an older version on purpose, which needs the
outbox attachment to name a version and a migration to hold it.

## 41. A document template on paper fills in only what it asks for

A document template can be laid out on the mail template's canvas, on paper of
a fixed size: A3, A4, A5, A6, Letter or Legal, portrait or landscape
(`DocumentCanvas` in `electron/shared/types.ts`, the rules in
`electron/shared/paper.ts`). Every top-level container is a page exactly the
size of the sheet, its padding is the page margin, and it prints as one sheet
and clips what runs past its foot. Content does not reflow between pages on its
own, for the reason docs/editors.md gives for the page model: a clause that
moves on its own moves the signature block. The editor flags a page that runs
over and moves what runs over onto the pages after it when asked, and once on
its own after a Word file is imported.

**Nothing in such a template is filled in from a record.** Every value it
prints is one of its own declared inputs, typed by a person or by an agent when
it is used, or a picture it keeps. A placeholder naming a client, a project or
the owner is refused when the template is saved. That is what lets the PDF be
made before anybody chooses who it is for: the client is asked for afterwards,
and choosing one only decides where the document is kept. Making it again for
the client gives the same pages.

**Its pictures are files Juno keeps** (`document_template_assets`), unlike a
mail template's, which are addresses a reader's client loads (decision 36).
The canvas names one as `{{asset.<key>}}`, and rendering writes the bytes into
the document inline, so a generated document's frozen body and its PDF never
depend on a file that can move. A picture an input asks for is the picture's
bytes too, never an address Juno would fetch.

**A Word file is a way in, not a format.** Decision 19 still holds: the canvas
is the template and HTML is what prints. Mammoth reads a `.docx` into its
headings, paragraphs, lists, tables and pictures, those become canvas blocks,
and a field written `{{ name }}` becomes an input. Word's own look is not
carried across.

Templates without a canvas, the page model and hand-written HTML, keep working
exactly as before, record values included. The PDF takes its paper from the
document's own `@page` rule, so they still print on A4.

Revisit if: a document needs a value from a record again, which would need the
client chosen before the PDF. Components, which this note once named, are
decision 65.

## 42. The agent server is a URL on this machine, and a client is let in with a code

Decision 24 named what would end the bridge: an MCP client that can connect to
something already running. They can. Streamable HTTP is how Figma's Dev Mode
server works, and every client Juno configures takes a URL. So Juno now serves
MCP itself, at `http://127.0.0.1:5866/mcp`, and an agent is pointed at that
address the way it would be at any remote server. There is no bridge, no pipe,
no `mcp.json` and no process started from Juno's folder, which also ends the
install conflict decision 28 had to work around.

**The port is 5866.** It is JUNO on a phone keypad, it has no assignment in the
IANA registry, and it sits below 32768, where Linux and Windows start handing
out ports for outgoing connections. A fixed port in that range can be taken by
a browser tab at random. A development run uses 5867 so both can be open. A
person may pick another from 1024 to 32767 in Settings > MCP. If the port is
taken the server says so there and does not wander to another one, because the
URL is what clients have written down.

**It is on by default**, there is a switch for it in Settings > MCP, and each
launch shows a short notice with the address and a Copy URL button. The switch
and the port live in `settings.json`. Turning it off closes the listener and
keeps who was let in.

**A port is reachable by every program on the machine and by any web page**, so
the listener is built around who may use it:

- It binds to 127.0.0.1 only.
- A request whose Host is not a loopback name on that port is refused, which
  stops a web page reaching it through a name it controls (DNS rebinding).
- A request carrying an Origin is refused unless it is this server's own. A
  program sends none; a web page always does.
- `/mcp` answers only to a token.

**A token is handed out only after a person types a code.** The client does the
standard MCP authorisation, OAuth 2.1 with PKCE and dynamic client
registration, because the clients already speak it and so connecting one is a
URL and nothing else. The step that matters is the middle of it: the client
opens a page in the browser that shows a six digit code, and Juno shows a
prompt that does not. The person types the code from the browser into Juno.
A program that started this unasked leaves a prompt the person has no code for,
where a button to press would be answered by habit. Three wrong tries end the
request, it lapses after three minutes, at most five wait at once, and the code
is never in anything the app shows. A client is only ever sent back to this
machine or to an app address it registered, never to a web address, so the
code cannot be delivered to a server somewhere. The prompt is in both windows
because the settings window is modal and would bury it.

A client's id is its name and redirect addresses, signed with a secret kept in
`agent-connections.json`, so registering costs the server nothing and survives
a restart. A token is 256 random bits, only its hash is stored, and Settings
lists who was let in, when, and when they last used it, with a button to take one
out. A client that cannot do the handshake gets a token made by hand in the
same screen, shown once.

**This file is beside `settings.json`, not in the database**, for the reason
settings is (decision 14) and one more: restoring a backup of the records must
not bring back a token that was taken out since.

**Only a missing file starts a new one.** Starting over makes a new signing
secret and an empty list, so every client id and every token stops working at
once, and every client has to be let in again. A file another program holds
for a moment (a virus scanner, the installer during an update) is waited for,
and one that still cannot be read leaves the server answering 500, never 401,
because a 401 is what makes a client throw its token away. A file that was read
and is not a store is kept beside the new one as
`agent-connections.broken-<time>.json`.

**No tool lets a client in, makes a token or switches the server.** They are
IPC only, for the reason `approve` has no tool: the thing being gated is what
would call it. Every call still checks the lock first, and a client cannot start
the handshake while Juno is locked.

What this does not stop is a program running as this user, which can read a
client's stored token the way it could read `juno.sqlite`. The lock and the
confirmation gate are the controls that matter, as before.

The MCP server is stateless: each request is answered by a fresh server, with
no session kept, and replies are plain JSON rather than a stream. The SDK now
runs in the main process, which settles the size worry in decision 24: the
cost was already in the installer.

**Amended by decision 46**, which answers the cost below with that bridge.

**What it costs.** Claude Desktop cannot be offered. Its configuration file
takes only a program to start, and the connectors it does take are reached by
Anthropic's servers, which cannot see this machine. An entry written by the
earlier design shows as out of date until Update is pressed.

**What would reverse this:** a client class that cannot be given a URL and
matters more than the ones that can, or a reason to keep a listener from
existing at all. The first is answered by a bridge that forwards to this
address, not by a second server.

## 43. An agent writes mail and a person sends it

**Amended by decision 44.** The writing half stands: an agent's drafts open in
the editor. The half that said an agent cannot ask to send at all was reversed.
**And by decision 85:** nobody fills a template any more, so
`mail.draft_from_template` has no successor. An agent starts a styled draft
as a copy with `mail.styled.create`.

Decision 22 let an agent ask to send: `mail.send` parked a draft in `pending`
and the window showed a banner to approve or reject it. It was the right gate
and the wrong experience. A person wanted the message in front of them as if
they had written it, in the editor, and a screen that said an assistant had
prepared something and offered a yes or a no was a detour.

So an agent only writes. `mail.draft`, `mail.reply` and
`mail.draft_from_template` create a draft and the window opens it in the editor
on the mail screen, the same page a person writing mail gets. There is no MCP
tool that sends, asks to send, queues, approves or retries a send. A message
reaches `queued` through `requestSend`, which only the IPC adapter calls, when a
person presses Send. The gate is now that the route does not exist rather than
that a state holds it.

What follows from it:

- `requestSend` has no actor and `approve` is gone. `pending` stays in the type
  because older versions wrote it, and such a row opens in the editor like a
  draft; editing it makes it the person's.
- The service says who wrote a draft (`requestedBy`) and announces an agent's
  draft to the window (`onAgentDraft`). If a message is already being written,
  the new draft is left in Drafts with a notice rather than replacing the
  editor.
- A template filled by an agent is written as a plain draft with no link back to
  the template, so editing it never renders the template over the changes.
- `gatedInService` had one user and goes with it. Every tool that is not
  read-only is either confirmed through `agent_actions` or a local write.

**What would reverse this:** a reason for mail to leave without a person
looking at the finished message. Nothing in the product has asked for that, and
decision 9 and the confirmation rule both argue against it.

## 44. An agent sends a draft or a template, and a person approves it under Agent

**Amended by decision 85.** There is one way to send now, a draft through
`mail.send`. `mail.send_from_template` is gone, because a styled mail is a
draft and a template is no longer something that is sent. Everything below
about the approval, the preview and the seal stands for the draft.

Decision 43 took sending away from the agent altogether. That went further than
the problem. What was wrong with decision 22 was where the approval lived: a
banner in the mail screen. What was right was that a person sees the real message
and decides. So an agent may send, in exactly two ways, and the approval is the
same one every other confirmed tool has, in the Agent tab.

- `mail.send` asks to send a draft the agent wrote. `mail.send_from_template`
  fills a template and asks to send it. Neither runs when called. Each parks in
  `agent_actions` like any confirmed tool, and nothing appears in the mail
  screen.
- A template is never a draft. It is filled and sent in one step, as decision 22
  said, and `draftFromTemplate` is gone again.
- The Agent tab shows the whole message, not an id. A tool that needs more than
  its arguments to be approved declares `prepare`, which builds that text when
  the call is made, and `verify`, which checks at approval that it is still what
  would run. Both are written down on the action (`preview`, `seal`).
- `prepare` also refuses a send that could never go (no recipient, a
  placeholder with no value, no outgoing server), so the agent learns that at
  once and no dead request waits for a person.
- The seal is the draft's last change, or a fingerprint of what the template says
  now. Edit the draft or the record after the request and the approval is
  refused: the text that was read is not the text that would go.
- The outbox has no `pending` banner and nothing writes `pending` any more. An
  older row in that state opens in the editor as a draft.

**What would reverse this:** an agent that has to send without a person reading
the message. Nothing in the product has asked for that.

## 45. The window is a rail, one search and the whole width

The first Juno had a sidebar that opened, a title bar that said its own name and
the path to where you already were, and pages held to a 900px column. It read
as a form, not a tool. What replaced it is deliberately less.

- **The sidebar is eight icons and never opens.** Six places, then Agent and
  Settings. Mail and Documents each hold a second screen behind a switch at the
  top of their page, called Styled mail and Templates, so the rail stays at the
  places the work happens. An entry is a colour and nothing else.
- **The title bar has no name and no path.** It holds a way back out of a record,
  the search, and (until decision 54) the lock. The path was the only way back from a client, and is
  replaced by a back button that appears only while a record is open, not by
  nothing.
- **One search gets anywhere and starts anything**, and the keyboard reaches
  every place the sidebar does. The palette is the keyboard's route to what the
  interface already does, not a second set of features.
- **Pages are as wide as the window.** A reading column made sense for prose and
  left a wide monitor with a strip of content in the middle of it. Text, forms
  and dialogs keep a measure; pages do not.
- **What arrives is animated, with tokens for every curve and duration**, and
  the system's request for less movement cuts all of it.
- **The palette is neutral grey with iris kept for what is interactive**, the
  corners are 8px on a card and 12px on a modal, and avatar tints are muted (this
  amends the palette in decision 25). The
  first pass was pastel, and a list of pastel squares looked like a toy.

**What would reverse this:** a screen whose purpose is reading long text, which
would earn a measure of its own, or a second language of keyboard that a person
has to learn before the first click. Nothing has asked for either.

## 46. Claude Desktop gets an extension, and the extension is a bridge

Decision 42 left Claude Desktop out, and that turned out to matter more than
the clients that stayed: it is where the owner talks to an agent day to day.
A chat there reaches a local server only as a program Claude starts itself. A
connector added by URL is opened from Anthropic's servers, which cannot see
127.0.0.1 on this machine; Figma works there only because its connector is
Figma's cloud server, not the one on the laptop.

So Juno writes a Claude Desktop extension, `Juno.mcpb`, and opens it, which
brings up Claude's own install dialog. Inside is a manifest and
`electron/bridge/claude-desktop.ts`, compiled: a program with no logic and no
state that reads a message per line on stdin, posts it to the agent server
with a token, and writes the reply to stdout. It is the bridge decision 42
named, forwarding to the address, not a second server.

- **Claude runs it with its own Node, from its own folder.** Nothing of Juno's
  runs outside Juno, so the installer lock that decision 28 worked around does
  not come back.
- **The token is made for it, shown once, and pasted into Claude's dialog.**
  The manifest declares it a sensitive field, so Claude keeps it in the system
  keychain, and the bundle on disk holds no secret. Claude Desktop cannot do
  the code handshake, so this is the hand-made token from decision 42 with a
  name already on it.
- **The bridge refuses any address that is not this machine**, so a changed
  setting in Claude cannot send the token somewhere else.
- **Connecting is IPC only.** It makes a token, and no tool may do that.
- The zip is written by hand, stored and not deflated: two files and an icon,
  and a dependency for that would be larger than the code.

**What would reverse this:** Claude Desktop taking a local URL as a server,
with the handshake. Then it is given the URL like every other client and the
bridge goes.

## 47. A mail template fills in only what it asks for, after the recipient is chosen

**Amended by decision 85.** Link, Fill and Review are gone, with the page a
template was read on. A mail template is a saved design that a styled mail is
copied from, and its inputs are read once, when the copy is made: each is
written out as its starting value or its label. The rule below still decides
what a design may hold, and the conversion on launch still runs.

Decision 41 applied to mail. A mail template used to read the client, the
project and the owner's settings, so what it said depended on which client was
linked when it was used, and it could not be read in full without one. Now
**every value it prints is one of its own declared inputs**, written
`{{document.<key>}}` and typed by a person or an agent when it is used, with a
kind each (text, long text, number, amount, date, choice, image, link), the
same inputs a document template on paper declares. A placeholder naming a
client, a project or the owner is refused when the template is saved
(`mail-template-fields.ts`), and the editor offers only the template's own
inputs to insert.

Using one is **Link, Fill, Review**. Link comes first because it is the one
question the records answer: who the message goes to, from which account, and
which client and project it is filed under. Choosing a client fills in To and
nothing in the message. Fill asks for the inputs, and Review shows what will be
sent. A template that declares nothing skips Fill.

Templates written before this are converted on launch, once and in place
(`adoptRecordValues`): each record value a template read becomes an input of
its own (`{{client.contactName}}` becomes `{{document.client_contact_name}}`,
"Client contact name"), required when it is printed and optional when it only
sits inside its own `{{#if}}`. An `owner.*` value starts with what the owner's
settings say today, so a footer still fills itself in. Converting is not
reviewing, so `customisedAt` is left as it was.

A template is read on a page of its own, not in a side panel: a message is
long, and a panel showed a third of one. The page has Edit and Use at the top
and the whole message under them.

Revisit if: filling the same client details by hand on every send turns out to
be the common case. The answer then is a starting value an input takes from a
named record field when a client is linked, shown and editable on Fill, not a
template that reads records again.

## 48. A document belongs to a client, a project, both, or nothing

A document had to have a client, which left nowhere to put a brief for a
project of the owner's own, or a PDF that is not anyone's yet. `client_id` on
`documents` is now nullable (migration 0020, a rebuild, tested with rows in it
in `db/migrate-documents.test.ts`), and a document is kept under a client, a
project, both, or neither.

One rule decides it, in `document-owner.ts`, for generating, importing and
relinking alike: **a project that has a client brings that client along**, so
the client's page still lists every document of its projects, and naming a
client the project does not belong to is refused rather than quietly fixed. A
project of the owner's own has no client, and neither does its document.

- A document is moved with `documents.link` (a tool, parked for approval like
  `documents.set_status`), or from the Client and Project pickers in its own
  column. Only where it is kept changes: the file, its versions and its
  signatures stay as they are.
- A project's page lists its documents and adds one from a template, an import
  or a dropped file, the same panel a client's Documents tab is.
- A title is unique within its place: the client, or for one with no client
  the project, or among the documents kept under nothing.
- An older template that reads a client still reads one when there is one, and
  marks the gaps when there is none, the same as its preview.

Revisit if: a document ever needs more than one project. That is a join table,
and the single column would have to move into it with its data.

**Amended by decision 81.** The window no longer offers "nothing": a new
document asks for a client or a project. One kept under neither, from an agent
or an older install, is listed on the Overview to be given one.

## 49. A mail carries any file, and Documents keeps the PDF paperwork

Documents is the paperwork with a life of its own: made from a template or
brought in as a PDF, with versions, a signature and a send. Mostly legal. A
Word draft, a price sheet, a photo of a joint or a CAD drawing is not that; it
is a file of a project (decision 35), and it does not appear on the Documents
page. Keeping the two apart is what lets Sign always mean something there.

A message is different, because a mail client is expected to carry anything.
The composer attaches:

- **Any document**, from a search over all of them with the mail's client
  first, not only the client's own. A contract is often kept under a project or
  under nothing yet. Each goes as its **newest version**, which is what sending
  a document means (decision 39): a copy the client countersigned and sent back
  goes out as that copy, not as the older one Juno signed.
- **Any file from this computer**, by the operating system's picker or by
  dropping it on the message. It is **sent and not kept**. The draft holds a
  copy under `mail/outbox/<message>/<file>`, named by ids, so the original can
  move. The copies go once the message is sent, and at startup for anything a
  crash left behind.

A PDF from this computer can be ticked "Add to documents when sent". It becomes
a document under the mail's client and project only once the message has gone,
so a draft thrown away leaves nothing in Documents. The same bytes are never
kept twice, and a PDF named like a document in the same place becomes its next
version. Another kind is sent only, and the composer says so.

There is no MCP tool to attach a file from this computer, because adding one
means naming a path on this machine (`mcp.md` section 7). An agent attaches
documents by id, which it could already.

A client's or project's documents also take **a document that already exists**,
from the same search, so a contract imported elsewhere or kept from a mail is
filed without opening it. It is a move (`documents.link`), and the question
says where it is kept now.

**What would reverse this:** a kind of paperwork that is not a PDF and still
needs versions and a signature. Then Documents takes that kind, and Sign is
offered only where the newest version can carry one.

## 50. A project is the job, and a conversation can be filed under it

A small business works in jobs: the website for Acme, the kitchen for the
Peeters family. The job is where its mail, its paperwork and its files belong,
so the project is the place everything about it can be found from. A client is
who pays; a project is what the work is.

**A conversation is filed under a project by a person, not by a guess.**
`mail_threads.project_id` is set from the reader's menu, by an agent through
`mail.threads.link_project`, or by Juno itself in exactly two cases that are
not guesses: a reply carries the project of the conversation it answers, and a
message sent from a project files the conversation its Sent copy starts. The
addresses never decide it, because a supplier writing about the Peeters kitchen
belongs to that kitchen and is not the client. So filing leaves the thread's
client alone: a thread with no client can go under any project, and a thread
with a client only under that client's projects or the owner's own.

What follows from a conversation having a project, and nothing more:

- The project's page lists its conversations (Mail), newest first.
- An attachment can be added to the project's files from the reader, any
  kind, copied in under its own name. A PDF can still go to Documents instead,
  and then lands under the project.
- The composer offers the project's files beside the documents, copied onto
  the draft like any file. A file from this computer that is not a PDF can be
  kept as a project file once sent (`mail_outbox_files.keep_as_document` now
  means keep, wherever the kind goes; the column kept its name).

Nothing new is required. A conversation with no project, a document with no
project and a project with no client all stay ordinary.

**What would reverse this:** a conversation that is about two jobs often
enough to matter. That is a join table, and the column would move into it.

## 51. A client is given the URL, and Juno writes into no one's files

Decision 32 had Juno find the configuration file of six agent clients and write
itself into it, with a backup, a careful merge and a page of steps for doing it
by hand. Every one of those clients already has its own way to add a server by
URL, and the handshake from decision 42 does the rest, so the writer was a
second way in that edited files belonging to other programs, could fall out of
step with each client's own format, and was one more thing to explain on a
settings page that should say one thing.

So `services/agent-install.ts`, the `agent.install.*` channels, the
`agent.list_clients` and `agent.connect_client` tools and the two screens
behind them are gone. Settings > MCP shows the URL with a Copy button, says to
add it as a server in the client, and the first connection asks for the code.
A file Juno wrote before stays where it is and keeps working, because what it
holds is that same URL.

Claude Desktop is the one exception and stays as decision 46 has it: it cannot
reach an address on this machine, so it gets the extension and a token.

**What would reverse this:** a client people use that cannot add a server by
URL and has no extension format. Then it gets what Claude Desktop got, a bridge
of its own, not a file written into its settings.

## 52. Juno runs in the background, so an agent can always reach it

The agent server lives in the Juno process (decision 42), and the Claude Desktop
extension is only a bridge to it (decision 46). With Juno closed the bridge has
nothing to forward to and Claude says "Juno is not running". Rather than a second
program, Juno itself stays up with no window.

**It is on by default**, and Settings > MCP has a switch. While it is on, and the
agent server is on, and setup has been finished, in an installed copy:

- Juno starts with the computer (the operating system's login item, started with
  `--background`) and opens no window and no splash. The window comes up when the
  person opens Juno, or from the tray icon.
- Closing the window does not quit. The tray icon says Juno is there and offers
  Open and Quit.
- **Closing the window locks Juno**, so opening it again asks for the PIN the same
  as a walk-up (decision 15). The agent server keeps checking the lock on every
  call, so with a lock set up an agent gets "locked" until a person unlocks.

Nothing new listens and nothing new is reachable: the same server, on the same
loopback address, behind the same code and tokens. What changes is only that the
process is there. Mail sync, the daily summary and automations keep running while
it is, which is what they do with the window open.

**What would reverse this:** a client that can start Juno itself on demand, which
would make an always-running process unnecessary.

## 53. The Figma file is the reference for visual values and text styles

The design file now draws every screen and component, and the text in it is set
in named text styles. Rather than keep two sets of numbers and a rule for which
one wins per value, the file is the reference: where `brand/tokens.css` and the
file disagree, the file is right and the tokens move.

This supersedes the earlier token values. `--line` in light is `#ececf1`, and
`--radius-sm`, `-md`, `-lg` and `-xl` are 6, 8, 12 and 16. The icon rail is the
56px strip the frames draw (48px entries inside it), and the title bar is 40px.

**The text styles are the type scale.** Each is one Tailwind utility that carries
its own pixel line height, so no component pairs a size with a `leading-*` to get
the design's value: `text-h1` 32/40, `text-h2` 24/30 and `text-h3` 20/25 (all
semibold), `text-lg` 16/24, `text-base` 14/21, `text-dense` 13/20, `text-sm`
12/18, `text-micro` 11/16 (medium), `text-document` 16/26, and `text-overline`
11/16 (semibold, 6% tracking, used with `uppercase`). Letter spacing is 0
everywhere else, so headings carry no negative tracking. A weight a style does
not fix (base, dense, small and large body are drawn in several) is set on the
element.

The tokens file is still the one place values live in code, and the rule against
a raw value in a component stands. What changed is only which side is the source
when they differ.

**What would reverse this:** the design file ceasing to be maintained alongside
the app, at which point the tokens go back to being the reference.

## 54. The title bar holds Search, Recent, Reminders and New, and the lock moves to the palette

The Title Bar component and its frames draw four icon buttons at the left, the
page title in the middle and the agent at the right, and no lock. The design is
the reference (decision 53), so the lock button is gone from the bar.

- **Search, Recent, Reminders, New.** Search opens the palette. Recent lists the
  last 20 records opened, newest first (`recent_items`, kept by
  `services/recent.ts`, written when a record opens, cleared from Settings >
  Security and data). The bell opens the Reminders screen and nothing more. New
  opens a menu of what can be made, led by what the screen in view makes.
- **The lock stays reachable** through the palette command and Ctrl or Cmd Shift
  L. It is still configured and still locked from the main process, so nothing
  about the lock itself changes (decision 15).
- **Recent is opened by name, not by a path**, and a record that was deleted
  since is left out when the list is read, not when it is written.

**What would reverse this:** a frame that draws the lock in the bar, or a
reminders count that has to be seen at all times, which would make the bell
more than a link.

## 55. Intros and outros follow the design, and the block higher in the list wins

The mail composer adds a line at the start and a line at the end of a message
from blocks the owner keeps (`mail_blocks`, `services/mail-blocks.ts`). The model
is the one the design draws: a block is an **intro** or an **outro**, has a name,
a Dutch text that may carry variables, and **one** rule for when it is added on
its own. The rules are manual, a client, someone who is not a client yet, a
reply, and a mail linked to a project.

This replaces the earlier plan for greetings and sign-offs, which had static
text with no variables and rules made of several conditions. That plan was only
ever an unfinished branch (`wip/mail-phrases`), and the design was chosen after
it was written. The branch stays where it is as a reference and is not merged:
its model differs from the one built.

- **Variables are tokens.** A text stores `{{client_name}}`, `{{first_name}}`,
  `{{project}}`, `{{date}}` and `{{my_name}}`, and every screen draws them as
  chips. A variable with no value for the message makes the rule not match, so a
  block is never added with a hole in it. Picked by hand, it is added with the
  value empty.
- **When two blocks of one kind match, the one higher in the list wins.** The
  design gives each block one rule and says nothing about two blocks sharing it.
  The list is the owner's, reordered by dragging, so the answer is visible and
  can be changed. Intros and outros are ordered separately.
- **A block is ordinary text once it is in a message** (its variables stay chips until the message goes, decision 66). It is inserted once, when
  the composer opens or the recipient becomes known, and never again after the
  owner has chosen "No intro" or edited the line. A block never sends anything
  by itself.
- **The examples are ordinary rows.** A first install gets five (Formal,
  Friendly, Short, Kind regards, Best wishes), written once in Dutch (Belgium)
  and never restored. They are not system rows (decision 16 does not apply), and
  no code may look one up by name.
- **The agent can read and change them.** `mail.blocks.*` tools list, create,
  change, delete and reorder. These are local writes, so they wait for approval
  like any side-effectful call (decision 24) until that decision is amended.

**What would reverse this:** a need for rules with more than one condition, which
would take the static-text model back off the branch, or a person asking for a
block to be added to a message that was already started.

---

## 56. Time is logged per project, one timer runs, and a project's timeline is read back

A one-person business sells hours and needs to know where they went. A project
keeps time entries (`time_entries`): a start, an end and a duration in whole
minutes, with the client copied from the project so a report by client needs no
join. A project may carry an estimate, `projects.estimated_minutes`.

- **One timer runs at a time, in the whole app.** A running timer is a row with
  no end. The service refuses a second and names the project it is running on,
  and a partial unique index on the owner refuses it again underneath, so two
  windows racing cannot both start one. It is shown in the title bar from any
  screen and stopped there.
- **The summed figure is the stored whole minutes**, not the difference of two
  timestamps. A person who types "1 h 30" means ninety. A finished timer rounds
  to the nearest minute and never to zero.
- **The tools are local writes**, so they carry the side-effectful flag, are
  never scheduled, and wait for approval like every other write until decision
  24 is amended. There is no tool that deletes an entry.
- **A project's timeline is read from the records**, as a client's is. The one
  thing with no other trace is a status change, so `project_status_changes`
  holds one row per change. A mail thread and a document have no "linked on" or
  "sent on" instant of their own, so they sit at their last message and their
  last edit, and the interface does not claim more.
- **Archive is a status.** The shipped set has none, so the first archive adds
  "Archived" to the project statuses as an ordinary item of the owner's own, and
  it is found by its key afterwards.
- **The "..." and Add menus are drawn by the application for now**, behind one
  component (`components/ActionMenu.tsx`), so making them native later is a
  swap in one place.

**What would reverse this:** a need to time several things at once, which would
move the unique index from the owner to the owner and the project.

---

## 57. An agent may be allowed to read, change records and write drafts

Amends decision 24, which parked every side-effectful call. The design draws a
permissions page with five rows, each Off, Ask first or Allow, and that is now
how the gate decides.

| Row | Default | May be Allow |
| --- | --- | --- |
| Read everything | Allow | yes |
| Change records and notes | Ask first | yes |
| Write mail drafts | Allow | yes |
| Send mail, sign and file | Ask first | **no** |
| Delete | Ask first | **no** |

- **Every tool is in exactly one row**, in one table
  (`services/agent-permissions.ts`). `mcp/host.test.ts` fails when a tool is not
  in it, and `rowOf` throws for one that is not, so a new tool cannot run
  unclassified. Filing is every move of mail on the server, so `mail.file.*`
  sits under send. Soft deletes count as delete.
- **The decision is made in the service**, not in an adapter. Off refuses with
  "turned off under Settings > MCP > Permissions", Ask first parks as before,
  Allow runs the tool and writes the audit row.
- **Send, sign, file and delete cannot reach Allow by any route.** The service
  refuses to store it, the settings store clamps it on write, and reading the
  file turns a hand-written "allow" back into "ask". The gate parks those rows
  whatever level it reads, and tests hold that through the service, the IPC
  channel and the MCP host.
- **An automation never writes unattended.** A scheduled or replayed step that
  is not a plain read parks whatever the level says, because Allow was chosen
  for a person asking, not for a timer. The rule of decision 24 that a step
  which parks stops the run is unchanged.
- **Levels and instructions live in `settings.json`**, not in the database.
  Setting either is IPC only. There is no tool that changes a level or the
  instructions: an agent does not widen its own reach.
- **The instructions** (for everyone, for mail, and one per area the owner
  adds) are handed to every client as the server's instructions text when it
  connects.
- The suggestion source switches sit on the same page, under Suggestions.

**What would reverse this:** a loss that came from a change an agent made
without asking, which would take Change records back to Ask first for good.

## 58. Automations are a tab of the Agent screen

The design's Agent screen draws Requests and Log and no home for automations,
so they stay where they are, as a third tab beside those two
(`features/agent/AutomationList.tsx`). The Connection tab is gone from that
screen, because the design does not draw it and Settings > MCP holds the same
panels as pages (Server, Connect a client, What an agent can do).

Nothing about how they run changes. An automation is a recorded list of tool
calls replayed through the same host, with no second engine, and a step that
parks stops the run. Decision 57 adds one thing to say aloud: a level of Allow
does not make a scheduled step run.

**What would reverse this:** a screen drawn for automations of their own, with
a trigger editor too large for a tab.

---

## 59. Right-click menus are the platform's, built in the main process from a registry

The design draws ten menus (Reminder, Event, Client, Note, File, Mail, Blank,
Project, Add, Block) and says they are drawings of the menus Windows shows. So
they are Electron `Menu.popup` menus, and the drawn `ContextMenu` stays only
where the menu is not a record's: the title bar's New, a filter, a view switch,
the edit fallback for text.

- **The renderer sends a kind and an id, never a list.** `menu.show` takes
  `{ kind, id, context, x, y }`, checked in `shared/menu.ts`. What is offered is
  decided in `services/menu-registry.ts` from the record, so a script in the page
  cannot invent an item and an item that does not apply (Reopen on an open
  reminder, Archive on an archived project) is left out rather than greyed.
  `context` is a closed vocabulary (`deadline`, `trash`, `detail`, `unread`) for
  the few places one kind shows a variant, not free text.
- **What comes back is typed.** `windows/context-menu.ts` turns the choice into
  an outcome: nothing, done (the main process did it, through a service), failed
  (with words), or a named action for the screen. Opening a form, going to a
  record and asking first are the screen's, because only the window can. A
  delete still asks first and still has its undo, because it runs the screen's
  own flow. The main process performs only snoozing until tomorrow, opening a
  file or folder and copying a folder path, none of which sends, signs, files or
  deletes.
- **Accelerators are printed only where the key works.** The mail list's U, S,
  E, M and Delete and a project page's Ctrl O and Delete are, so those show. The
  frame's Space, Enter, Ctrl E and Ctrl D on reminders and events are not
  bound, and a hint on a menu that does nothing is worse than none.
- **Interface only.** There is no MCP tool: an agent reaches the same actions
  through their own tools and their own gate. The menu opens only while the
  app is unlocked, checked in the IPC guard and again where it is drawn.
- **The menu key works** because it fires the same event with no coordinates,
  and the menu then hangs off the focused element.
- **The "..." and Add buttons** (`components/ActionMenu.tsx`) take a target and
  what the screen does with each answer, and open the same native menus. This
  closes the "for now" of decision 56.
- **Left out because the app cannot do them yet:** Duplicate and Send an invite
  on an event, Send a mail and Archive on a client, Rename, Download and Send by
  mail on a file, Reply and Forward from the mail list, Paste on a blank area,
  and the Note menu until notes exist (TODO package 4).

**What would reverse this:** native menus that cannot carry what a screen needs
(an icon on every row, a submenu with a preview), which would move the drawn
menu back in under the same registry.

**Amended after the design pass.** Windows draws an icon beside a menu item when
the item carries a bitmap, so the menus now show the glyphs the frames draw.
The renderer draws the glyphs it already has (`lib/menu-icons.tsx`, the set
named in `MENU_ICONS`) to small PNGs in the ink colour of the current theme and
hands them over with `menu.setIcons`, again when the theme changes; the main
process keeps them as `nativeImage`s and attaches one to each entry the
registry names an icon for. The channel takes a closed list of names and small
PNG data URLs, answers while locked because it carries no data, and is not an
MCP tool. A menu with no picture yet is still a menu.

The list left out above is smaller now. Added: Duplicate on an event and Archive
on a client (both through their services, the second by setting the Archived
status), Send a mail on a client and Send by mail on a file (each opens the
composer addressed or attached, and nothing is sent), New project on a client,
Download on a file, and Reply and Forward from the mail list. Still left out,
each for a reason: Send an invite (an event keeps no attendees, so there is
nobody to invite), Rename on a file (no service renames a document; a page is
renamed by its title), Open in a new window on a note (there is one main window,
the one-main-window rule), and Paste on a blank area (nothing says what a
paste would make outside an editor).

The mail reader's "..." (`reader` context), an unsent message in the list
(`outbox`) and a card in the Styled mail column (`styled`, which was
`template` until decision 85) are native too. The drawn `ContextMenu` stays for menus that are not one record's: the New
menu, filters, view options and overflow lists, a folder or account in the mail
tree (they depend on expand and sync state only the tree holds), a timeline
entry, an automation or request row, the template list (it acts on
a selection, with counts in the labels) and the text edit fallback. A mail
attachment in the reader became native with decision 79 (`attachment`).

A fifth outcome, `notice`, is for an item the main process did that changes
nothing on screen but is worth a sentence: Open on a signed file says it opened
read only, in the words Enter uses (`shared/opened.ts`). A screen that lists no
`notice` handler shows it through `done`.

## 60. Making an event, client, project or reminder happens in a small window

**Amended by decision 109**, which edits an event, client or project in the
same window.

Amends decision 30. The design draws New event, New client, New project and New
reminder as small windows (frames `58:4449`, `90:9301`, `90:9368`, `90:9426`),
and the Figma file wins over an older rule.

- **Four records, and only these four.** Each is a modal child of the main
  window, 720 by 640 and fixed, with the title bar, the fields and a footer of
  Cancel and the save button. They replace the create pages. Editing a record
  that exists still opens its page (`ClientForm`, `ProjectForm`, `EventForm`,
  `ReminderForm`), because the page is where the whole record is, and a form
  with a sequence of steps does not fit in a window of this size.
- **The one-modal-child rule holds** (decision 34). `windows/new-record-window.ts`
  sits beside `setup-window.ts`, and opening one closes settings or setup, or
  replaces another new-record window. It is entered by `#/new/<kind>` and
  closed with `window.closeNewRecord`. When it closes, the main process focuses
  the parent and sends `window.childClosed` with `{ created: kind | null }`, so
  the screens behind it read again (`useRecordsChanged`) without a remount that
  would drop the record that was open.
- **Every path that creates one opens the window:** the New menu, the palette,
  Ctrl N, the blank-area menu, a click on the calendar grid, and the quick adds
  on a client or project record. Those pass a prefill (`clientId`, `projectId`,
  a date or a start and end) in the window's address. The address can be edited
  by a script in the page that opened it, so `shared/new-record.ts` checks the
  shape of every field on both sides and drops what does not match.
- **Saving goes through the existing services.** The client window sends the
  contact details typed in it with the client, and `services/client-intake.ts`
  makes the client and its primary email, phone and address in one transaction,
  so the agent's `clients.create` takes the same fields. Dates and zones keep
  the rules in `STRUCTURE.md` sections 4 and 5: a date is a plain
  `YYYY-MM-DD`, an event is wall-clock with its own zone.
- **Left out of the windows:** the client's language (a client has none yet, and
  the status stands in its place), an event's location and project picker, and
  a reminder's category, interval and lead days. They are on the edit page.

**What would reverse this:** a fifth record whose form needs steps or a table,
which is a page; or a platform where a modal child cannot be told apart from the
window behind it.

## 61. Notes are a place of their own, the seventh on the rail

The design's rail has Notes between Mail and Documents (frames `73:4831` and
`70:1584`), and `.claude/rules/styling.md` section 5b said a seventh place was a
decision and not an edit. It is taken.

- **The rail is seven places and Settings.** Overview, Calendar, Clients,
  Projects, Mail, Notes, Documents. The digits follow it from the top, so
  Notes is Ctrl or Cmd 6, Documents 7 and the Agent 8. `NEW_MENU` offers New
  note and New page, New page is Ctrl or Cmd Shift N, and the palette has a
  Notes tab and the same two commands. Recent takes a `note` kind.
- **A note is not a client note.** `client_notes` are entries on a client's
  timeline with a moment they happened at, and cannot exist without a client.
  A note has a title of its own, a Markdown body saved as it is typed, may
  belong to a client, a project or nothing, and can be pinned. It is its own
  table (`notes`, migration 0025) with an FTS5 table kept in step by triggers,
  because one store would have meant a client on every note or a nullable
  timeline.
- **The agent has `notes.list`, `get`, `search`, `create`, `update`,
  `duplicate`, `delete` and `restore`.** Reading is in the Read row, writing in
  Change records, and `notes.delete` in Delete, so it parks like any other
  delete. There is no archive: a deleted note is soft deleted and comes back
  with an undo.
- **The Note right-click menu is native** (decision 59): Pin to the top,
  Duplicate, Move to a project, Delete. The design's Open in a new window is
  left out, because Juno has one main window and that is not something a menu
  item should break (decision 34 and the window rules).

**What would reverse this:** a rail that has to carry a ninth place, which is a
screen switch instead, as Documents and Templates are.

**Amended by decision 81.** Documents left the rail, so it is six places and
Settings, and the Agent is Ctrl or Cmd 7.

## 62. A page is a kind of document

A page in the design sits in the Documents list, belongs to a client or a
project and reads like a document (frame `73:5038`). That is what a document is
(decision 48), so a page is one: `documents.source_kind = 'page'`.

- **What a page adds is one column.** `documents.blocks_json` holds the blocks
  (text, heading, bullet, checklist, table) and `body_html` is compiled from
  them on every save, so anything that reads a document's body still works. A
  page has no PDF, no versions to show and no signature. Its owner, its listing,
  its timeline, its delete and its undo are the document's own.
- **Blocks are one model for notes and pages.** `shared/blocks.ts` reads and
  writes them. A note stores them as Markdown, a page as JSON, and both are
  edited by `components/BlockEditor.tsx`. Text inside a block is a small subset
  of HTML (bold, italic, underline), cleaned in the service and again when it is
  read, so a script in a pasted page never reaches the editor.
- **The service is `services/pages.ts`** (`get`, `create`, `update`), the tools
  are `pages.get`, `pages.create` and `pages.update` (Read and Change records),
  and deleting a page is `documents.remove`, which already parks.
- **Where it is not a PDF:** the Documents list marks a page with a Page badge,
  the file menu leaves out Open in the default app, and the viewer is
  `features/documents/PageView.tsx` in place of the PDF viewer.

**What would reverse this:** pages that need to be signed or sent as a file. That
is a render to PDF, which `documents.render_pdf` already does from the body, and
not a different table.

**Amended by decision 81.** A page is made and listed on a client's or a
project's Documents tab, and opens over the record there.

## 63. Toasts, the tray, the badge and one shortcut are Windows only, and go through the same gates

Juno reaches the desktop in four places: Windows notifications with buttons, the
tray icon, a count on the taskbar button and a shortcut for a new note. All of it
is Windows only, behind one platform check, with nothing stubbed for another
system. Nothing in it sends anything off the machine.

- **A button is a click.** A due reminder offers Complete and Snooze when it is
  the only one due, because a button on a summary of five would have to guess.
  An agent request offers Review. Complete and Snooze call the reminders
  service. Review brings the Agent screen up and nothing else: **a toast never
  approves** (decision 24). The set of actions is closed (`ToastAction`), and
  the toast carries an index into it, not a callback.
- **Locked, a toast is generic.** It names no client, mail or record, and it has
  no buttons. A button on a toast made before the lock came on is held until a
  person has unlocked, runs once, and is dropped after ten minutes. The tray's
  New note and the shortcut ask the lock first and only show the lock screen.
  The main process holds a request for the window only while unlocked.
- **The badge is a taskbar overlay with the number of agent requests waiting.**
  It is drawn from the change event of the requests, never from a timer, and
  clears when the last one is answered or expires.
- **The tray icon is there when the setting says so, and always while Juno runs
  without a window** (decision 52). Its menu is Open Juno, New note and Quit
  Juno. Quit really quits, past the keep-running setting, and the icon and the
  shortcut are released first.
- **The global shortcut is off until a person turns it on in Settings.** It needs
  a modifier and one key, it is released when turned off and on quit, and a
  combination another program holds is said so on the page. An agent can read
  the settings and change toasts, tray and badge (`desktop.get`,
  `desktop.update`). It cannot change the shortcut, because that takes a key
  away from every other program.
- **Running in the background** stays one setting, `mcpServer.background`, shown
  on the Notifications and tray page as well as under MCP.

**What would reverse this:** a second platform. Then the tray and the badge get
their own adapter for it, and the services, which hold the rules, stay as they
are.

## 64. A mailbox rule the owner wrote may file mail on its own

Amends the rule in `.claude/rules/mcp.md` section 4 and decision 44, which say
that nothing files, signs, sends or deletes without a person pressing a button.
Each mailbox now has an ordered list of rules (Settings > Mail accounts > the
account), and a rule the owner wrote and switched on moves, trashes, archives,
flags, marks read and links mail without asking each time. That is a standing
instruction, which is different from a decision made per message, and it is the
only exception.

- **What a rule is.** A name, a switch, conditions, actions and a choice of
  whether a match stops the rules below. The conditions are tests on the sender
  address, the recipient addresses, the subject, whether the sender is a client
  and whether there are attachments, joined by all or any. The actions are move
  to a folder, trash, archive, mark read, flag and link the conversation to the
  sender's client, with at most one of the three that move. Rules are checked top
  to bottom, reordered by dragging.
- **When they run.** After the inbox of an account has been pulled by a sync,
  on messages that arrived since the account was connected and that no rule has
  looked at. Not on sent mail, not on other folders, not on mail that was already
  there.
- **A message is looked at once, ever.** `mail_rule_seen` holds the Message-ID
  (or a hash of the headers for a message without one), per account. It is in the
  database, so a restart forgets nothing, and it is keyed by the Message-ID
  rather than the local id or the UID, so a UIDVALIDITY change, which throws the
  local rows away and reads the same mail back, and a message moved back into
  the inbox are not new messages. Every message a pass reaches is marked before
  anything is done to any of them, whether or not a rule matched, so a failure, a
  crash or the lock cannot make one come round again, and a rule written today
  does not reach back to what arrived yesterday.
- **Years of mail are history.** `mail_accounts.rules_since` is set when the
  account is first synced, before anything is pulled (the migration sets it for
  accounts that exist). A message older than that is never a candidate, however
  it comes to be read. The first sync of an account with ten years of mail files
  none of it, and a test holds that with a rule already written.
- **Filing is the filing service.** Every action calls `mail-actions.ts`, which
  changes the server first and the local rows second, so the two cannot
  disagree. Actions of one kind go as one call per folder, because a call is a
  connection. Mark read and flag happen before the move, because a moved message
  is no longer where they would find it, and a message a rule has moved is not
  offered to the rules below it.
- **A failed action does not stop the sync and is not tried again.** The batch
  is retried message by message, gives up on the rest after three failures in a
  row so a server that is down is not asked a hundred times, and every
  message that did not get its action has a history row saying why. The sync
  still finishes with its own result.
- **Every action writes a history row** (`mail_rule_runs`) naming the rule, the
  message, the action, the folder it went to and the result: done, skipped or
  failed with the error. The rule's name, the subject and the sender are copies,
  cut short, so a removed rule or a purged message still reads. The account page
  lists them, newest first, which is the answer to "why did this message move".
- **Conditions are data, never code.** A value is compared with `includes`,
  `startsWith`, `endsWith` or equality, after both sides are put in one form
  (composed, lower case, without zero-width characters) and cut to a fixed length.
  Nothing a person or a sender wrote is turned into a pattern or evaluated. A
  sender is matched on the address only, because a display name can say
  anything. Tests hold a pattern in a rule and a hundred-kilobyte subject.
- **An agent may ask, and the owner decides.** `mail.rules.create`, `update` and
  `reorder` are in the Send and file row and `delete` in the Delete row, so
  they park whatever the levels say and can never be Allow. A parked request
  shows the whole rule in plain words (and for a change, the rule as it is and as
  it would become), says that it is a standing instruction, and is sealed: if the
  rule changes between the request and the approval, the approval fails. A rule
  that could never be stored is refused at once instead of parked.
- **An automation may not touch a rule.** The gate refuses `mail.rules.*` writes
  from an automation outright, not by parking them, and an automation cannot be
  saved with one as a step. Reading rules is allowed. There is no tool that runs
  a rule: they run when a mailbox syncs, however the sync was started, because
  what matters is when the mail arrived and not who asked for the sync.
- **Rules do not run while Juno is locked.** The sync does not start, and a pass
  that is running when the lock comes on records what it had not reached as
  skipped.
- The folders dialog of the mail settings moved onto the account page, with the
  same ticks, and the dialog is gone.

**What would reverse this:** a rule that filed something the owner did not
mean to file, which would take it back to suggestions the owner approves. The
history and the plain-words reading exist so that this is seen early.

## 65. A component is a piece of a page made once and placed by reference

A component is a letterhead, a signature block or a price table: a container
and what is in it, made in the same canvas editor as a template and stored in
its own table (`document_components`, with its pictures in
`document_component_assets`, both with the five standard columns). It declares
inputs of its own, written `{{document.<key>}}` inside it. The rules are in
`services/document-components.ts`, the expansion is in `shared/components.ts`,
and the agent has `templates.components.*`.

**Placed, not pasted.** A template holds a container with a `component` on it,
the component's id and a value for each of its inputs, and none of its content.
When the template is drawn, compiled or printed, that container is replaced by a
copy of the component's content, so editing the component changes every
template that places it. A value is either text typed at the placement, or
exactly `{{document.<key>}}`, which passes one of the template's own inputs
through. Typed text never goes into the markup: its input is renamed to a key of
its own and the text becomes that key's value, so it is escaped like anything a
person typed and the template's list of inputs does not grow. A value left out
falls back to the starting value of the component's input, and with none it is a
marked gap, reported as missing in the same way a template's own unfilled input
is. A component can place other components, one that contains itself directly or
through another is refused when it is saved (and expanding one throws), and the
template service refuses to save a canvas that places one that no longer exists.

**Editing a component clears the review of every template that uses it.** Their
text is what the component renders to, so it has changed under whoever read it.
Each of those templates, including ones that use it through another component,
is compiled again, its version moves on and its review is cleared, which is what
an edit to the template itself does. Renaming a component or describing it
changes no text and clears nothing.

**A document already generated keeps the component as it was.** The body is
frozen at generation, like every other part of it, and a component edited later
changes the next document and none already made.

**Deleting is refused while anything places it.** A template that points at a
gone component cannot be printed, which is the case data.md section 9 describes
for any row that is referenced, so the service says which templates or
components place it and asks for them to be taken off those pages or detached
first. Once nothing does, it is a soft delete. The agent's `templates.components.delete`
is in the Delete row, so it parks whatever the levels say; `create`, `update`,
`add_image` and `detach` are in Change records, like `templates.create`.

**Detach copies the nodes in and drops the link.** It works on a draft, like
the editor's other edits, so it can be undone. Text a placement was given becomes
an input of the template with that text as its starting value, a value passed
through stays the template's own input, and the component's pictures are copied
into the template's own, which is what keeps them working after the component is
deleted. A component placed inside the detached one stays placed.

**Pictures belong to the component.** Every template that places it draws the
same files, and none holds a copy until it detaches.

**Where it is reached.** From the Templates screen, a Components button beside
Import Word file opens the list, and a row opens the component in the template
editor on a sheet of A4 with one page, which shows how wide it will be once
placed. In a template, the design panel with nothing selected lists what can be
placed, and a placed component has its own panel with its values, Edit the
component and Detach. No frame draws any of this, so it follows the canvas
editor and the Templates frame (`32:3699`).

**What would reverse this:** a component edited by mistake that sent a hundred
templates back to unreviewed would ask for a way to see what an edit changes
before it is saved, not for copies. Copies are what detach is for.

## 66. A variable in a message is a chip until the message goes

Decision 55 said a block inserted into a message is ordinary text, with the value
already in it. That is changed: in the composer an intro or an outro keeps its
variables as **chips**, never as curly braces and never as resolved text, and
they take their values when the message is sent or its preview is drawn.

- **A draft stores the chip.** In the HTML it is a span marked
  `data-juno-variable="first_name"`, and in the text twin it is the token
  `{{first_name}}`, so a draft that is saved and reopened shows the chip again and
  still follows the recipient, the client and the project if they change.
- **The service puts the values in** (`shared/mail-variables.ts`,
  `mail-outbox.requestSend` and `reviewForSend`). What is queued, and so what
  every later step reads, has the value in both parts, escaped, and nothing of a
  chip or a brace. The values are the ones `mail-blocks` works out for a block.
- **A variable with no value stops the send.** A message is never sent with an
  empty hole where a name should be. The service refuses, naming the variable and
  what it comes from, and leaves the draft as it was. In the composer a chip that
  has nothing to put in is drawn in the warning colours with a tooltip, before
  Send is pressed.
- **Choosing a block still checks nothing for you.** A rule skips a block whose
  variable has no value, as before. Picked by hand, the block goes in and its chip
  is flagged.
- **An outro in a reply stays above the quoted original.** The design draws the
  composer without a reply, so it neither agrees nor disagrees, and a mail
  reader expects the sign-off under what was written, not under somebody else's
  words.

**What would reverse this:** a client who needed to see the resolved line while
writing, rather than a flagged chip, would ask for a live preview beside the
composer, not for the value in the text.

## 67. A client has a language, and it is the client's, not the template's

The new-client window draws a Language beside the VAT number, where the app had a
Status. A client now carries `language`, one of `nl` (Dutch, "u"), `nl-je` (Dutch,
"je"), `fr` and `en`, defaulting to `nl` (`shared/client-language.ts`, migration
`0028_client_language`).

- **It is a column on `clients`, validated in the service.** An unknown value is
  refused there, so the window, an agent's `clients.create` and `clients.update`
  and an import all get the same answer.
- **The window asks for it and the status moves.** A status is set on the record,
  beside the name, as the record frame draws it. The edit page offers both.
- **A template can read it** as `{{ client.language }}`. Choosing the register
  stays the template's job (writing.md section 1); the field only says which one
  this client expects, so a person or an agent picking a template has something
  to check against.

**What would reverse this:** a second language of output actually shipping, with
French templates, would make the field drive which template is offered instead of
informing the choice.

## 68. The agent log records reads, a page holds links and pictures, one switch for mail suggestions

The Agent frames draw a Log with a "Read" outcome, so the log now records what an
agent looked at as well as what it changed (it replaces the rule in the host that
said reads are left out).

- **A read row names the tool and who asked, and nothing else.** No argument, no
  result, no search text, no id and no message body reaches the row
  (`recordRead` in `services/agent-audit.ts`). It carries the result `read`, which
  the Log draws as a "Read" badge and a muted tool name, so a look and a change
  are told apart at a glance. The two tools an agent uses to follow its own
  requests are not logged, since they are polled.
- **Reads do not grow the log without limit.** A repeat of the same tool by the
  same caller inside thirty seconds is one row, reads are purged after thirty days
  where writes keep six months, and no more than the newest 2000 reads are kept,
  all in the launch purge.
- **A request is put into one sentence in the service**, per tool, the same for
  every caller (`services/agent-summary.ts`): "Change the client Obet", not
  "Update a client (id: ..., notes: ...)". It names the record when it can, falls
  back to the tool's title, and never carries a secret, an id or a body. The
  request's preview and fields still hold everything a person needs to decide.
- **A page can hold a link and a picture.** A link is an `<a>` whose address passes
  `safeLinkHref` (https or mailto, a bare domain gets https) when it is saved and
  again when it is opened (`pages.openLink`). A picture is a file in the page's own
  folder under the documents folder, stored by `services/page-images.ts` from bytes
  the person chose in a dialog, read as PNG, JPEG, GIF or WebP from its first bytes
  and capped at 10 MB. The block keeps the relative path `pages/<page id>/<file>`
  and is served over `app://asset/page/...`. Only a person adds a picture; an
  agent keeps the blocks it was given. A deleted page keeps its pictures, like any
  document file, so the delete can be undone.
- **Mail suggestions have one switch.** The Permissions page draws "From mail", and
  it sets every source (calendar, project and, since decision 70, reminder).
  Switching one source off and the others on is no longer offered in the window;
  an install that had one off shows the switch off, and turning it on brings
  them all back.

**What would reverse this:** a client that polls reads so often that thirty days of
them is still too many would want a count instead of rows. A need to see one
source without the other would bring the second switch back.

## 69. The settings, setup, splash and lock windows follow the frames

The Settings, Setup, Splash and Lock frames draw sizes and content the app had
not, and where the file and an older note disagree the file wins.

- **Sizes.** Settings is 888 by 664 (it was 980 by 700), setup is 800 by 664 (it
  was 760 by 620) and the splash is 420 by 300. Decisions 26 and 34 name the
  older sizes; the reasons they give still stand.
- **Setup asks what the frames draw.** About you (name, one email, one phone),
  Your business (name, address, VAT number), Appearance, Lock as two switches,
  Mail and Ready, each with Back. The first email and phone are the first entry
  of the lists kept under Emails and phones. The establishment number is no
  longer asked here and stays in settings. "Open Juno" starts the walkthrough,
  which has its own way to close.
- **The lock is one switch in settings.** Turning it on asks for a passphrase or
  a PIN in the same dialog as before, and the sentence that the lock screen does
  not protect the file on disk sits under the switch. The lock screen itself is
  a centred icon, a title, one field and Unlock, with no card.
- **Security and data is two pages.** Lock, and Backup, which now also holds the
  agent log purge and the Recent list. Recent is no longer a page of its own.
- **A documents folder.** New documents are written to a folder the owner picks
  in a dialog in the main process, or to the one inside the data folder. Nothing
  already filed moves, because every file keeps its absolute path. Page pictures
  are stored relative to a folder, so they stay under the default one. There is
  no tool for it, for the reason no tool takes a path (`security.md` section 2).
- **"Keep every version" is not a setting.** A version is never replaced or
  edited (`services/document-versions.ts`), so a switch that could turn it off
  would be a switch that deletes history. The page says it is kept and offers no
  control.
- **The agent log can be purged now, by the owner only.** The button runs the
  same retention as the launch purge. There is no tool, because an agent must not
  be able to erase its own trail.
- **What an agent can do shows a Kind and a Calls column.** Kind is the
  permission row the tool belongs to; Calls is how often an agent or an
  automation ran it, from the log.

**What would reverse this:** a second place that needs a documents folder per
client would turn the one setting into a rule. A real need to keep fewer
versions would bring the switch back, with its own confirmation.

## 70. A mail that asks for something by a day offers a reminder

The Suggestion Bar frame (`84:2156`) draws a third kind, Add reminder, next to
Add to calendar and Link to project.

- **Two things are detected** (`services/suggestions-detect.ts`, `detectReminder`),
  in Dutch and English: a request by a day, where a cue sits right in front of
  the day ("tegen vrijdag", "graag voor 15 maart", "by Friday", "no later than
  next Monday"), and a promise to come back ("ik laat iets weten", "I'll get back
  to you"). The request is due that day. The promise is due on the day it names, or
  a week after the message was written.
- **It errs towards saying nothing.** A bare date is not a deadline. A sentence
  with a clock time is an appointment and is left to the calendar suggestion. A
  number that is a quantity or a price ("3-4 uur", "15%", "10.12 euro") is not a
  day. A day that has passed, or a year-less day more than 180 days ahead (which
  is a past day rolled into next year), is not offered. Quoted history and mail the
  owner wrote are skipped.
- **Accepting is the owner pressing a button**, so it creates the reminder through
  `reminders.create` and nothing else, like the calendar suggestion does. It is
  not an agent tool, so no permission row applies. The kind is `reminder` in
  `mail_suggestion_states`, and Not now hides it for that message for good.
- **The same switch.** `SuggestionSources` gains `reminders`, on by default, and
  the one "From mail" toggle sets all three.

**What would reverse this:** if the bar teaches people to ignore it, the cues are
too wide and the list shrinks to the strongest ones.

## 71. Release notes are one file, written before the release pull request

Every version says what changed for the person using Juno, in the app, in the
update that is waiting, and to an agent.

- **One file, `build/release-notes.md`**, newest first, shipped in the package.
  Not the GitHub release body, which is written after the fact and which an
  offline copy cannot read. Not a database table, because it never changes on a
  machine.
- **The next update's notes travel in the release feed.**
  `scripts/release-notes.mjs` writes the entry for the version being built into
  `build/release-notes-latest.md`, `electron-builder.yml` names it as
  `releaseInfo.releaseNotesFile`, and `electron-updater` reports it on
  `update-available`. The build fails when the entry is missing.
- **Read in Settings, Release notes** (a page of the General group), not a
  rail place: the rail stays at seven (decision 61). The Updates page shows the
  incoming version's notes, and the install window shows its summary.
  `updates.release_notes` is a read tool in the Read row.
- **Written before the `dev` to `main` pull request**, with `package.json` set
  to the same version, so `version.yml` takes that number instead of numbering
  from the highest tag. The structure and tone are in
  `.claude/rules/release-notes.md`, and a test holds the file to them.

**What would reverse this:** a release rhythm fast enough that writing notes by
hand is skipped, in which case drafts are generated from the log and still edited
by a person.

## 72. The title bar reads left to right, holds a list's search, and its buttons open dropdowns

Amends decision 54. The Title Bar frames moved the page title from the middle
of the window to the left, after a divider beside Search, Recent and Reminders,
and put New at the right of every screen.

- **The title sits at the left**, after the divider, or after the way back and
  a slash while a record is open. Calendar keeps the left slot for its toolbar.
- **New is a text button at the right everywhere.** Where the screen makes one
  kind of record it makes that at once; elsewhere it opens the New menu. With a
  document open the plus at the left stays, as the page frame draws it.
  Amended on 2026-11-14: a screen that starts several things opens a menu of
  its own with only those (Mail and Calendar, `NEW_MENUS`), and only
  Overview keeps the whole menu, because a menu of other screens' records on
  Mail was noise.
- **A list's search is in the title bar** (`app/TitleSearch.tsx`), on every
  screen that filters a list. Ctrl or Cmd F focuses it, an open message or page
  keeps the same keys for its own find, and Ctrl or Cmd Shift F opens the
  palette.
- **The bell and the agent open dropdowns**, the shape Recent already had. The
  bell lists what is overdue, due today and due soon. The agent lists what is
  waiting and what it did lately, and offers Approve and Reject only for a
  request that changes a record here. One that sends, signs, files or deletes
  says Review and opens the Agent screen, where its payload is shown in full
  first (decision 44). The service decides which is which, and approving goes
  through the same gate either way.

**What would reverse this:** a screen whose search needs more room than the
title bar has, or a request kind whose short line cannot say enough to be
answered from a menu, which would then say Review as well.

## 73. Microsoft accounts sign in through Microsoft, and the application ID is build configuration

Outlook.com and Microsoft 365 no longer accept a password from another
application, for IMAP or for SMTP. An account there is added by signing in to
Microsoft, and every other provider still takes a password or an app password.

- **The authorisation code flow with PKCE, as a public client.** There is no
  client secret, because a desktop application cannot keep one. The person
  signs in in the system browser, never in a window of Juno's, so Juno never
  sees the password. The redirect comes back to a one-off listener on
  127.0.0.1 with a port the operating system picks, which checks `state`,
  takes the code and closes (`services/microsoft-oauth.ts`). A web address is
  never the redirect, for the reason in decision 42.
- **What is asked:** `offline_access`, IMAP.AccessAsUser.All and SMTP.Send on
  outlook.office.com, and `openid email` so the address signed in to can be
  checked against the one typed.
- **Where the secrets go.** The refresh token is kept by the credential store
  under the account's credential key, like a password (decision 6). The
  database stores `auth_kind` and nothing else about it. Access tokens live in
  memory and are renewed a minute before they run out. A refused renewal sets
  `auth_expired_at`, the account says "Sign in again", and no sync asks
  Microsoft again until a person has (`services/mail-sign-in.ts`).
- **No agent signs in.** There is no tool that starts a sign-in, finishes one
  or returns a token, and `mail.accounts.create` adds password accounts only
  (security.md section 9).
- **The application (client) ID is build configuration**, like the update feed
  URL (decision 6 named only that and the signing certificate). It is public:
  it names the application to Microsoft and grants nothing on its own, so it
  is committed, in `electron/shared/oauth.ts`. While it is empty the two
  Microsoft tiles say "Coming soon" and cannot be picked.
- **Only Microsoft.** Gmail could sign in the same way, but Google's mail
  scope is restricted, and an application that asks for it needs a paid
  security assessment every year. Gmail keeps the app password, with a guide
  and a button to the page that makes one.
- **The servers are a table with sources.** Every tile on the Add account
  screen has servers checked against the provider's own help pages, written
  down in `shared/mail-providers.ts`. That check corrected two: Proximus sends
  through relay.proximus.be, and Combell through smtp-auth.mailprotect.be.
- **An account is saved only when both directions work.** The Ready step and
  "Test and connect" call `mail.accounts.connect`, which tries receiving and
  sending and adds nothing when either fails.

**What would reverse this:** Microsoft accepting app passwords for IMAP and
SMTP again, which would make the sign-in a convenience rather than the only
way in, or Google lifting the assessment, which would bring Gmail onto the
same flow.

## 74. A calendar subscription is read only, and its address is a secret

Juno subscribes to calendars it reads from an https address and keeps up to
date by itself: Google's secret address in iCal format, an Outlook published
calendar, public holidays, a booking tool. Settings > Mail accounts lists them
under the accounts (frames `190:628` and `190:797`), and the add-account flow
offers one for a Google account (`190:473`). Decision 11 said import comes
before sync; this is a third thing, reading someone else's calendar on a
schedule, and CalDAV is still a later phase.

- **Read only.** Its events are drawn in its colour and cannot be moved,
  resized, edited or deleted; a click shows one with a line saying where it
  comes from. The next fetch would put back anything changed here.
- **Its own tables.** `calendar_subscriptions` and
  `calendar_subscription_events`, not rows in `calendar_events` with a flag.
  Every query, edit, export, agent tool and right-click menu written for
  Juno's own events stays as it is and cannot reach a feed's event by
  forgetting a filter. The range query takes `includeSubscriptions` and adds
  them as items of their own kind, which the views must handle and the type
  checker makes them. A client's or a project's schedule leaves them out.
  Exceptions are JSON on the row, because nothing edits them.
- **The address is kept like a password.** Anyone holding a Google secret
  address reads the calendar, so it goes to the credential store, keyed by
  the subscription, and the row keeps the host and a hash (security.md
  section 1). No IPC channel and no tool returns it, an error names the host
  only, and removing a subscription forgets it.
- **Fetching is the main process's, under the guard pictures already use**
  (`services/public-fetch.ts`): https only, a public host on every redirect, a
  10 MB cap counted as the body arrives, 20 seconds, and If-None-Match and
  If-Modified-Since. The feed is hostile input (`services/calendar-feed.ts`):
  at most 10,000 events, text cleaned and cut short, a COUNT cut to 2,000,
  and an hourly rule dropped, as an import drops it.
- **A failed fetch keeps the last good events** and the reason is on the row
  in plain words. It is fetched once shortly after launch, then on its
  interval (15 minutes, an hour or a day) while Juno runs and is unlocked,
  and on demand from the row.
- **Asking Juno to fetch an address is the owner's decision.**
  `calendar.subscriptions.preview`, `create`, `update` and `refresh` are in
  the Send and file row, so they park whatever the levels say, and the owner
  reads the address before Juno goes to it. `remove` is in the Delete row.
  Reading the list is in the Read row, and `calendar.list_events` takes
  `include_subscriptions`.

**What would reverse this:** two-way sync with a calendar server, which would
make these events editable and their server the owner of them, as decision 23
already foresees for CalDAV.

## 75. Documents is a file explorer, and a template is a file in it

Amends decisions 19, 41, 49 and 62. Documents held PDFs made from a template
or imported, with Templates as a second screen behind a switch. The owner
wants one place that behaves like storage: any kind of file, kept under a
client, a project or nothing, opened, previewed, copied and signed from the
same list.

- **A document is any file.** `documents` keeps its rows, its versions and
  its owner rule (decision 48), and a version is now a file of any type with
  its own name and media type, not only a PDF. `pdf_path` stays the newest
  version's path, whatever the type, so everything that opens, sends or
  attaches "the document" keeps working.
- **The list is a folder tree.** The root holds a folder per client, a client
  holds a folder per project, and Unfiled holds what belongs to nobody. Those
  folders are the owner rule drawn, not rows. The owner may add folders of
  their own inside any of them (`document_folders`, five standard columns,
  soft deleted, a document holds a nullable `folder_id`). Moving a document
  between client and project folders is `documents.link`, so the rule in
  `document-owner.ts` still decides it. When a project changes client, its
  folders and documents go with it in the same transaction, and the change is
  refused when the new client already has a document of one of their titles.
- **Files stay in Juno's documents folder** (decision 39 and the folder
  setting), named by Juno, not mirrored as a tree on disk. Show in folder
  opens the file's real place. Mirroring the tree on disk would make a rename
  in Explorer and a rename in Juno two truths.
  Amended: the owner removed Show in folder everywhere; a file is reached in
  Juno, not in Explorer.
- **A click previews and a double click opens.** One click opens the full
  preview over the content area, held for the double-click time so a double
  click does not show it first; a double click opens the file in the default
  app of the operating system. Ctrl or Cmd and Shift select without opening.
  With the list focused, Space previews and Enter opens. The same holds for a
  mail attachment and a project's file.
  Amended by decision 97: a double click and Enter open it in Juno too, and
  its own app is reached from the preview's header and the menu.
- **An edit made in another app is a new version.** A version's file is never
  written to after it is kept. Opening the newest version in its default app
  opens a working copy beside it; when Juno sees that copy's bytes differ from
  the newest version (on focus and when the document is opened), it keeps them
  as a new version, from "Edited outside Juno". A signed version is opened
  read only.
- **Copy, duplicate, rename, move, delete.** Duplicate makes a new document
  from the newest version in the same place. Copy to puts a duplicate in
  another client, project or folder. Rename changes the title and not the
  files. Delete is the soft delete it was, and still parks for an agent.
- **Adding is one step.** Drop files anywhere on the screen, or Add, and they
  land in the folder that is open. When a file looks like one already there
  (decision 39's text match, or the same name), the two are shown side by
  side and the person picks: a new version of that one, or a document of its
  own. Nothing is filed as a version on a guess.
- **Templates are files in a Templates folder.** The Templates screen and the
  Documents | Templates switch are gone. Each document template is listed in
  a Templates folder at the root; opening one opens the canvas editor it
  always had, and Use makes a document from it the way the template screen
  did, inputs first, then the place. Components stay reachable from the
  editor. The template tables, services and tools stay as they are, so
  nothing an agent or an older document relies on moves. Styled mail stays in
  Mail.
- **Pages stay documents** (decision 62) and open in the page view.
- **Dragging a document out drags a copy of its newest file**, named by its
  title, in a folder of its own under the system's temporary folder
  (`services/document-drag.ts`). Not the kept file: an app it is dropped on
  may open it in place and save into it, and a kept version is never written
  to. The window names the documents by id; the main process starts the
  platform's drag. The same drag let go of over a folder in Juno moves the
  documents, and over the composer attaches them.
- **Making something in a folder is one write.** Generating from a template
  and writing a page take the folder (`folder_id` for an agent) and the place
  rule resolves it, rather than the window making the document and moving it.
- **A preview asked for from another screen goes back there.** A document
  opened from a client's or project's Documents tab, a timeline, Recent, the
  palette, the Agent screen or Mail is previewed over that screen rather than
  in place of it: the shell keeps the screen mounted under React's
  `Activity`, hidden, with its effects stopped and its title bar controls
  withdrawn, and draws Documents in a second sheet on top (`lib/return-to.ts`
  decides which requests do). Escape, the close button and the way back in
  the title bar return to it with its tab, its scroll and the row that was
  focused. Going to a folder from the preview, or deleting the document,
  leaves Documents where it is. Asked for from Documents itself, a preview
  lands in its folder as before.

**What would reverse this:** wanting the tree in Explorer as well, which is a
sync of a folder on disk with its own decision about who wins a rename.

**Amended by decision 81.** There is no tree, no folder of the owner's own and
no Documents screen any more. The file handling above (any file, a click
previews and a double click opens, versions from an edit outside Juno, copy,
duplicate, rename, move, delete, the comparison before a file is kept, the
drag out) is the same, on a client's and a project's Documents tab. Templates
is a screen of its own again, and a preview asked for from another screen is
drawn over it as before, by itself rather than inside Documents.

## 76. Every file has a preview, made in the main process and shown from its own origin

The preview is decided by the file's type, in the main process
(`services/file-preview.ts`), and handed to the window as something to draw,
never as a path:

- **PDF** in the existing viewer.
- **Images** (PNG, JPEG, GIF, WebP, BMP, ICO, AVIF) and **SVG** as an image.
  An SVG is drawn by `<img>` only, which runs no script in it.
- **Word** (`.docx`) through Mammoth to HTML, **spreadsheets** (`.xlsx`,
  `.csv`) through ExcelJS to a table per sheet, **text, Markdown, JSON and
  code** as text. HTML made from a file is sanitised like a mail body and
  served from `app://preview/` with its own policy, in an empty sandbox,
  as decision 20 does for mail.
- **Apple iWork** (`.pages`, `.numbers`, `.key`) by the preview picture the
  file carries inside its zip.
- **Anything else** by the thumbnail Windows makes for it
  (`nativeImage.createThumbnailFromPath`), with the file's name, size and
  type. A file with no preview at all says so and offers Open.

Large files are cut: the first sheets and rows of a spreadsheet, the first
part of a text file, with a line saying what was left out.

Word files, workbooks, CSV and PDF text are parsed, and two files' words
compared, in a worker thread the main process starts the first time it
needs one (`workers/file-worker.ts`,
run by `services/file-reader.ts`), one job at a time and each with a time
limit of thirty seconds, after which the worker is ended and the person is
told to open the file in its own app, so a large file never holds a window.
What a file's ZIP says it unpacks to is still checked in the main process,
before any bytes are handed over.

## 77. A file becomes a PDF through Word when Word is there, and through Juno when it is not

Signing and Convert to PDF need a PDF. Decision 19 kept a Word converter out
of the path to a signature because it would be a dependency to install. It
still is not one: when Microsoft Word is installed, Juno asks it to save the
file as PDF, which keeps the layout exactly; when it is not, Juno converts the
file itself, through Mammoth and `printToPDF`, and says that the layout may
differ. Spreadsheets convert through the table preview, images and SVG are
placed on a page. The PDF is kept as a new version of the same document, so
the original stays, and signing then works as decision 38 describes. A
document from an unreviewed template is still a specimen and still cannot be
signed.

Word is driven from the main process with a script whose paths come from the
service, never from the window or an agent, and the run has a time limit.

**What would reverse this:** a converter that ships inside the app and keeps
Word's layout, which would replace both paths.

## 78. A message that has not gone out is edited or deleted, never cancelled

The outbox had a Cancel that left a message in a fourth state, neither a draft
nor gone. A draft is now edited or deleted. A message waiting for approval or
in the queue is taken back to a draft by Edit, which opens it in the composer,
or deleted. `mail.outbox.cancel` is gone; `mail.outbox.update` changes a
draft's recipients, subject or body (the Write mail drafts row, like the drafts
it edits) and `mail.outbox.delete` deletes one (the Delete row, so it parks).
Messages already cancelled became drafts in the migration that removed the
state.

## 79. A conversation's attachments go to its project in one click

Docs a company sends belong to the job they are about. Saving one used to be
a preview, a column of pickers and a comparison every time. Now a
conversation filed under a project saves its attachments there in one
click, one filed under a client only under the client, and the place picker
is one step away (Save to...) for anything else.

- **One service, `services/document-mail.ts`.** `forThread` lists a
  conversation's attachments, each with the document it already is, and
  where a one-click save puts the rest; `saveFromThread` saves some or all of
  them. Both adapters call them: `documents.threadAttachments` and
  `documents.saveThreadAttachments` over IPC, `documents.list_from_thread`
  and `documents.import_from_thread` for an agent. The save is in the Change
  records row like `documents.import_from_mail`, and when it parks the
  request lists every file it would save.
- **Each file is checked the way a drop is.** The same bytes as a version
  already kept are skipped and said so; a file that looks like a document
  already kept (its words, or its name in that place) is held back and the
  window opens the comparison (decision 39); anything else is saved straight
  away, and the toast has Show, which opens it in the explorer.
- **Already kept is decided by bytes, in the service.** A version recorded
  from that attachment, or one with the same hash, makes the attachment show
  "In documents" and open that document instead of offering a second save.
  The reader, the menu and an agent ask the same function.
- **A conversation filed under nothing asks where**, starting from the
  project the mail suggestions would offer (`suggestions.projectForThread`,
  under the same switch and the same Not now), and offers to file the
  conversation there in the same call. A link that cannot be made (a project
  of another client) saves nothing.
- **The project alone decides the place** when the conversation has one,
  because a project brings its own client and the conversation's client may
  be a supplier writing about it.
- **An attachment's menu is the platform's now** (amends decision 59): the
  `attachment` kind, with the `untrusted` context leaving Open out for a
  sender who is not trusted.

**What would reverse this:** a business whose mail about one job routinely
carries files for another, where the one-click save would file in the wrong
place more often than the picker costs.

## 80. File types are shown with a bundled third-party icon set

Amended by decision 93: the icons are now drawn for Juno. What stays from
here is that a type has its own colour, that the icons are images and never
themed, and the one component and the mapping under it.

The documents explorer, a mail's attachments, a project's files and the
preview header used to draw a file by a glyph of its family, tinted from the
status colours. The owner wanted the icons people already recognise: a Word
page is the blue one, a PDF the red one, and they mean the same here as they
do in the rest of the system.

- **One set, the "vivid" icons of file-icon-vectors (MIT).** Flat, one page
  shape, small files, a label for the type on each, and they read at 16px in
  a row and at 36px on a tile. The other candidate, the file icons of
  material-icon-theme (MIT), has a handful of family icons and none for
  Pages, Numbers or Keynote. The set's classic style is gradient-heavy and
  five times the size. The files are copied unchanged into
  `src/assets/file-types/` with the licence in `SOURCES.md`; the package is
  not a dependency.
- **They are images, never themed.** Like the provider logos (styling.md
  section 2) they keep their own colours in both themes and never go through
  `Icon.tsx`. A set that is hard to read on a surface is fixed by the tile
  around it, not by recolouring the file.
- **One component, `components/FileTypeIcon.tsx`,** over a pure mapping in
  `lib/file-type-icon.ts` (extension first, then the declared type, then a
  blank page). It replaces `AttachmentIcon`, and the project file rows use it
  where they drew a kind glyph. A real thumbnail still wins over the icon. A
  page document keeps Juno's own note glyph, and a folder keeps its own.
- **Types the set lacks borrow a neighbour.** Numbers takes the spreadsheet
  icon, an OpenDocument presentation the presentation one, a message the blank
  page. Drawing those would be our own artwork, which this decision is
  about avoiding.

**What would reverse this:** the set being withdrawn or its licence changing
(the copies here stay under the MIT notice), or a design that draws file types
in the interface's own colours.

## 81. Documents live on a client's and a project's Documents tab

Amends decisions 48, 61, 62 and 75. The owner wanted no folders and no Documents
place: a file is about a client or a job, so it is found under that client or
that project, and a tree beside the records was a second way to file the same
thing.

- **The rail is six places and Settings:** Overview, Calendar, Clients,
  Projects, Mail, Notes. The digits follow it from the top, so the Agent is
  Ctrl or Cmd 7. New page, Import a file and Ctrl or Cmd Shift N are gone
  from the title bar's New: a page and a file are made on a Documents tab,
  where it is already known whose they are.
- **A client's and a project's Documents tab is the explorer, for that
  record.** A list or tiles, sorted by any column, the file type icons, one
  click previews over the content area and closing comes back to the tab, a
  double click opens it in Juno too (decision 97), F2, Ctrl or Cmd D, C, X and V, Delete
  with an undo, a drop from Windows with the comparison first, a drag out,
  and Copy to and Move to through a picker of clients and their projects
  (`DocumentsPanel.tsx`, `RecordPickerDialog.tsx`). A client's tab lists its
  projects' documents too, with the project in a column; a project's tab
  lists its own. New makes a page or a document from a template there.
- **No folders.** The owner cannot make one. `document_folders` stays in
  the database with its rows soft deleted, and migration 0035 takes every
  document out of the folder it was in and keeps it under that folder's
  client and project, so nothing moves away from the record it was about.
  The folder tools and channels are gone, and `folder_id` is no longer read
  or written.
- **A project's own files are on its Documents tab too**, under its
  documents as Project files. They keep their own storage (decision 35): a
  project file is a file on disk in the project's folder or linked where it
  is, and a document is a record with versions. Moving them into one list
  would have meant a version history for a linked export, or a project
  folder for every contract, and neither is wanted. One place per project to
  look, two kinds of file in it.
- **Templates is a screen without a rail entry, lit under Projects**, as
  Styled mail is under Mail. It is reached from the Templates button and New
  on a Documents tab, and from the palette. Opened from a record, a document
  made from a template is kept under that record, Done shows it on its tab,
  and the way back in the title bar goes to the record. The list, the
  editors, Import Word file and Components are as they were.
- **A new document asks for a client or a project.** Adding files with no
  record in view, saving a mail attachment from a conversation filed under
  nothing, and keeping a document from a template all ask which. The
  services still accept a document kept under neither, for an agent and for
  what older installs hold, and those are listed on the Overview as Files
  without a client, each with a way to pick a place, and See all opens the
  whole list (`documents.list_unfiled` for an agent).
- **A preview asked for from another screen** (a timeline, Recent, the
  palette, the Agent screen, Mail) is drawn over that screen and goes back
  to it (`DocumentCover.tsx`), as decision 75 described with Documents
  underneath.

**What would reverse this:** a business that files the same file under
several clients, or keeps files that belong to no client or project as a
matter of course. Either wants a place of its own for documents again, and
it would be a decision about that place, not a revert of this one.

## 82. Document templates are removed, and Files is the seventh place

Amends decisions 19, 41, 62, 65, 75 and 81. The owner used none of the
document templates and wanted the room they took: a file is something that
arrives, is written in Word or kept as a page, and the canvas on paper, the
components and the Word import were a second editor nobody opened. The same
owner keeps files that are about no client and no job, the terms and
conditions, a price list, the logo, a checklist, and wanted a place for them
that is not an exception on the Overview.

- **Document templates are gone, in every layer.** The Templates screen, its
  editors, Components, Import Word file, using a template, the Templates
  button and New from a template on a Documents tab, the palette command,
  the services, the channels and the agent tools (`templates.*`,
  `templates.components.*`, `templates.import_docx`, `documents.generate`)
  with their permission rows. A first install is given no example any more.
  Mail templates and Styled mail are a separate thing and stay as they are
  (until decision 85, which makes a styled mail an ordinary mail).
- **The rows stay, soft deleted.** Migration 0036 sets `deleted_at` on every
  document template, its pictures, every component and their pictures, and
  drops no table: a document made from a template keeps the `template_id` it
  was made with, the row it names still exists, and nothing reads it. Such a
  document is an ordinary document: it opens, previews, prints its stored
  body again and is signed like any other. One that came from a template
  nobody reviewed stays a specimen and still cannot be signed, because what
  it says has not changed; the way out is the owner's own checked text as a
  new document.
- **Files is the seventh place on the rail**, after Notes, with the
  documents glyph. It is a client's Documents tab with no client: the same
  list, tiles, columns, keys and menus (`features/files/FilesScreen.tsx`
  over `DocumentsPanel` with the place `{ files: true }`), a search in the
  title bar, and New makes a page and Add files keeps files there, without
  asking for a place. It replaces the Files without a client card and list
  on the Overview. Adding files with no record in view, Copy to and Move to
  all accept Files as an answer. The digits follow the rail, so Files is
  Ctrl or Cmd 7 and the agent Ctrl or Cmd 8.
- **The lists behave like a file explorer**, in Files and on every Documents
  tab. A click selects one, Ctrl a click toggles one, Shift a run, Ctrl A
  everything, the arrows move and Shift extends, Escape and a click on the
  empty space let go, and the bar reads "3 of 7 selected". Enter opens,
  Space previews, Delete deletes with an undo, F2 renames, Ctrl D
  duplicates, Ctrl C copies, Ctrl X cuts and Ctrl V pastes, while the list
  or its empty space has the focus. The right-click menu is the platform's
  (decision 59): Open, Preview, then Copy, Paste, Duplicate and Rename, then
  Copy to, Move to and what a file can have done to it, then Delete; with
  several selected only Copy, Duplicate, Copy to, Move to and Delete; and on
  the empty space Paste, New page and Add files. Duplicate and Copy to copy
  a page too, with its own copies of its pictures (decision 104).
- **Copy and paste go through the system clipboard, read in the main
  process.** Copying documents puts a copy of each newest file, named by its
  title, on the Windows clipboard, so they paste into Explorer. A paste
  takes, in this order: documents copied in Juno while the clipboard still
  holds what that copy put there (pasted as copies, or moved after a cut);
  files copied in Explorer, all of them, through the questions Add files
  asks; a picture, as "Pasted image" and the date and time; text, as
  "Pasted text" and the date and time. The window only says where to paste
  and never names a path. Chromium reads only the first file of a copy and
  cannot write a list, so on Windows the file list is read and written by
  PowerShell's Get-Clipboard and Set-Clipboard, in a script whose text never
  changes, with the paths passed as data (as decision 77 hands Word its
  paths). A smoke run uses a clipboard of its own.
- **Reading the clipboard is not an agent tool.** It is something a person
  does at the window, like opening a menu (decision 59), and an agent that
  could read whatever the owner last copied would see a password manager's
  output as readily as a file. What a paste makes is made by tools an agent
  already has, `documents.duplicate` and `documents.copy`, and one new one,
  `documents.create_file`, which keeps text or base64 bytes as a document,
  in the same permission row as `documents.import`.

**What would reverse this:** documents that are the same text filled in for
every client, often enough that writing them by hand costs real time. That
would be a decision about generating documents again, starting from Word,
not a return of the canvas on paper.

## 83. A file's preview is a viewer: Office lays out Word and decks, iWork shows its words, and everything zooms

Amends decisions 76 and 77. The owner wanted the full preview to feel like a
real viewer: a Word file as it prints, a deck's slides, a Pages file's words,
and the zoom, selection and copy any reader has, without ever editing the
file.

- **Word and PowerPoint lay out their own files.** When Word is installed a
  `.docx`, `.docm`, `.doc`, `.rtf` or `.odt` is previewed as the PDF Word
  makes of it, and when PowerPoint is installed a `.pptx`, `.pptm`, `.ppt`,
  `.pps`, `.ppsx` or `.odp` the same way through PowerPoint, so pages and
  slides scroll with their real layout in the PDF viewer
  (`services/office-preview.ts`). The program reads a copy in a folder of its
  own under the system's temporary folder, driven exactly as decision 77
  drives Word: a script whose text never changes, the paths as environment
  variables, macros forced off, a password it fails on rather than a hidden
  prompt (PowerPoint takes it after the name, `name::password::`), a time
  limit, and the copy of the program a stopped run left behind stopped too.
  One run at a time for both programs (`word-convert.ts`), because
  PowerPoint is one process per session and two runs would share it.
- **What they make is kept.** The PDF goes to `preview-cache` in the data
  folder, named by the version's id or by the hash of the bytes, never
  beside a document and never by a file name, with a ceiling of 512 MB
  pruned by when each was last looked at (`services/preview-cache.ts`). A
  deleted version takes its PDF with it, at once and at the next start for
  one deleted any other way. The first look at a contract takes Word about
  seven seconds and a short deck about five; the second is a file read.
  Convert to PDF takes a deck through PowerPoint too and uses a preview's PDF
  when there is one. A tile on a Documents tab never starts either program:
  it takes their PDF only when a full preview already made it.
- **Without the program, or when it fails, nothing is an error.** A Word file
  is its HTML as before, a deck the picture Windows draws, and a file the
  program failed on is not tried again until Juno restarts. A smoke run
  starts neither program unless `JUNO_SMOKE_OFFICE=1` is set.
- **An iWork file shows its picture and its words.** Windows has nothing that
  draws Pages, Numbers or Keynote, and the picture a file carries is its first
  page only. Its `Index/*.iwa` files are Snappy-compressed protobuf objects,
  read by a small decoder and a schema-free protobuf reader in the file
  worker (`services/iwork-read.ts`), inflating only those entries and
  checking every length. The text lives in its text storages and its tables'
  string lists. Pages shows its running text in order, then its tables and
  boxes; Keynote the words on its slides and its presenter notes; Numbers the
  words in its tables and boxes. The order of slides, of tables and of a
  workbook's cells lives in messages that differ between the apps and their
  versions, so it is not read and the preview says so. A Keynote file's
  slide thumbnails, a workbook as a grid and numbers in cells are not shown.
  An agent's `documents.preview` and the match against kept documents read
  the same words.
- **Every kind zooms, nothing edits.** The zoom is the same in every kind
  (`lib/preview-zoom.ts`): the viewer's toolbar (zoom out, the percentage,
  zoom in, fit), Ctrl or Cmd with the wheel, Ctrl or Cmd with plus, minus and
  0, which goes back to fit. A PDF page is drawn again, sharp, at every zoom,
  with pdf.js's text layer over it, so its text is selected and copied, and
  the page being read is counted ("Page 2 of 7"). A picture fits the view
  and is dragged to pan once it is larger. Text, a table and Word as HTML
  scale their type. Ctrl or Cmd F finds in a PDF, text and an iWork file's
  words; it does not reach into Word's HTML, which runs in a frame that
  lets nothing out. A sheet's cells are selected with a click, Shift, a drag
  or Ctrl or Cmd A, and copied as tab-separated text. Ctrl or Cmd C copies
  the selection, or a picture as a picture through the main process, read
  from the same source the preview was made from; it never copies the
  documents behind the preview. Escape clears a selection before it closes
  the preview. Copying a picture has no agent tool, for the reason a paste
  has none (decision 82).
- **The header is icons.** After the name and Previous and Next: Open in its
  app and Convert to PDF as icon buttons with the application's tooltips,
  then Download, the "..." menu and the details toggle, as the frames
  `15 Documents / Preview, Word` and `15 Documents / Preview, workbook`
  draw it. Convert and sign is gone from the header; Sign is in the "..."
  menu and converts first when the file is not a PDF yet.

**What would reverse this:** a renderer for Word, PowerPoint or iWork that
ships inside the app and keeps their layout, which would replace the Office
route and the iWork words both; or the owner asking for edits in the
preview, which would be an editor and a decision of its own.

## 84. Outbox is a place of its own, and mail's status is one line

Drafts used to list everything Juno had not sent: drafts, messages waiting
for approval, queued ones and ones that failed (decision 78). A message that
did not go then sat among the drafts, where nobody looks for it, and the
foot of the folders stacked a line for every account and every kind of
waiting message until it pushed the folders up.

- **Outbox is listed under every account, after Sent** (after Drafts or
  Inbox when there is no Sent), and once under All accounts. It is Juno's and
  not a folder on the server: it lists what is waiting for approval, queued,
  being sent or failed, has no threads, takes no drops and has no folder
  menu. Its count is how many it lists. Drafts lists the server's drafts and
  the drafts Juno keeps, and `mail.threads.count_drafts` counts the same.
  Sending a message opens Outbox on it, where it can be followed until it
  has gone; saving a draft opens Drafts.
- **The conversation shows it too.** A reply in Outbox carries an Outbox
  chip, as a synced message carries its folder, and says where its time
  would be how far it got: Waiting for you, In Outbox, Sending, or Not sent
  in red with a red node on the graph.
- **The status is one line with a dot** (`mail-status.ts`). Green when
  nothing needs you, yellow for one thing, red for more than one, or for one
  that stops everything: no connection, or no account syncing at all. One
  problem is named on the line; more are counted ("2 things need you"). A
  click opens the list above it, problems first, every account on its own
  line with when it last synced, each with its Try again or Show. Syncing
  and a queued message are not problems: the line says what is happening
  with a turning icon and stays green.
- **Juno's own messages are picked like threads.** In Drafts and Outbox a
  row's left edge is a box, shown on hover and while anything is picked, and
  the bar then offers Send (Drafts only) and Delete for all of them, after
  one question that names the count. `requestSendMany` and `removeMany` do
  each message on its own and name the ones they could not, with why, so one
  draft without a recipient does not hold back the rest. Deleting several is
  `mail.outbox.delete_many` for an agent, in the Delete row; sending several
  has no tool, like sending one.
- **Going to a folder closes an open message.** The composer saves what is
  not saved yet and closes, as Escape does, so the folder clicked is what
  shows.

**What would reverse this:** a server-side Outbox folder that Juno writes to,
which would make it an ordinary special folder.

## 85. A styled mail is a mail, and a new one starts from a copy

Styled mail was a template: laid out once on a screen of its own, then used
through Link, Fill and Review, which filled in the values it asked for and
sent it in one step (decisions 44 and 47). Nothing of that was a mail. It
could not be left half written, it was not in Drafts, it could not be opened
again after it went, and the next one like it meant filling the same fields
in once more. What a person wanted was the mail they sent last month, with
two lines changed.

So a styled mail is an ordinary mail that happens to be laid out on the
canvas, and that is all it is.

- **It is a draft from the start.** `mail_outbox` carries the canvas in
  `layout_json` (migration 0037, null on a plain mail), and `body_html` is
  compiled from it on every write, the invariant `mail_templates` always had,
  so the sender, the reader and the Sent copy never learn a canvas exists.
  The editor (the canvas editor of decision 37 and after, with To, Subject,
  the paperclip, Delete and Send over the sheet) saves to Drafts after a
  pause, as the plain composer does, and only when something changed, so
  looking at a draft never moves the seal of an agent's request to send it.
  A draft whose `layout` is set opens in that editor from Drafts, from Outbox
  and from an agent; any other opens in the composer.
- **A new one is a copy.** The Styled mail column in Mail is a Start from
  list (`services/mail-styled.ts`): styled mails, drafts and sent ones,
  newest first, then the saved designs. "Use a copy" makes a draft with the
  source's canvas and subject and nobody in To, and "New, empty" makes one
  from a blank canvas. Recipients are never copied: who an earlier mail went
  to says nothing about who this one is for.
- **The old templates stay, as saved designs.** No row of `mail_templates`
  is changed or deleted. Each is a card that can be copied, and can be taken
  out of the list, which sets `hidden_at` (decision 16). There is no screen
  that manages them, nothing edits one, and a first install still gets the
  one example. A design written as HTML before the canvas is read into a
  canvas when it is copied.
- **There is no fill step.** A design that declared inputs has each
  `{{document.<key>}}` written out in the copy as the input's starting value,
  or its label when it has none, to be written over in place. An input block
  becomes a paragraph or a picture, a picture with nothing to start from is
  the editor's empty picture, a line kept only while a value was present is
  kept, and one kept only while it was absent goes. The five variables of
  decision 66 are the one thing still filled in, when the message is sent,
  for a canvas as for a plain mail; any other braces left on a canvas stop
  the send, because nothing would fill them.
- **A styled mail is never a reply or a forward.** Those quote what they
  answer and thread under it, and a canvas has no place for either. The
  service refuses a layout on a draft that answers a message, and
  `createReply` takes none, for the window and an agent alike
  (`MailStyledReplyError`).
- **There is one way to send, for a person and for an agent.** A draft,
  through `requestSend`: Send in the editor, or `mail.send`, which parks
  under Agent as before. `mail.send_from_template` and the tools that wrote
  templates are gone. An agent reads what can be copied (`mail.styled.list`,
  `mail.styled.get`), starts a styled draft (`mail.styled.create`, in the
  drafts row beside `mail.draft`), and changes its layout, recipients and
  subject with `mail.outbox.update`.
- **What went with it.** The Styled mail screen, the template page, Link,
  Fill and Review, the inputs editor and the Input element of the canvas
  toolbar; the `mail-templates` screen; the service functions that edited,
  duplicated, rendered and removed a template; `sendFromTemplate` and its
  review; and `mail_outbox.template_id` as something written or read. The
  column stays, because the schema only ever grows.

This amends decision 44 (one way to send, not two), decision 43 (a template
is no longer filled by anyone), decision 47 (nothing fills a mail template's
inputs any more; they are read once, when a design is copied) and decision
82, which said mail templates and Styled mail stay as they are.

A request an agent parked with a tool that is gone can still be read under
Agent and can no longer be approved: the answer is that the tool does not
exist, and the agent asks again with a draft.

**What would reverse this:** the same message going to many people with one
value changed in each, often enough that copying and writing over it by hand
is the slow part. That is a mail merge, and it would be built as one: a list
of recipients over one styled draft, not a template with a form in front of
it.

## 86. An agent's result is sent once, and a read comes whole

Every result of a tool went to the client twice: indented as text, and again
as `structuredContent`. Whoever reads the reply pays for both, and the second
copy says nothing the first did not. With about 250 tools listed on every
connection, lists whose rows carried whole bodies, and a client's details
spread over six reads, most of what an agent read was packaging.

- **A result is one text block of compact JSON.** `contentOf` in
  `mcp/http-server.ts` writes it, with no indentation and no
  `structuredContent`. The protocol asks for `structuredContent` only from a
  tool that declares an `outputSchema`, and no tool here declares one, so
  leaving it out is what the specification describes for such a tool. The
  text block is the part every client reads: Claude Desktop through the
  extension, whose bridge forwards a reply as it is, and a client connected
  by address. A client that read only `structuredContent` would now find
  nothing; none is known that does for a tool with no output schema.
- **A list returns rows made for a list.** `documents.list`,
  `documents.list_unfiled` and `mail.outbox.list` leave the body out for an
  agent, through a `withBody` option the service takes and both adapters
  pass, so the window's lists are what they were. The body is on the single
  read. An outbox row carries the start of its text instead.
- **A read comes whole.** A conversation with its bodies
  (`mail.threads.get_full`), several bodies (`mail.messages.body` with
  `ids`), several files' words (`documents.preview` with lists), and a client
  or a project with what belongs to it (`clients.get_full`,
  `projects.get_full`). Each has a ceiling and says when it is reached: a
  page of ten messages with the offset of the next, a body cut at a stated
  length with its whole length beside it, twenty of a client's projects with
  the real count. The single reads stay as small as they were.
- **A change comes whole.** A client's emails, phones, addresses, links and
  contacts are added and edited in one call, one transaction and one
  approval that lists every change in words (`clients.update_details`), and
  removed in one call (`clients.remove_details`). They are two tools because
  a tool has one permission row: a call that removes has to wait for a
  person whatever the levels say (decision 57), and a call that only adds
  should not. Several documents move in one call (`documents.move_many`) or
  are removed in one (`documents.remove_many`, under Delete), each as one
  request naming every document. There is no bulk `documents.link`: it would
  be the move without the check that a title is unique in a place (decision
  48).
- **A request that could never run is refused when it is made.** The bulk
  calls rehearse their change in a transaction that is rolled back
  (`rehearse` in `services/bulk.ts`), so the person is only ever asked about
  something that can happen.
- **The tool list is held to a size.** The sentence about approval is one
  clause, the canvas is described once and briefly with a pointer to the
  tools that return one, the Markdown subset is spelled out on `mail.draft`
  alone, and a write no longer states the default `destructiveHint`.
  `mcp/tool-budget.test.ts` fails when the list passes its budget, so a long
  description is a choice somebody makes. With eleven tools more than 1.4.3
  the list is 205,657 bytes against 212,043.

**What would reverse this:** a client that needs typed results. Then the tools
it needs declare an `outputSchema` and return `structuredContent` beside the
text, tool by tool, which is what the protocol expects.

## 87. An agent can look at a picture, and what it is sent is a drawing

An agent could read a file's words and never see it. A photo a client mailed,
a drawing in a project and a scanned contract with no text layer were all a
name and a size. `mail.ts` said opening an attachment is a person's decision,
which was right about the bytes and wrong about what an agent needs to be
useful with a scan.

- **A service marks pictures, and the server sends them.** A service returns
  `agentContent(value, pictures)` (`shared/agent-content.ts`) and the agent
  server turns the value into the text block and each picture into an image
  block. The server knows nothing about which tool it was. Whatever keeps a
  result (an approved request's row, an automation's log) keeps the words and
  drops the pictures.
- **One tool, by id.** `documents.view` takes a document, a version, a mail
  attachment or a project file, the same four sources a preview takes
  (decision 76), and never a path. An inline picture that came with a message
  is an attachment and is named the same way. A Word file or a deck is shown
  only when Juno already has the PDF its own program made (decision 83); no
  program is started for an agent's look.
- **What is sent is a drawing, never the file.** Each picture is scaled so its
  longer edge is at most 1568 pixels and encoded again as JPEG or PNG. One
  file gives one picture or up to three pages of a PDF; a list of up to three
  files gives one each. All the pictures of a call share 720,000 bytes before
  base64, which stays under the megabyte some clients allow a reply, and a
  picture is encoded smaller until it fits. An SVG is drawn as a picture,
  which runs nothing, and the drawing is what leaves.
  `services/agent-pictures.ts` checks every picture that comes back, its
  type, its first bytes and its size, before it is sent.
- **Nothing is fetched.** The bytes are the ones on this machine. A picture a
  mail only points at was never downloaded (decision 20) and is not
  downloaded for an agent either.
- **The drawing happens in a window built for hostile input**
  (`services/picture-raster.ts`): sandboxed, with no preload, a session of
  its own whose every request to the network is cancelled, a content policy
  that names no host, no navigation and no permissions, one window for one
  file, destroyed when it is done or after 45 seconds. Chromium decodes the
  picture and pdf.js, the legacy build the viewer in the app uses, draws the
  page. No native image library is added: this machine cannot build one
  (decision 18).
- **It is a read.** `documents.view` is in the Read row. The owner who turned
  reading off, or set it to ask, has decided about pictures too. With reading
  set to ask, an approved look runs and its pictures are not kept with the
  request, so the agent learns it was approved and has to ask again to see.

**What would reverse this:** a client that cannot take image blocks, which
would get a text block saying so, or scans that need better than 1568 pixels
to read, which would raise the edge and lower the pages a call returns.

## 88. A mail is kept as a document by printing it

A conversation's attachments could be kept (decision 79). The mail itself,
the sentence in which a client agreed to a price, could not: it lived in the
mailbox and nowhere else.

- **One message becomes one PDF** (`services/mail-document.ts`,
  `documents.import_message`): From, To, Cc, Date, Subject and the names of
  its attachments, then its body. It is filed as any imported file is, under
  the place named, or else the conversation's project, its client, or Files.
  The title is the subject and the day it was sent, with a number after it
  when that is taken. The header is in English because it is the owner's own
  record, not something a client reads.
- **The body is the reader's, made safe the same way.** It goes through
  `sanitiseHtml` with a `print` option, which leaves the script out
  altogether. Pictures that came inside the message are in the PDF. A picture
  it only links to is not, and the header says how many were left out. The
  print window runs no script and its session cancels every request to the
  network (`printForeignPage`), so the page's own policy is not the only
  thing between a tracking pixel and the network.
- **It is a change to local records, like keeping an attachment.** For an
  agent it sits in the row of `documents.import_from_mail`, so it asks first
  unless the owner allowed changes, and nothing leaves the machine either
  way. With `include_attachments` the message's attachments go through
  `saveFromThread`, checked as a drop is, to the same place.
- **A received file goes out again without becoming a document.**
  `mail.outbox.attach_from_mail` copies an attachment of a received message
  onto a draft, and `mail.forward` writes a forward as a draft with the
  original's attachments on it, whole or not at all. Both write a draft only.
  A forward is plain: a styled mail is still never a forward (decision 85).
- **The window did not offer any of this at first.** Keeping a mail and
  forwarding with attachments were the agent's alone until they were drawn.
  Forwarding followed in decision 98 and keeping a mail in decision 103.

**What would reverse this:** the owner wanting the original message itself,
headers and all, for which an `.eml` kept beside the PDF is the answer.

## 89. Every list selects the same way, and a delete is undone, not asked about

Five lists had five habits. A click opened a client and a project, selected a
file, showed a note, and replaced the whole mail list with the conversation.
Ctrl A worked in two of them, Shift in three, and each drew its own bar for
what was selected. Nothing learned in one place carried to the next.

- **A click selects, a double click or Enter opens.** In Clients, Projects
  and Files, as in a file manager. Mail and Notes have a pane beside the list,
  so there the selected row is what the pane shows and there is nothing for a
  double click to add. One hook does all of it, `lib/use-list-selection.ts`,
  over the pure rules in `lib/list-selection.ts` and `lib/list-keys.ts`.
- **A press selects, before the button comes up.** A row that is not selected
  takes the selection on mouse down, which is what makes a list feel direct. A
  press on a row already selected waits for the click, because it may be the
  start of dragging the whole selection.
- **The same keys everywhere.** Ctrl and Shift with a click, Shift with the
  arrows, Ctrl A, Escape, Home and End, typing the first letters of a name,
  Delete. They are heard on the window, so they work as soon as the screen is
  up, and are left alone under a dialog, a menu or a preview. The box that
  appears on a row under the pointer stays as a second way of building a
  selection, since not everybody holds Ctrl.
- **A right click acts on the selection.** On a row outside it, that row
  becomes the selection first. Several rows get a short menu of what applies
  to all of them (the `several` contexts in `services/menu-registry.ts`).
- **One bar for several rows** (`components/BulkBar.tsx`): it floats over the
  foot of the list from two rows up, says how many of how many, and holds the
  same few actions the menu does. One row needs no bar: its actions are on the
  row, in the menu and on the keys.
- **Delete does not ask, it offers Undo.** Clients, projects, notes and
  documents are soft deleted, so the message that follows carries Undo and
  Ctrl Z takes it. A question before every delete is answered without being
  read. What cannot be brought back still asks: Delete forever in mail's
  trash, emptying a folder, an unsent message.
- **Mail reads beside its list.** Folders, list and conversation stand side
  by side, so filing one leads straight to the next and the list is never
  left. Under 860px of window the conversation takes the list's place, with
  its way back, as before. Arrow keys open a conversation once they rest
  (160ms), so walking the list does not read every message on the way.
- **The folders fold away while a conversation is read.** In a window under
  1500px the message needs the room more than the folders do. They come back
  when the reading stops, and a button in the title bar keeps them on show
  meanwhile. The conversation's own list of messages needs 760px of pane and
  is left out below that.
- **Unread is a still dot.** A small iris dot in the gutter before the avatar
  and the heavier name. The oval that pulsed behind the avatar is gone: a
  mark that moves in the corner of the eye asks to be dealt with.
- **Move to is one searchable list** (`features/mail/MoveToPicker.tsx`, Ctrl
  Shift M): a folder on the server, or a client or project to file the
  conversations under. Filing under a record is the link that already existed
  (`mail.threads.linkClient`, `linkProject`), so an agent could do it before
  and nothing new is exposed.

Nothing here is a new capability. Selection is view state, and every action
the bar or a key starts is a service call that already had its tool.

**Not built then:** dragging a rubber band over empty space to select, and
dropping a document or a conversation on a client or project. Both came in
1.4.7, decision 90.

**What would reverse this:** the owner finding the double click to open a
client slower than it is worth, for which a setting ("Open with one click")
on the hook's `onShow` is the answer, not a second selection model.

## 90. A rectangle selects, and the rail takes a drop

Three gaps were left by decision 89, and 1.4.7 closes them the way a file
manager does.

- **Dragging over empty space draws a rectangle** (`lib/band-select.ts`). A
  press on the part of a list that holds no row and a drag of more than 4px
  draws it, and every row it touches is selected while the button is down.
  Ctrl or Shift adds to what was held; without them it starts afresh. The
  list scrolls when the pointer rests at its edge, and the rectangle keeps
  hold of where it began while it does. It works in every list that uses
  `useListSelection` and in the Documents tabs and Files. The rectangle is
  made by the code, not a component, because it belongs to no list.
- **Juno's own unsent messages select like conversations.** Drafts and
  Outbox rows are in the same selection as the conversations beside them: a
  click shows one, a double click or Enter opens it in the editor, and the
  keys, Shift and Ctrl work across both. With both kinds selected the bar
  offers Delete only, since nothing else applies to both. Deleting unsent
  messages still asks, because they cannot be brought back.
- **The rail takes a drop** (`app/Sidebar.tsx`, `app/DropFlyout.tsx`, frame
  "14 Mail / Dragging onto a client"). While a conversation or a document is
  dragged, Clients and Projects in the rail are outlined. Resting on one
  opens a list of clients or projects beside the rail, the ones touched last
  first, and letting go on a row files the conversation under it or moves the
  document there. The screen does not change. A list beside the rail was
  chosen over opening the Clients screen during the drag, because that would
  throw away the list the drag started from.

Nothing here is a new capability for an agent. Filing a conversation is
`mail.threads.linkClient` and `linkProject`, and moving documents is
`documents.move` and `documents.move_many`, which already had tools; the
window gains a channel for the second one so several move in one go.

**What would reverse this:** a drop that files in the wrong place more often
than Move to does, for which the answer is a confirmation in the toast with
Undo, not taking the drop away.

## 91. Notes become pages

The owner took Notes off the rail to make the app simpler. A page already does
everything a note did: it has a title, it is written in blocks (text, headings,
bullets, checklists, tables, pictures), it saves as it is typed, and it belongs
to a client, a project or nothing like any other document (decision 62). Two
places to write the same thing was the cost, and the second one had less in it.

- **Every note is written again as a page, once, on launch** (`services/notes-to-pages.ts`,
  called in `main.ts` after the migrations and the seed). Each live note becomes
  a page through `pages.create`, in one transaction, and the note is soft
  deleted. A note linked to a project lands on that project's Documents tab and
  brings the project's client along, as any document does (decision 48). A note
  linked to a client lands on that client's Documents tab. A note with neither
  lands in Files. A note whose client or project has since gone is kept in
  Files rather than dropped. A second launch finds no live note and changes
  nothing.
- **The words come across, and so do the dates.** The title, `created_at` and
  `updated_at` carry over. A checklist line becomes a to-do block, a heading, a
  bullet and a pipe table become theirs, bold, italic and a safe link keep
  their marks, and anything blocks cannot express (a numbered item, a quote, a
  line of code) stays a text block with its words. A title that is already
  taken in that place gets "(2)", as a document does, and a note with no title
  is called "Untitled note". Pinning is dropped: pages have no pin.
- **The `notes` table and its migration stay.** Rows are soft deleted, so the
  schema did not change and no migration was needed. Nothing reads the table
  but the conversion.
- **`notes.*` is gone from the agent surface.** An agent writes and reads what
  used to be a note with `pages.create`, `pages.get` and `pages.update`, and
  finds, copies, moves and deletes it with `documents.*`, which already had the
  rows and the confirmation rules. Recent no longer keeps a note, the palette
  has no Notes tab, and the Note right-click menu is the file menu of a page.
- **The rail is six places and Settings** (Overview, Calendar, Clients,
  Projects, Mail, Files). Files is Ctrl or Cmd 6 and the Agent 7. The tray and
  the global shortcut that made a note now make a page in Files, and the
  setting keeps its stored name so nothing has to be migrated.
- **A project opens on its Documents tab.** The tab that was called Notes held
  more than the notes (the project's own text, its details, links and
  commands), so it stays, called Overview, and the project's own text field is
  unchanged.

**What would reverse this:** owners who miss a place for something short and
loose, for which a page with no title opened from a keystroke is the answer
before a screen is.

## 92. Modes in the title bar, a status bar at the foot, and one click opens

The owner asked for Juno to feel like a calm desktop app: clear, simple views,
motion that is felt rather than watched, and every function kept. The design
was drawn first, on the Figma page "Redesign 2026-12", and approved before it
was built. It replaces the rail of decisions 61, 81 and 82 and amends the last
two points of decision 91.

- **Five modes, at the top left of the title bar** (`app/ModeSwitcher.tsx`):
  Mail, Calendar, Clients, Projects and Files. At rest only the mode on show
  is drawn, as a white pill, with the next one peeking behind it under a fade.
  Under the pointer, on focus or while something is dragged, all five open
  over the bar and the pill slides to the one picked. Labels show from 1280px,
  icons alone below. Ctrl or Cmd 1 to 5 switch, the Agent is 6, and Juno opens
  in the mode used last, Mail the first time.
- **Overview is removed, and so is the rail.** What it counted is in the
  status bar and behind the bell, Recent is under search (Ctrl or Cmd E), and
  `briefing.overview` stays for an agent, which still finds the counts useful.
  Reminders are reached from the bell and from Calendar.
- **The title bar's right side** is search (Ctrl or Cmd K), the reminders
  bell, New for the mode as the one accent button, and a record's "...". On a
  client or a project New gives way, because the record's own actions are in
  its header. In Mail, New asks: a plain message or a styled mail.
- **A 30px status bar along the foot** (`app/StatusBar.tsx`) says what Juno is
  doing: Settings and each mail account's sync at the left, the running timer,
  the agent and a waiting update at the right. Each item opens its panel
  upward. Below 1280px the details go (a failure still says so), and below
  760px only dots, glyphs and counts stay.
  Amended on 2026-12-04: six accounts each saying "synced just now" crowded
  the bar and said nothing Mail does not already say. Mail is one item,
  Online or Offline, and the accounts are in its panel. A failure still shows
  in the bar.
- **Lists carry their own bar.** A segmented filter at the left (statuses for
  Clients and Projects, All, Unread and Flagged for Mail), a search that
  unfolds from its icon (Ctrl or Cmd F) and the funnel for the rest. The title
  bar no longer holds a list's search.
- **Mail keeps a sidebar of its own,** on the page colour beside the sheet: a
  group for all accounts, then one per account with its sync state. Below
  1280px it folds behind a button in the title bar, and below 900px the list
  takes the width and a conversation opens over it.
- **A record has a flat header** with its own actions and pill tabs. A client
  opens on Activity, with its details and contacts in a column beside every
  tab from 1280px and as a Details tab below. A project's tabs are Activity,
  Documents, Mail, Time and Calendar; its details, links, commands and its
  own text are on Activity above the timeline.
- **One click opens.** A plain click on a client or a project opens it; Ctrl,
  Cmd and Shift still only select, and Enter still opens. A file's single
  click is still its preview.
- **Motion has three springs** (quick 250ms, smooth 400ms, bouncy 450ms), and
  what arrives leaves in 60% of its time. Changing mode crossfades in 150ms,
  opening a record pushes it 24px in from the right, and under reduced motion
  every movement becomes a 120ms fade.
- **Icons are a softer outline,** 1.25px at 16 to 18px and 1.5px at 24px.
- **Settings stays a modal window** (decision 26), opened from the status bar.

Nothing here adds or removes a capability for an agent. Every service, IPC
channel and tool is unchanged.

**What would reverse this:** the modes being missed under the pointer often
enough that a person reaches for the keys to find them, for which the answer
is the labels shown at every width before a rail comes back.

## 93. Rails answer a swipe, Mail answers the fingers, and file icons are Juno's own

Amends decisions 30, 80 and 92. The owner works on a touchpad and wanted the
interface to answer it the way a phone does, and found three things in the
way: a folder was named on a page of its own, the file icons were another
project's and looked it, and the button for Mail's folders was only there in
a narrow window.

- **A rail steps on a swipe and takes a dragged pill.** The modes, a
  segmented control and a row of tabs share one hook (`lib/use-rail.ts`) over
  arithmetic that is tested (`lib/rail.ts`). Two fingers moved sideways step
  once per swipe, in the direction the fingers went, however long the
  touchpad glides; a second swipe begun before the first has died out counts
  as a second. Over the modes a plain wheel steps too. A press that is
  dragged carries the pill, and the option under the pointer is picked when
  it is let go. Tabs gained the sliding pill the other two had.
- **Mail's folders have a button before the modes, at every width,** and a
  swipe to the left over them closes them. They still show from 1280px and
  fold below it until asked, and the choice is kept for the window.
- **A conversation is swiped open, as a phone's mail is.** Fingers moving
  left push the row left and uncover Archive, Flag and Trash at its right,
  as pills with their names under them. Let go and it rests open on the
  three; pushed well past them, or flicked far enough to glide there, the
  trash stretches over the others and the conversation is moved to the
  trash, which the list undoes as it does any other (decision 89). In Trash
  the same swipe asks before it deletes for good. The first version pushed
  the row right onto a trash at its left edge, and the owner asked for the
  phone's shape instead. A touchpad gives no sign of the fingers lifting, so
  the swipe ends when its events stop.
- **A folder is named where it is.** New folder, New folder in and Rename
  turn the row into a field: Enter keeps it, Escape or leaving the field
  gives it up, and a refusal from the server leaves it open with what was
  typed. Decision 30 says anything with fields is a page; one name typed over
  the thing it names is not a form, and the page it had was one field in an
  empty window.
- **A double click on an account's heading syncs it,** on All accounts every
  account, and in the status bar's list of accounts too. The heading's own
  click waits a fifth of a second for the second one, so a double click does
  not close the list on the way.
- **The file icons are drawn for Juno** (`scripts/make-file-icons.mjs`). One
  page in the interface's outline on a soft tint of its own colour, with one
  mark for its family. Decision 80 chose a third-party set to avoid drawing
  our own and named this as what would reverse it. The colours people know a
  type by are kept, the labels in type are gone, since they could not be read
  at 18px, and the licence notice went with the files.

Nothing here adds or removes a capability for an agent. Every service, IPC
channel and tool is unchanged.

**Amended the same day, on the owner's word.** The icons that floated over a
conversation under the pointer (decision 89) are gone from Mail: with the
swipe they said the same thing twice and covered the date. A double click on
a conversation opens it onto Archive, Flag and Trash as a short swipe does,
which is the way in for a mouse with no sideways wheel, and a second double
click closes it. Mark read and Mark unread stay on the U key, the right-click
menu and the bar for a selection. The other lists keep their floating
actions.

**What would reverse this:** a swipe that fires when it was a scroll that was
meant, often enough to be noticed, for which the answer is a longer travel
before a step and not a setting; or a row swiped to the trash by accident,
for which the answer is resting open only.

## 94. A mode is kept as it was left, and what moves is a spring

Amends decision 92. The owner found changing mode slow: every change built
the screen again from nothing, and the screen then waited on the main process
for rows it had shown a moment before. Measured on a seeded business (500
clients, 150 projects, 400 conversations), a change of mode took 50 to 265ms
to show anything, with one stretch of up to 290ms in which the window
answered nothing.

- **A mode that has been opened stays built.** The shell holds one sheet per
  mode (`app/ScreenSheet.tsx`) and hides the ones not on show, with React's
  `Activity`. Going back to a mode finds it as it was left: the record that
  was open, the scroll, the search, the tab, the selection. Decision 92
  brought a mode up fresh on every visit, and that is what this takes back.
- **A kept sheet stays laid out.** React hides what is in a hidden `Activity`
  with `display: none`, and the browser forgets the layout of what is not
  displayed: showing Clients again cost 300ms of laying out rows that had not
  changed, which was the whole of the wait once nothing was rebuilt. The
  sheets carry a mark that makes that one write a no-op
  (`app/kept-sheet.ts`) and hide themselves with `content-visibility: hidden`
  instead, which is as far out of sight and reach and keeps the layout. All
  the sheets fill the same box, one over the other. The sheet's own element
  is outside the `Activity`, because what is inside a hidden one is drawn
  late, and a sheet that hid itself from in there stayed over its successor
  for a tenth of a second.
- **Choosing the mode already on show goes back to its overview.** That is
  the way out of a record without the back button, and it is what a link, a
  shortcut for New and a command from the palette do too: they bring their
  screen up fresh, as before.
- **A screen reads again each time it is shown, behind what it is showing.**
  Hiding a sheet stops its effects and showing it runs them again, so every
  read a screen makes on mounting it makes on being shown. What comes back
  goes through `keepSame` (`lib/keep-same.ts`), which hands back the rows that
  did not change, so a read that found nothing new draws nothing.
- **A first visit starts from what was read last.** `lib/warm.ts` keeps the
  last answer to each screen's first read, and a screen that mounts starts
  with it and reads again. It is never the truth, it holds 48 values at most,
  and **locking empties it** and keeps it shut until Juno is unlocked,
  because a locked window holds no record (decision 15).
- **The other modes are built while nothing is happening.** Once the window
  is idle the shell reads each mode's first page (`app/warm-up.ts`) and then
  builds the modes one per idle moment, hidden, and lets the browser lay each
  one out once before it is skipped, so the first visit to each is a visit
  to something that is there. Nothing is read that the mode would not read
  on being opened, through the same bridge.
- **Mail reads its accounts side by side.** Folders, draft counts and unsent
  counts were asked for one account after another.
- **What a hidden sheet holds is not on the page as far as a guard can
  tell.** A check that looks for an open dialog or a full preview goes
  through `findShown` (`lib/shown.ts`), which passes over anything not drawn.
  `document.querySelector` would find the one in a mode that is kept.
- **Motion is three springs, drawn as springs.** `--ease-smooth`,
  `--ease-snappy` and `--ease-spring` are the step response of a damped
  spring, written as `linear()` stops by `scripts/make-springs.mjs`: bounce
  0, 0.15 and 0.3, the three presets Apple's interface uses. Smooth does not
  pass its target and is for clips, collapses and the calendar's pages.
  Snappy is a record and a side panel arriving. Bouncy is the pill of a rail,
  a menu or a dialog landing, and a toast. Decision 92 named three springs
  and drew them as beziers, which cannot pass a target and come back. The
  brand notes said no bounce and no spring; the owner asked for both.

Nothing here adds or removes a capability for an agent. Every service, IPC
channel and tool is unchanged, and nothing new is kept on disk.

On the same seeded business a mode now comes back in 23 to 31ms and is first
visited in 17 to 50ms, with no stretch over 50ms in which the window answers
nothing. The timing run prints it (`return.clients`, and the `screen.again`
lines) and fails when a mode comes back without its scroll or its open
record.

**What would reverse this:** five built screens holding more memory than the
machine it runs on can spare, for which the answer is to keep fewer (the
modes used last) and not to go back to building on every visit; or a kept
screen showing something stale for long enough to be acted on, for which the
answer is to find the read it is missing on being shown. A version of React
that hides its children some other way does not reverse it: the sheets are
then hidden twice and slow to come back, which `screen.again` shows, and the
mark in `kept-sheet.ts` is what to look at.

## 95. A preview for the files a small business meets most

Amends decision 76. A preview knew PDF, Word, PowerPoint, Excel and CSV,
iWork, pictures and text, and showed everything else by the picture Windows
draws of it or by nothing. The owner asked for the hundred most used kinds.
They are listed, each with what Juno does with it, in `docs/file-types.md`.

- **What can be drawn in a shape Juno already has is drawn in it.** A TSV
  and an OpenDocument spreadsheet are their cells, as a CSV is. A ZIP is a
  table of what it holds, read from the directory at its end, so nothing in
  it is inflated, written out or opened. A saved message (`.eml`), a
  calendar file and a file of contact cards are pages made in the main
  process, served from `app://preview/` with the same policy as a Word
  file's: an opaque origin that runs nothing and loads nothing from outside.
  A font is such a page too, a specimen, with one addition to its policy:
  `font-src data:`, for the font the page carries in itself.
- **A message is drawn with the mail rules** (security.md section 4). It is
  parsed as a message that arrived is, and its HTML goes through the
  document sanitiser, which keeps no address a link points at and no picture
  but one inside the message: a picture named by `cid:` is put in its place,
  and one the message only points at is dropped.
- **Markdown is drawn by the window**, with no HTML written in it drawn, no
  link followed and no picture fetched, so it can be found in with Ctrl or
  Cmd F and zoomed as text is.
- **Audio and video play in the player Chromium has.** That needs one
  addition to the window's policy, `media-src` for the preview addresses and
  nothing else, and the addresses now answer a byte range, which is how the
  player skips ahead. Nothing plays until it is asked to. A format Chromium
  does not play (Matroska, AVI, WMV) says so and offers its own app.
- **A file that has no preview says what it is**: a 3D model, a CAD
  drawing, an archive Juno does not list, a program. Each sentence ends with
  what to do, except a program's, which is not something to open from a
  preview.
- **Every reader is bounded.** The parsing runs in the file worker, with its
  time limit; a calendar or a file of cards is not read past 8 MB, a font
  past 12 MB, and an OpenDocument spreadsheet's "repeated" rows and columns
  are counted, never written out, so a million blank rows cost nothing.
- **An agent gets the same words and cells**: a message's headers and text,
  a calendar's events, the cards, a ZIP's list and an ODS's cells, from
  `documents.preview`. A recording and a font have no words, and say which
  kind of preview they have.

- **A picture Chromium cannot draw is decoded in the file worker.** A TIFF
  and a Photoshop file's flattened picture become a PNG through a small
  writer of Juno's own; a camera raw file shows the largest JPEG it
  carries, as it is, never developed. Each is served as a picture is, and
  an agent's `documents.view` and Copy as picture get the same result. A
  picture past 100 megapixels or 400 MB once decoded is not decoded, and
  every decompressor stops at the size it was told to expect.
- **Older Excel, Outlook and EPUB are read in the file worker.** One reader
  of the compound file format serves `.xls` and `.msg`. A workbook is its
  cells, as an `.xlsx` is; a `.msg` is the same page as an `.eml`, with
  the same rules; an EPUB is its chapters in order as one sanitised page,
  keeping only the pictures inside the book, checked like any ZIP before
  anything is inflated.
- **7-Zip, RAR, TAR and GZip are listed as a ZIP is**, in the file worker,
  because a 7-Zip header may be compressed and a `.tar.gz` is a stream.
  Nothing is unpacked, written out or run; a `.tar.gz` is inflated only to
  read its headers, with a ceiling, and an archive with a locked header
  says so.
- **bzip2, xz and Kindle books are read by decoders of Juno's own**, in the
  file worker, with no new dependency. A `.tar.bz2` and a `.tar.xz` are
  decoded as a stream into the tar scanner and a plain `.xz` is sized from
  its index; each stops at a ceiling of 128 MB unpacked and a time limit, and
  says the list is partial. An `.xz` is read only when it holds LZMA2
  alone and its dictionary is at most 64 MB. A `.mobi` or `.azw` is one
  sanitised page like an EPUB, from PalmDOC records and the pictures inside
  the book; a locked book, the Huffman compression and the KF8 layout of an
  `.azw3` are named in a sentence and not read.
- **An agent can look at the pages too.** `documents.view` draws a saved
  message, a calendar file, a file of cards, Markdown and a font from the
  page its preview serves, in the hidden window that draws pictures
  (decision 87), with no script and no network, first screenful only.

HEIC, the 3D viewer, folded JSON and XML and the last icons were left for
later here, and are decision 101.

## 96. One yes may cover more than one request, for a while and no further

Amends decisions 44 and 57. Both said consent is per action: a person read
each message an agent asked to send and approved it, one at a time, and
`.claude/rules/mcp.md` said "No confirm once, apply to all. No remembered
consent." That is right for a signature and wrong for twenty mails the owner
has already read the first of. The owner asked for a yes that can cover a
batch or a stretch of work, and agreed the shape below.

- **A grant is offered on the request itself, beside Approve.** Three
  choices: this one only (what Approve did until now), this and the rest of
  the batch, anything like it in this conversation. A batch covers the same
  tool; a conversation covers any tool in the same permission row that may be
  granted. Both cover the requests already waiting, which run at once, and
  the ones that arrive until the grant ends. Anything outside it parks as it
  did.
- **A grant names four things, and the person sees all four.** The
  permission row (send); a ceiling on the count, 20 unless changed, with a
  hard maximum of 100, this request included; a time, 30 minutes unless
  changed, with a maximum of four hours; and what it is limited to, the
  narrowest thing the request carries. For a mail that is the clients its
  recipients belong to, and when any recipient belongs to no client the exact
  addresses. For a filing it is the mailbox. A request that carries nothing
  narrower than everything is approved one at a time. A grant is also tied to
  the one client (MCP connection) that made the request.
- **It ends in six ways:** the count is used, the time passes, Juno locks,
  Juno quits, the client that asked is taken out or the server stops, and the
  owner ends it from the Agent tab. It is in memory only, so a restart ends
  it, and it is never a setting. A place is taken before a call runs and is
  not given back, so a failing tool cannot stretch the ceiling.
- **It can never cover** a signature, anything deleted (permanent or not:
  every tool in the Delete row), a mailbox rule (`mail.rules.*`), a calendar
  subscription (`calendar.subscriptions.*`), or anything an automation runs.
  Sending and filing are what it is for. The service refuses to make a grant
  for these, and the check is made again when a call is matched, so a grant
  made for one tool cannot reach another that is on the list. A level of Off
  still refuses and a locked row still parks for anything the grant does not
  cover.
- **Where it is enforced.** In the services, so the window and an agent read
  the same grant: the store is `services/agent-grants.ts`, a call is matched
  in `services/agent-permissions.ts` after the gate parked it and its own
  `prepare` accepted it, and the choice is taken in `services/agent-actions.ts`.
  Making, listing and ending a grant are IPC only, like `agent.approve`. No
  tool makes, widens, renews, lists or ends one, and `host.test.ts` holds that.
- **What the owner still sees.** A request that is run under a grant is a row
  in `agent_actions` with the grant id, and so is its audit row, so the log
  says which yes covered what. The Agent tab lists live grants with what is
  left of each, what each did and a button to end it. A mail sent this way is
  in the queue and then in Sent like any other.
- **The request says what a yes covers before it is given**, in the words
  `describeGrantOptions` returns: "Approve sends this and up to 19 more to
  clients of Noir koffiebar for the next 30 minutes. Each one is in the log
  and in Sent." A kind that can never be granted offers only the first choice
  and the reason, for instance "A signature is always approved one at a
  time."

Two columns on `agent_actions` (`connection_id`, `grant_id`) and one on
`audit_events` (`grant_id`) carry this. The grant itself has no table.

**What would reverse this:** a grant being used for something the owner
would have refused had they seen it, which means the limit is too wide and
the answer is a narrower limit and not a longer list of choices; or owners
who never use it, which says the one-at-a-time rule was fine after all.
A client that could ask the app to make, widen or renew a grant would end
it at once, because the thing being gated would be what answers.

## 97. A double click opens a file in Juno, never in another app

Amends decisions 75 and 82. A click on a file in a Documents tab, in Files,
in a project's own files or on a mail attachment opened it in Juno's
preview after a short wait, and a double click opened it in the app the
system picked. The owner wants the second one gone: a double click is what a
person does without thinking, and it took them out of Juno into Word or a
picture viewer they did not ask for.

- **A click, a double click, Space and Enter all open the file in Juno,** in
  the full preview, at once. The click no longer waits to see whether a
  second one follows, so the preview starts a fifth of a second sooner.
- **Another app is a choice made on purpose:** Open in its app in the
  preview's header, and Open in the right-click menu. Nothing else opens one.
- A page still opens in Juno's editor, as it did.

**What would reverse this:** the owner finding they open nearly every file
in its own app and the preview is a step in the way, which would say the
header button is the wrong place rather than that the double click was right.

## 98. A message has one layout, a list has a marker, and a forward takes its files along

Amends decision 88, which left a forward with its attachments to an agent
alone. Four things about writing a mail were not what a person expects of a
mail client.

- **One layout, whoever wrote it.** A line is a `<div>`, an empty line is a
  `<div>` with a break, and nothing has a margin. The composer already wrote
  that; a body written for an agent was made of paragraphs with 12px under
  each, so it looked set by something else. `shared/mail-lines.ts` holds the
  two pieces, plain text and Markdown are built from them, and
  `mail-lines.test.ts` holds a typed, a plain and a Markdown body to the same
  markup. An older draft keeps the paragraphs it has.
- **A list is written with its own indent.** Every mail client gives a bare
  list a margin of its own, so a list leaves Juno with `LIST_STYLE`
  (`shared/mail-list-style.ts`) inline, and the composer, the reader and the
  sent mail agree.
- **The marker is a choice on the list.** While the caret is in a list, its
  button has a chevron with Dot, Dash, Check, Numbers and Letters. The choice
  is `list-style-type` on the list itself, because a message leaves the app
  and a stylesheet does not. Dot and Numbers write nothing: they are what a
  client draws anyway. Some clients draw a dash or a check as a dot, and the
  menu says so. Putting the character in the text instead would read right
  everywhere and stop being a list.
- **A forward takes the original's attachments along,** as every mail client
  does and as an agent's `mail.forward` did, every one but the pictures in
  the body. One box above the rows, "Include the attachments of the original
  message", leaves them all out and puts them back, and each row can still be
  taken off alone. They go on all or none: over 25 MB together the message
  opens without them and says why. The files live on a draft, so a forward
  makes one as it opens, and closing it unchanged takes that draft away.

A file on a forward is not offered to Documents when it is sent. It can be
kept from the message it came in, which is where it belongs.

**What would reverse this:** recipients who see a broken marker rather than a
dot, which would leave only the markers every client knows; or an owner who
clears the box on most forwards, which would make leaving the files out the
start.

## 99. Mail in settings is three pages, and Enter leaves a line

Amends decision 66 and the manage page it added in Mail. The Mail accounts
group in settings becomes Mail, with three pages in this order: Accounts,
which is everything the old page held, Writing, and Intros and outros.

- **Intros and outros are edited in settings.** They were edited on a page
  that took the mail screen, and the composer was closed and reopened around
  it. The right-click menu on the intro and outro buttons now opens settings
  on Intros and outros, on the block or the new one it named, and the message
  stays open behind the modal window. The composer reads the blocks again
  when the window closes. New intro or outro in Mail's New menu opens the
  same page. The list keeps its order rules: drag, or Alt with an arrow, and
  the higher one wins.
- **Enter follows a setting.** Writing holds Line spacing, Spaced or Close,
  Spaced by default. Spaced makes Enter start a paragraph with an empty line
  above it, made of the same two pieces as any line (decision 98), so it
  reads the same in every mail client. Close is a line at a time. Shift and
  Enter is always the next line, so either choice can still write the other.
  In a list, a quote, an intro or outro and on an empty line, Enter does what
  it did before. The value is in the settings file (`mailWriting`), and an
  agent reads it with `mail.writing.get` to space a draft the same way.

**What would reverse this:** an owner who edits a block while writing a mail
often enough that a modal window over the message is in the way, which would
bring back a page in Mail beside the composer; or recipients whose client
draws the empty line as a large gap, which would make the space a margin.

## 100. Spelling is checked in the composer, offline, in the language of the message

Chromium's own spell checker, with the two dictionaries Juno ships, Dutch and
American English. Electron downloads a dictionary from Google the first time a
language is used; Juno does not. The `.bdic` files from Electron's release are
in `build/dictionaries/` (sources and checksums in its `SOURCES.md`), copied
into the session's own folder at startup, and the download address points at
this machine, so a missing file fails here and never fetches
(`main/spelling.ts`).

- **Only while a message is written.** One session draws every field, so the
  checker is switched on while a composer is open and off when none is. A
  search box underlining client names would be noise.
- **The language of the message.** Hunspell does not detect a language: with
  both loaded it accepts a word either knows. The composer works it out from
  the owner's own words, leaving a quoted message out, once a few common words
  say which (`shared/spell-language.ts`), and checks it in that one. The
  right-click menu says which it is and switches it for that message.
- **Corrections from the right-click menu.** Chromium says which word was
  clicked, and how to correct it, only in `context-menu` on the main side and
  only for a click the page did not cancel. So a checked field lets the click
  through, asks the main process for the word, and then draws its own menu with
  up to five corrections, Add to dictionary, and the edit commands. A
  correction is typed over the word, so Ctrl and Z takes it back. The page's
  own word check (`webFrame.isWordMisspelled`) answers false on Windows, which
  is why it is not used.
- **Settings, Mail, Writing** holds Check spelling, the languages, at least one,
  and Detect the language of each message (`mailWriting` in the settings file),
  and lists the added words with a way to take one out. The added words are
  Chromium's own list, which is what checks them. An agent reads and changes the
  settings with `mail.writing.get` and `update`, and the words with
  `mail.writing.words`, `add_word` and `remove_word`, the last in the Delete
  row.

**What would reverse this:** an owner who writes in a third language often,
which adds a dictionary and a list of its common words; or Windows' own checker
becoming reachable from Electron with its suggestions, which would make the
shipped files unnecessary.

## 101. Phone photos, 3D models, CAD drawings and data have a preview

Finishes what decision 95 left. Each was drawn in the Figma file first
(frames N24 to N29).

- **HEIC and HEIF are decoded by libheif in the file worker**, with the same
  limits as a TIFF, and only the photo the file names as its own. It is
  WebAssembly, and it runs in a worker of the main process, so the window's
  content policy is unchanged and still refuses it. libheif is LGPL-3.0: it is
  packed as files of its own that can be replaced, with its licence texts in
  `build/third-party-licences/`.
- **A 3D model is read in the file worker and drawn by the window** with WebGL
  and shaders of Juno's own, no library. STL, OBJ, PLY, 3MF, glTF and GLB
  become the same flat triangles, moved between threads and not copied. A model
  past 2 million triangles is not read. The unit is said when the file states
  one, and "no unit in the file" when it does not, because an STL never does.
- **A compressed glTF is refused, with the reason.** Its decoders are
  WebAssembly in every form that is kept up, and a model that keeps its shape
  in separate files would need Juno to follow a path written in a file.
- **A DXF is its lines and words**, hairlines at every zoom. What is not drawn
  is counted and said under the drawing.
- **JSON and XML are lines that fold**, laid out again so a minified file
  reads, with every number and string kept as it is written. The window lays
  the text out: sending 100,000 lines between processes held Juno for longer
  than making them. A file that is not valid shows its source.
- **An agent gets the same.** `documents.preview` gives a model's measures and
  parts and a drawing's layers and words; `documents.view` gives a picture of
  either, drawn in the file worker.
- **A tile reads none of them.** A folder of models would be read whole for its
  tiles, so a tile shows what Windows draws, or the icon.

**What would reverse this:** a HEIC decoder in Chromium or Windows that can be
relied on, or a licence cost on HEVC, for the first; and a reader that opens
compressed glTF without WebAssembly for the third.

## 102. The conversation beside a mail runs newest first and is swiped in

Drawn in the Figma file first (frames N30, N31, N34 and N35).

- **The newest message is at the top**, and the line runs down to the first.
  The graph is still laid out oldest first, because an answer needs the message
  it answers, and only the drawing is turned over. A branch leaves the message
  it answers and runs up its own lane.
- **Its button has an icon of its own**, two messages on a line, which is what
  the column draws. The window with a column said sidebar.
- **It opens on its grid track**, as Mail's folders do, in `--duration-smooth`
  and leaves in 60% of that. It is mounted while it is closed and inert.
- **Two fingers moved left over the mail bring it in, and right push it out**,
  over the mail or over the column. Only a mail with nothing to scroll sideways
  answers. One that is wider than its pane keeps the swipe, also when it stands
  at its edge, because a scroll that turns into something else at the end is a
  surprise.
- **The message's frame reports the wheel.** The window hears nothing that
  happens over a frame, so Juno's own script in it posts a sideways wheel and
  the window reads it as untrusted numbers. The preview of a sent reply that
  has not synced back runs no script at all, so a swipe over its text does
  nothing; the space around it answers.
- **A message in the column takes no swipe**, by the owner's choice. A click
  opens it, and Archive, Flag and Trash stay in the toolbar over the message.

**What would reverse this:** long conversations being read from the first
message on more often than from the last, for the order.

## 103. A person keeps a mail as a document from its menu

Amends decision 88, which left keeping a mail to an agent. Drawn in the Figma
file first (frames N36 to N43).

- **"Keep as document" is in the reader's "..." and in a row's right-click
  menu**, after the client and the project, because it is about where a mail
  belongs. Front keeps Print in the message's own menu in the same way.
- **One message is kept, never the whole conversation.** In the reader it is the
  message in view, and on a row the one the row stands for, which is what Reply
  answers. A reply carries what it answers under it, so a file of the whole
  conversation says everything several times, which is what people complain
  about in HubSpot's logged mail. The other side is real too: people miss a
  whole-conversation export in Outlook. The last message kept holds the quotes.
- **The window names the message and the main process checks it.** The menu
  request carries a message id beside the conversation's, and the item is there
  only when that message is in that conversation. A reply still on its way to
  Sent has no item. Neither has a selection of several.
- **A filed conversation is not asked anything.** The mail goes to its project,
  or else its client. One filed under nothing is asked where, on the page that
  asks it of an attachment, and the label ends in three periods then. Choosing
  neither is an answer there and keeps it in Files, which an attachment's
  question does not allow. The conversation can be filed in the same step, and
  only once the page is printed, so a mail that cannot be printed changes
  nothing. An agent has the same as `link_conversation`.
- **The message afterwards says what is not in the PDF.** "Its attachment is not
  in the PDF" follows the name and the place. Outlook and Apple Mail leave
  attachments out of a PDF without a word, and people find out later. They are
  not kept along on their own: Save all is beside them and asks about a likely
  version, which a menu item cannot.
- **Keeping the same mail twice makes a second document**, with a number after
  its title, as decision 88 has it. Nothing records which message a document
  came from, and a column for that was not worth a migration.

Read before choosing, on 26 December 2026, as summaries in search results:
Outlook ([replies missing from a saved message](https://learn.microsoft.com/en-us/answers/questions/5821331/replies-missing-from-message-saved-to-file),
[printing a whole thread](https://techcommunity.microsoft.com/discussions/outlookgeneral/i-need-to-print-an-entire-email-thread-not-one-email-at-a-time-/4082770),
[saving as PDF](https://www.ablebits.com/office-addins-blog/save-outlook-email-pdf/)),
Apple Mail ([attachments missing from the PDF](https://discussions.apple.com/thread/250683051),
[a thread one by one](https://discussions.apple.com/thread/252728090)),
Gmail ([printing](https://support.google.com/mail/answer/8255)),
Front ([printing a message or a conversation](https://help.front.com/en/articles/2409)) and
HubSpot ([repeated bodies](https://community.hubspot.com/t/rampant-duplication-of-email-bodies-in-back-and-forth-emails/138961),
[repeated attachments](https://community.hubspot.com/t5/Outlook-Sales-Extension/Duplication-of-Attachments-Outlook-amp-Hubspot-Sales-Tracker/td-p/1232161)).

**What would reverse this:** the owner keeping every message of a conversation
one after another, which is the sign that a whole conversation should be one
file, or the same mail being kept twice by mistake, which is the sign that a
document should remember its message.

## 104. A page is copied whole, or not at all

Fills in decision 82, which gave a page Duplicate and Copy to. What a copy is
was not written down, and two things about it were wrong: a copy that failed
halfway left a page with one empty line and some of the pictures, and a picture
whose file had gone dropped out of the copy without a word.

- **The pictures are copied first and the row is written once, last**
  (`copyPage` in `services/pages.ts`, `copyInto` in `services/page-images.ts`).
  The new page's id is made before anything else, because its folder is named
  after it (decision 68). When a file cannot be copied or the row cannot be
  written, the new folder is removed and the reason is thrown. If the machine
  stops in between, what is left is a folder no page names, never a page that
  is missing half of itself.
- **The two share no file.** Each picture is a file of its own under a fresh
  name, so editing or deleting either page, its folder included, does nothing
  to the other. Sharing one file would save a little room and need a count of
  who still uses it, and the day that count is wrong a page loses its picture.
- **A picture whose file has gone keeps its place and its caption.** The copy
  shows the same line the original does. Refusing, as a document whose only
  file is gone does, would keep the owner from the words, which are all there.
- **The status and the date come along**, as they do with a copied file. A page
  with a title near the 300 characters it may have is shortened to leave room
  for "(copy)".
- **Names and places stay as decision 82 has them.** Duplicate stays beside the
  original as "(copy)", so the two sort together, where "Copy of" in front of
  the name would sort them apart. Copy to asks where, and keeps the title when
  it is free there. Google Docs used to put every copy in My Drive, whatever
  folder the original was in, and later added the choice.

Read before choosing, on 27 December 2026:
OneNote ([embedded files that do not come along, with only a name left](https://learn.microsoft.com/en-us/answers/questions/5283198/onenote-doesnt-copy-embeded-files)),
Joplin ([a pasted picture that broke once the note it came from was deleted](https://discourse.joplinapp.org/t/fragility-of-attachments-and-attachment-editing/18871)),
Google Docs ([choosing where a copy goes](https://workspaceupdates.googleblog.com/2016/07/choose-files-folder-location-when-you.html)) and
Notion ([what may break in a duplicate, and keeping the original until it is checked](https://www.notion.com/help/transfer-content-to-another-account)).
Nothing usable was found on how Craft copies a document.

**What would reverse this:** pages with so many large pictures that copying them
holds up the window, which is the sign the files should be copied off the main
process, or shared after all.

## 105. Juno ends the Word it started, and only when it can prove it is its own

Amends decisions 77 and 83. A conversion asks for Word through COM, so Word is
not a child of the script. Stopping the script leaves Word running, hidden, in
front of a question nobody sees. Microsoft says as much of Office driven by a
program: it asks in a dialog and waits for as long as it takes. Quitting Juno
did the same, because Windows ends the script with Juno and not the Word.

What was there ended any Word started for a program since the run began, only
after the time limit. That could be another program's Word.

- **The program says which process it is, before it opens a file.** Word has no
  property for it, so it is given a caption nobody else has, the frame with that
  title is found, and the caption is put back. PowerPoint gives its window's
  handle. The script writes the id, the start time and the title of an empty
  frame to its output. One that was running before the script asked is never
  reported, never quit and never ended.
- **It is ended after the time limit, after a failure it did not clean up, and
  when Juno quits.** A quit waits for it, two to six seconds when tried here, and
  up to eight more for a Word that is still starting and has no id yet.
- **Two proofs, and a no to either leaves it alone** (`mayEnd` in
  `services/office-process.ts`). It is the process Juno started: the id, the
  image, the start time and `/Automation` on its command line. And nothing in it
  is somebody else's: every frame is empty or shows the copy Juno made, and
  every other window on screen is a dialog. A window it does not know, a part it
  cannot read or an id that was never reported is a no. The look holds the
  process open until the answer, so Windows cannot give the id away in between.
- **The second proof is the one that matters.** Tried here with Word 16 and
  PowerPoint 16: a document double clicked while the hidden program runs opens
  inside it. The script used to quit that program at the end with its questions
  off, which could have thrown those changes away. It now quits only one that is
  still hidden and empty, and otherwise turns the questions back on.
- **The program reads a copy with a random name**, for Convert to PDF as for a
  preview, so a window named after it is known to be Juno's.
- **PowerPoint had the same fault and has the same rule.** It is one process per
  session, but a deck a person opens always has a frame or a slide show, and
  both are looked for. What cannot be seen is a deck another program opened
  without a window in the PowerPoint Juno started. Ending it would cost that
  program its conversion and nobody their typing, so it was accepted.

What stays: a Word that hangs before it can say which process it is, and one
that is stuck with a person's document in it. The second keeps its questions and
macros off until it is closed, and the copy it was reading stays in the
temporary folder. When Juno itself is ended from Task Manager nothing is
cleaned up.

Read before choosing, on 27 December 2026, as summaries in search results:
Microsoft on [driving Office unattended](https://support.microsoft.com/help/257757)
and [the same for Microsoft 365](https://learn.microsoft.com/en-us/office/client-developer/integration/considerations-unattended-automation-office-microsoft-365-for-unattended-rpa),
[PowerPoint's Quit](https://learn.microsoft.com/en-us/previous-versions/office/developer/office-2003/aa212311(v=office.11)),
people who [end one Word by its window](https://tek-tips.com/threads/terminating-a-word-process-from-excel-vba.1539001),
[when a process id is reused](https://devblogs.microsoft.com/oldnewthing/20110107-00/?p=11803), and
[how a child process ends with its parent](https://docs.libuv.org/en/latest/process.html).

**What would reverse this:** a converter that ships inside the app, as for
decision 77, or a report of a Word that was ended with somebody's work in it,
after which Juno would end nothing and say which process to close instead.

## 106. A variable on the canvas is a chip over its token

Amends decision 85, which left variables on the canvas as braces, and carries
decision 66 there. Drawn in the Figma file first, beside the frame of the
styled mail editor.

- **The chip is on screen only.** The layout keeps `{{first_name}}`, as every
  draft and saved design already did, so nothing is converted and the send does
  what it did. A token becomes a chip when a text is drawn or opened, and every
  chip becomes its token when the text is written back. The plain composer
  stores the chip itself; a canvas also has a code view and is read back from
  HTML, where a token is the form that survives.
- **It is set in the type of its text.** Family, size, weight and line are the
  words' own and it wraps as they do, so a line is as high as in the mail. The
  width is the label's, not the value's: the value depends on who it goes to.
  Its ground is opaque with an edge, so it reads on any fill, and its colours
  are the same in both themes because the sheet is.
- **A chip with no value for this message is amber with a dashed edge.** The
  send refuses such a message, and the canvas says so before that. In HubSpot a
  token without a default comes out blank instead.
- **One character to the keyboard.** An arrow steps over it, Backspace or Delete
  takes it whole, a click selects it. Bold, a link and a copy take it along. A
  copy holds the chip as markup and the token as words.
- **The Variable button is over the canvas, not on the format bar.** That bar
  scales with the zoom and a heading has none. Its menu lists each variable
  with what it comes to for this message, hangs clear of the text, and never
  takes the focus. With a text only selected, it goes at its end.
- **Typing the token by hand still works** and becomes the chip on the last
  brace. Undo gives the braces back. Braces that name nothing stay words, and
  stop the send as before.
- **A variable in a heading can be sent.** The plain text beside a message has
  its headings in capitals, tokens included, so `{{FIRST_NAME}}` stopped the
  send as an unknown name. A known token goes through that conversion as it is.

Read before choosing, in December 2026, as summaries in search
results: TinyMCE ([merge tags](https://www.tiny.cloud/docs/tinymce/latest/mergetags/)),
Knak ([pills instead of code](https://help.knak.io/en/articles/6545418-no-code-and-multi-map-merge-tags)),
Hightouch ([an Insert variable control](https://hightouch.com/docs/native-delivery/personalization)),
Axios HQ ([a click selects the pill](https://help.axioshq.com/hc/en-us/articles/52613732714899-Personalizing-your-editions-with-Mail-Merge)),
Litmus ([the icon beside a field](https://help.litmus.com/article/464-use-esp-merge-tags-in-builder)),
Mailchimp ([formatting inside a tag breaks it](https://quickbooks.intuit.com/learn-support/en-us/help-article/audience-management/troubleshooting-merge-tags/L0hq28rbB_US_en_US)),
HubSpot ([tokens without a default](https://knowledge.hubspot.com/website-pages/personalize-your-content)) and
Customer.io ([a panel instead of syntax](https://docs.customer.io/journeys/liquid-visual-editor)).

**What would reverse this:** lines breaking so differently in the mail that the
canvas misleads, which would ask for the value to be drawn instead of the
label.

## 107. The modes stay open, a file is selected before it is opened, and a popup holds its ground

Amends decisions 30, 92 and 97, on the owner's word after using 1.5.2 daily.

- **All five modes are always on show.** Decision 92 folded the row to the
  mode on show and unrolled it under the pointer. In use the unrolled row lay
  over the screen's own controls beside it (Month, Week and Agenda in
  Calendar), and whether a press reached a mode depended on where the pointer
  had been a moment before. The row no longer folds: nothing lies over
  anything and the first press is always taken. The pill, the rail, the names
  from 1280px and the drop on Clients and Projects are as they were.
- **A click selects a file, a double click opens it.** Decision 97 opened the
  preview on one click, so choosing a file to move, copy or delete it meant
  opening it first. A click now selects, Ctrl and Shift select more, and a
  double click, Space or Enter open the preview in Juno. Never in another
  app: that part of decision 97 stands.
- **The document list has no card around it.** The column headers and the one
  line under them are all the framing it has. The Versions column is gone; a
  document with more than one version says so beside its name.
- **Editing a reminder is a popup** (`features/reminders/ReminderForm.tsx`,
  opened with `editReminder` from `reminder-editor.ts` and drawn once by the
  shell). A reminder is a handful of fields about the screen behind it, and a
  page took that screen away. Decision 30 stands for everything larger.
- **A popup does not close on a press outside it.** It blinks (`nudge` in
  `lib/motion.ts`) and keeps what was typed. Escape and its own buttons close
  it.
- **A day in the month takes a double click and a right click anywhere on
  it.** Only its padding answered before, so a day with something in it
  could not be added to from its middle.

**What would reverse this:** a title bar too narrow for five modes and a
screen's own controls at the smallest window Juno supports.

## 108. A Word file shows what Juno can read at once, and its pages when they are made

Amends decision 83, on the owner's word that a Word file took too long to show.

Measured on a 400 paragraph file: Word took about 4.6 seconds to write the
PDF and the script another 2.7 to close the file, quit Word and end, and the
preview waited for all 7.3 with nothing but the shape of a page.

- **The window asks twice.** First without starting the program
  (`quick: true`). A kept PDF comes back at once, as before. Otherwise a
  Word file comes back as the HTML Juno makes of it, marked `later` when Word
  can still make its pages, and the window shows that with one line saying the
  pages are coming, then asks again and puts the PDF in its place. A deck has
  nothing to show meanwhile and keeps the shape of a page. If the second
  answer fails, what is showing stays.
- **Whoever asked for the PDF is answered when it is written**, not when the
  program has quit. The script says so on its output (`JUNO-SAVED`). The run
  itself still ends as decision 105 says, and the next conversion, `busy` and
  a quitting Juno wait for that end, so there is still one Office at a time.
- **Not done: keeping Word running between files.** It would save the three
  seconds Word takes to start, and it would leave a hidden Word behind, which
  decision 105 exists to prevent.

**What would reverse this:** the HTML differing from the pages so much that
showing it first misleads, which would ask for the shape of a page again.

## 109. Editing an event, client or project happens in the window that makes it

Amends decision 60, which said that editing one that exists is still a page. The
owner asked for editing an event to be a window of its own, as making one is.

- **The same window with other words.** Edit event, Edit client and Edit
  project are the new-record windows, 720 by 640, filled with the record, with
  Save in the footer. The pages they replace are gone.
- **The address carries the id and nothing the record says.** `editId`, and for
  a repeating event the chosen scope and the occurrence, pass the same checked
  prefill on both sides. The window reads the record through the bridge, so it
  always starts from what is stored.
- **The repeating question comes first.** Calendar asks which occurrences
  before the window opens, because that is a question with two or three answers
  (decision 30). A date opened from a client or a project edits the whole
  series, as it did.
- **Nothing the pages could do is lost.** The event window shows the whole
  repeat rule under its select when editing, and both event windows suggest
  places under the location field. A client's window adds the status and the
  website; a project's adds the status, start date, agreed value and estimate.
  A record's email addresses, phones, files and notes are still changed on the
  record.
- **What closes the window says what it did.** `window.childClosed` carries
  `{ created, changed }`, and either makes the screens behind it read again.
- **A reminder stays a popup** (decision 107), and a contact and a time entry
  stay pages.

**What would reverse this:** one of the three gaining steps or a table, which
takes its edit back to a page.

## 110. An agent fills in a document and suggests a signature, and only the owner signs

On the owner's word: an agent should be able to do what the window can with a
document, and signing stays the owner's alone.

- **`documents.fill`** puts values in the `{{name}}` places of a Word file and
  keeps the result as the next version. The file before it is never changed.
  `documents.list_placeholders` says which places a file has. This is not the
  template engine decision 82 removed: Juno ships no templates and renders
  nothing, it fills a file the owner supplied.
- **`documents.add_version_from_content`** adds a version from text or bytes an
  agent holds, with the limits `documents.create_file` has. No tool returns a
  file's bytes, as before.
- **`pages.replace_text`** changes words in a page without sending the whole
  page back.
- **`documents.suggest_signature`** asks the owner to sign. It parks in the
  Send row, which can never be Allow, and no grant covers it. Its card reads
  "Open to sign": pressing it opens the document's signing page and signs
  nothing. There is still no tool that signs.
- **Not an invoice.** Filling in a file is not issuing or numbering one, and
  decision 9 stands.

**What would reverse this:** owners treating a suggestion as a signature
already given, which would ask for the card to say more plainly that nothing
is signed yet.

## 111. A file goes to the accountant as a mail, and Juno keeps count of what went

Most accounting tools in Belgium and the Netherlands take documents at an
inbox address of their own. That is a link, not an integration, and it is
enough.

- **The address is a setting** (Settings, Your business, Accounting): the inbox
  address, what it is called, and the mail account to send from.
- **Send to accountant** is on a file's and a mail attachment's right-click
  menu. It asks first and names the address every time, then queues one mail
  per file through the outbox, because the tools read one document a mail.
- **Juno remembers what went** (`accountant_handoffs`): a file's details say
  when it was sent and to whom, and a list can be asked for what was not.
- **An agent's send waits for a person**, like any send: `accountant.send` and
  `accountant.set_settings` are both in the Send row, which can never be
  Allow, and no grant covers them. The address is in that row because a
  changed address would take the owner's next press with it.
- **A period goes out as a ZIP** with an `index.csv`, from Files, by quarter
  or year. **Hours go out as CSV** from a project's Time tab. Neither has a
  tool that takes a path; `time.export_csv` returns the text.
- **Not invoicing.** Juno sends a file somebody else made into a tool that
  does the bookkeeping. Decision 9 stands, and nothing here says a mailed PDF
  is a valid e-invoice.

**What would reverse this:** accounting tools closing their inbox addresses in
favour of Peppol only, which would make the send a dead end.

## 112. A meeting is a link, and an invitation is a mail

A meeting in Teams, Meet or Zoom is made in that product. Juno keeps the link
and gets it to the people who have to join. That is not an integration, and it
needs none.

- **An event has a meeting link**, https only. It is written to an `.ics` as
  `URL` and read from `URL`, from what Outlook and Google write instead, and
  failing those from a Teams, Meet or Zoom link in the place or description.
- **Invitations go out as ordinary mail with a calendar part** (iMIP, RFC
  6047), through the outbox and from the owner's own address, so there is no
  Microsoft or Google registration and no second sender.
- **Answers are read from the mailbox.** A reply that arrives in a sync sets
  the guest's answer. It is parsed, never evaluated, only the guest's own
  address can answer, and it sends and files nothing.
- **Nothing is mailed by itself.** A change raises the event's sequence, and
  the next invite goes to the guests who are behind. Deleting an event asks
  whether to tell them.
- **Guests belong to the whole series.** One changed occurrence has no list of
  its own.
- **An agent's invitation waits for a person**: `calendar.invite` and
  `calendar.cancel_invitation` are in the Send row, which can never be Allow.

**What would reverse this:** calendar programs no longer taking invitations by
mail, or owners needing to see a guest's free time, which only an account with
the provider can give.

## 113. Juno opens ready to use, and there is no setup

A first run opens the main window and asks nothing. The setup window of
decision 34, sized in 69, is gone with its route, its channels and the state it
wrote. Someone who just installed Juno wants to use it, and everything setup
asked can be answered later, or never.

- **Everything it asked is in Settings.** Name, business and address under Your
  business, the email address and phone number under Emails and phones, the
  theme under Appearance, the lock under Security and a mail account under Mail
  accounts.
- **Nothing is required any more.** Setup insisted on a name and a business
  name. A document or a mail that wants one and has none shows it missing where
  it is used.
- **The lock is off until one is set.** This amends decision 15, which called
  it on by default. It was never on by itself: without a passphrase or a PIN
  there is nothing to unlock with, and Juno does not claim a protection it does
  not have. An install that has one keeps it.
- **An empty screen says what to do** and has one button that does it. Mail's
  opens Settings on the account form.
- **The walkthrough no longer starts by itself.** It is asked for from
  Settings, Help and about, which closes that window and starts it.
- **A first launch runs in the background** like every later one, where the
  settings say so. It waited for setup to finish before.
- **An old settings file is still read.** Its onboarding state is ignored.

**What would reverse this:** an answer Juno cannot work without. It would be
asked for where it is first needed, and only if that fails as a window at the
start.

## 114. A mail account has a signature and a picture, and passwords change at the provider

Per account, beside the sender name it already had.

- **A signature is plain text**, at most 2,000 characters, with line breaks and
  no markup. It goes under a new message, a reply and a forward, after an empty
  line and above a quoted original. A saved draft is never touched, and a
  styled mail is left as it is laid out.
- **The composer puts it in and follows From** for as long as nobody has edited
  or deleted it. An outro (decision 66) sits above it. An outro that already
  ends with the same lines counts as the signature, so it is not added twice.
- **An agent's drafts, replies and forwards are signed by the service**, unless
  the call says `signature: false`. One builder, `shared/signature.ts`, lays it
  out for both.
- **The picture is local to Juno.** It is chosen in a dialog in the main
  process, kept under the user data root, checked by its first bytes and shown
  through `app://`. It is not sent with mail or uploaded, no tool reaches it,
  and Juno looks nobody's picture up.
- **A password is changed at the provider.** Juno replaces its stored copy,
  only after both servers accept it, and opens the provider's own page where
  one has a stable https address.

**What would reverse this:** signatures that need formatting or a logo, which
would be a small canvas of their own and not text in a field.

## 115. VAT return reminders, the unsent list and a link to WhatsApp

Three things a small business forgets or does by hand.

- **A VAT reminder is off until a scheme is chosen**, under Settings, Your
  business, Accounting: Belgium quarterly (the 25th after the quarter), Belgium
  monthly (the 20th of the next month) or the Netherlands quarterly (the last
  day of the month after the quarter). These are the general rules. Weekends,
  holidays and extensions are not applied, and the page says to check the tax
  office's calendar.
- **There is one upcoming reminder.** The next is made when it is ticked off or
  its date passes, one still owed is kept, and switching the setting off takes
  back the open ones Juno made. It is recognised by its seed key (`vat:` and the
  period), never by its title.
- **Files has a list of what never went to the accountant**, for last quarter
  and this one, from every client and project. A page and a document with no
  file are not on it, because neither can be sent.
- **A mobile number has a WhatsApp button**, which opens `wa.me` in the browser.
  Juno reads nothing from it and sends nothing itself, so there is no tool. A
  national number is read by the client's country and as Belgian when there is
  none.

**What would reverse this:** a tax office calendar Juno could read, which would
replace the general rules.

## 116. Juno remembers what a client owes and drafts the reminder

Late payment is the money pain a small business feels most. The invoice is made
in another tool, and Juno is where the client is. So a project can hold amounts
due: what it is for, in the owner's words, an amount in cents with its currency,
a due day, the day it was paid, and a payment link. An amount is overdue from
the day after it was due, in Brussels.

Decision 9 stands. Juno numbers nothing, issues nothing, takes no money and
checks no bank. A payment link is one the owner made elsewhere and pasted, and
it is https only. Marking an amount paid records what the owner says.

The reminder is an ordinary plain draft in Belgian Dutch, "u" throughout, in
three tones: friendly, firm and final. It names the amount, what it is for, the
due date and the link, and claims no interest, costs or legal steps, which the
law sets and Juno does not assert. It is opened in the composer, and nothing is
sent until the owner sends it, or approves an agent's `mail.send`. Drafting
stamps when it was last done, which is not the same as sent.

The project record lists the amounts under its details, and the reminders bell
lists the late ones under the reminders. There is no new mode and no new list
filter. An amount needs a project with a client, because somebody has to owe it.

What would reverse this: Juno invoicing after all, which reopens decision 9, or
a connection to the owner's accounting tool that knows what is paid. Either
would make this a copy that can be wrong, and it should then be read from the
source instead.

## 117. A conversation can be snoozed, waited on, and a message sent later

Three things a small business does with mail by memory: put a conversation away
until it can be dealt with, notice that a quote was never answered, and write at
night what should arrive in the morning.

Snooze is local. A row in `mail_snoozes` hides the conversation from the inbox
lists until its time, and then it stands at the top again, marked Returned until
opened. Nothing changes on the server and no message moves, so another mail
program still shows it in the inbox. It is a table of its own and remembers the
Message-ID it was put away at, so a resync that gives the messages a new
conversation row does not lose it. New mail from somebody else wakes it at once.
Snoozed, under All accounts, lists what is away.

Waiting for a reply ends in an ordinary reminder. The choice (2 days, 4 days, a
week or a date) rides with the outbox message, and only a message that has
really gone is watched. An answer from anybody else ends the watch quietly; your
own follow-up is not an answer. Silence only counts once the mailbox has been
read since the deadline. The reminder is linked to the conversation's client or
project; reminders carry no link to a conversation.

Send later is the same outbox with a time on the queued message. The sender
does not pick it up before then. There is no second sender and no new way past
the gate: the person's press in the composer is their yes, an agent's
`mail.send` parks as before with the time on its card, and no grant covers a
timed send. Juno has to be running. A time that passed while it was closed is
acted on at the next start, after the lock.

**What would reverse this:** a sync server or a mail server that keeps these
itself, which would let them work with Juno closed and show on a second
machine. Snooze and send later should then be handed to it.

## 118. A calendar account syncs both ways over CalDAV

The owner's appointments should not live only in Juno. A subscription
(decision 74) reads a calendar and never writes one, so a connected account is
a second thing beside it: iCloud, Fastmail, Nextcloud or any server that
speaks CalDAV, signed in with a user name and an app password. Google and
Microsoft want their own sign-in and are not covered.

A synced event is a row in `calendar_events` with the calendar, the address,
the etag and the server's text beside it, not a table of its own. The editing
window, guests, reminders on the grid, search and the agent's event tools then
work on it unchanged.

The sync uses the server's sync token where there is one, and the ctag with
etags otherwise. A write carries If-Match. When the server changed the event
first, the server's version wins, the local change is dropped and the event
says so once. A server that will not take a new event leaves it in Juno only.
Nothing is retried in the same pass. It runs after the lock, every 15 minutes,
shortly after an edit and from Sync now, and never while Juno is locked.

What Juno cannot keep whole is read only and never written back: an event with
attendees or an organiser (writing it could make the server send mail nobody
approved), extra dates, a change to all later occurrences, a series without a
time zone, or anything the reader had to simplify. An event Juno writes keeps
the server's alarms and other properties, and only the fields that changed are
replaced.

The password goes to the credential store and is sent only to the server it was
typed for, or another name under the same registered domain. Addresses have to
be https and public, so a server that is only reachable on the local network
cannot be connected. Connecting and removing an account are a person's acts in
the window, like typing a mail password. An agent may list the accounts and ask
for a sync, which parks for approval. An agent's edit of an event in a
connected calendar follows the Change level like any other edit, and the sync
then takes it to that server.

**What would reverse this:** a provider that offers no CalDAV and matters
enough to sign in to (Google, Microsoft), which needs OAuth and its own
adapter beside this one.

## 119. Sender logos are opt in, asked per domain

A logo makes a list of mail quicker to read, and asking for one tells a website
that somebody at this address on the internet has its domain on screen. So it
is off until switched on, and the setting says that in one sentence.

When on, Juno asks a company's registered domain for its favicon, and failing
that reads the icon link on its home page, on the same host. One request per
domain, kept for 30 days, and 7 days when there was none. Nothing is asked for
the large private providers, nothing carries which message or address asked,
and remote pictures inside a mail are blocked as before. Only a raster picture
of at most 200 KB is taken, and it is drawn again as a small PNG in the unseen
window that draws pictures for an agent, which has no network. The window
names mail addresses Juno has mail from and client ids, never a URL. There is
no tool: an agent does not make Juno fetch on its own behalf.

**What would reverse this:** a logo standard that comes with the mail itself,
verified by the receiving server, which would need no request at all.
