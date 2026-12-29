# Verification rules

What must pass before a change counts as done, and the traps in this stack.

---

## 1. The commands

Run from the repo root. The project uses npm.

| Command | Checks | Run it |
| --- | --- | --- |
| `npm run dev` | Vite, a main-process watch and Electron, against a separate development data directory | To actually look at the change |
| `npm run dev:clean` | The same, after deleting that directory: empty database, no accounts, no seeds | To test a first run or a migration from empty. `npm run dev -- --clean` is the same thing |
| `npm run lint` | ESLint: unused imports, bad hook use, missing `key`, a node import reaching `src/` | After every change |
| `npm run typecheck` | `tsc --noEmit` across renderer, preload and main | After every change touching types, props, schema or a service signature |
| `npm run test` | Vitest. Service functions and migrations | After every change to a service, a query or the schema |
| `npm run check` | lint, typecheck and test in one go | Before a commit |
| `npm run smoke` | Compiles, launches the packaged-mode app, asserts the DB opened, migrations ran and both windows painted, exits | Before any commit touching main, preload, the schema, the windows or a native module |
| `npm run smoke:packaged` | Compiles, packages an unpacked Windows build and launches that executable instead of the source tree | After touching `electron-builder.yml` or moving anything between `dependencies` and `devDependencies`. CI runs it on every pull request |
| `npm run compile` | Main process plus renderer, no installer | When you only need built output, not a package |
| `npm run build` | Everything, then an installer for the current platform, into `release/` | Before claiming the app ships, and after touching a native dependency |
| `npm run build:win` / `build:mac` / `build:linux` | The same for one named platform | CI. Each runner builds the platform it is |
| `npm run icons` | Redraws `build/icon.png` and the NSIS installer artwork from `brand/logo/` | After a brand change |
| `npm run db:generate` | Drizzle turns a schema change into a migration file | After editing anything under `electron/main/db/schema/` |
| `npm run db:migrate -- --db <path>` | Builds the main process, then applies pending migrations forward to that one file under Electron's own SQLite, and lists what it applied. Refuses the installed and development databases unless `--yes-this-is-the-real-one` is added | After generating one, and on a copy of the real database before the real one |

Every smoke run starts as a first install, so it checks that the main window
paints with no modal child in front of it (decision 113, `SMOKE_FIRST_RUN`).

Set `JUNO_SMOKE_DEMO=1` on a smoke run to seed a demo business, walk every
screen and the settings window, and write a screenshot of each in both themes
to `.smoke/`. That is the fastest honest look at a visual change. The walk
opens a preview of each kind on a client's Documents tab, zooms the Word one
with its button and with Ctrl and plus, checks Ctrl and 0 brings it back to
100%, and checks a PDF's text is laid over its page. A smoke run starts
neither Word nor PowerPoint, so a Word file shows as HTML there on every
machine; `JUNO_SMOKE_OFFICE=1` lets it use them where they are installed
(decision 83). Juno ends the Office it started itself (decision 105); if one
is still there after a run, close it yourself, and only one you started.
Every smoke run also calls the agent server as a client would, with a token
(`electron/main/smoke-agent.ts`): a batch read has to come back as one block of
text, sent once, and a PDF, a large picture and an SVG as picture blocks that
are the right size and not blank. That is the only run of the hidden window
that draws pictures for an agent. A demo run also keeps a mail as a PDF through
the real printer and reads its header back. The line to look for is
`SMOKE_AGENT`.
The demo walk keeps a mail through the window too
(`electron/main/smoke-keep-mail.ts`). A page cannot click a native menu, so the
walk answers `menu.show` itself after the registry has built the menu and the
item is on it: a step that needs a choice from a native menu does the same.
`JUNO_SMOKE_MANY=1` seeds 500 clients and prints how long the Clients list takes
to show them and how a scroll holds up. `JUNO_SMOKE_PERF=1` is the timing run
(`electron/main/smoke-perf.ts`): it seeds 500 clients, 150 projects, 300
notes, 400 events, 60 pages, 202 files (40 of them in Files) and 400 mail conversations through the bridge, then
prints `SMOKE_PERF` lines for the boot, each of the seven places twice, opening
each kind of record (a file and a page opened from a client's Documents tab), the 500-row list, the IPC time spent in the main process,
and a theme change from the main window and from settings. `warm` is how long
the window took to build the modes not on show once it was idle, `screen.first`
is the first visit to each and `screen.again` a return to it, and
`return.clients` leaves Clients for Mail and comes back, once from a scrolled
list and once from an open client. It fails the run
when a screen is still changing after nine seconds, which is a render loop, when it cannot find a record to open, which means the walk no longer matches the screen, and when a mode comes back without its scroll or its open record.
Compare two runs line by line before and after a change that should be faster.
**A smoke run stays out of sight.** Its windows stand past the edge of the last
screen, are never activated and have no taskbar button
(`electron/main/smoke-quiet.ts`), so it can run while somebody works on the
machine. A new window in the app gets this for free, as long as it is shown with
`window.show()` and focused with `window.focus()`. `JUNO_SMOKE_FRONT=1` puts the
windows on the screen, above everything else, for watching a run; it takes the
screen and the keyboard, so use it only when the owner asks to see one. The run gives up after fifteen minutes; on a machine busy with something
else, `JUNO_SMOKE_MINUTES=25` gives the demo walk more room without changing
what counts as stuck.
`JUNO_SMOKE_SIZE=760x520` starts the main window at that size, never below
the smallest it goes, for looking at a screen in a small window. A walk made
for the usual size may stop on a step there, and its screenshots up to that
step are still the look.
`JUNO_SMOKE_ONLY=mail` with the demo run walks only the mailbox and the composer
before the windows, `JUNO_SMOKE_ONLY=styled` only the styled mail editor, and
`JUNO_SMOKE_ONLY=settings` only the settings window. They
are for looking at one change, not a replacement for the whole walk.

These names are the canonical set. A skill or a script that invents a different
one (`npm run package`, `npm run dist`) is wrong and should be corrected to match.

Fix forward between steps and re-run the step that failed plus everything after
it. Don't reorder: a type error makes the build fail with a worse message.

`npm run lint` and `npm run typecheck` passing proves nothing about the packaged
app. Native modules, the preload bridge and the custom scheme only break when
packaged, which is what `smoke` is for.

## 2. Never suppress instead of fixing

No `--no-verify`, no `eslint-disable-next-line`, no `@ts-ignore`, no
`@ts-nocheck`, no widening to `any`, no `as unknown as T` to get past an error.

If a rule genuinely fires wrongly, say so explicitly in the response, keep the
suppression to one line, and put the reason in a comment next to it. A silent
suppression in a service is a business rule that stopped being checked.

## 3. Looking at it

A clean typecheck is not proof a screen works.

1. `preview_list` first. If a dev server is already running, reuse it.
2. Otherwise `preview_start` with the `juno-renderer` config in
   `.claude/launch.json`. That serves the renderer alone; main-process behaviour
   still has to be checked in the real app.
3. Check the screen in **both themes**. Toggle `data-theme` on `<html>`; don't
   assume the tokens handled it ([styling.md](styling.md)).
4. Look for: a row taller than 36px, an unreadable `--ink-faint` label, numbers
   that are not `tabular`, a focus ring you cannot see, a column that wraps.
5. Read the console for renderer errors, and the terminal for main-process errors.
   They are two different places and a main-process throw shows only in the second.
6. For anything touching mail or documents, run it against a real account or a
   real template once. A fixture that never saw a real multipart message proves
   nothing.

## 4. Traps in this stack

- **`dependencies` is what ships, `devDependencies` is what does not.** electron-builder packs every runtime
  dependency into the app archive, and the renderer is already bundled by Vite, so React,
  CodeMirror, the fonts and the icons sit in `devDependencies`. A package the main process
  `require`s or `import`s belongs in `dependencies`, and `electron-builder.yml` lists what
  is filtered out of the rest (source maps, type declarations, the parts of pdf.js and
  pdf-lib the app never loads). The source smoke cannot see a mistake here, because it
  runs against the full `node_modules`. `npm run smoke:packaged` can.
- **Storage is Electron's own `node:sqlite`, so there is no native module to
  rebuild** (decision 18). The trap is the other way round: a host Node older
  than 24 lacks `StatementSync.setReturnArrays`, which the shim needs, so
  anything run outside `npm run test` and the app itself throws on the first
  query.
- **Run the tests with `npm run test`, never `npx vitest` or a bare `vitest`.**
  The script runs them under Electron's own Node, which has the SQLite build
  the app ships, FTS5 included. Plain Node's SQLite has no `fts5`, so the mail
  and reference tests fail on "no such module: fts5": hundreds of red tests
  that say nothing about the change. If a run shows that error, it is the wrong
  runner, not a bug.
- **Drizzle migration ordering is file order, and a merge breaks it.** Two
  migrations generated on two branches get the same number or apply in the wrong
  sequence, and the journal will disagree with the folder. After any merge that
  touches `db/migrations/`, regenerate rather than hand-merge. **Never edit an
  applied migration** ([data.md](data.md)).
- **`safeStorage` returns unusable data before `app.whenReady()`.** Called too
  early it can report encryption unavailable, or hand back a buffer that decrypts
  to garbage on the next launch, which looks exactly like a wrong password. Every
  vault call happens after ready, and `isEncryptionAvailable()` is checked before
  the first write.
- **An IMAP connection that is not closed leaks, and the server starts refusing
  you.** `imapflow` clients need `logout()` in a `finally`, including on the error
  path and on `before-quit`. Most providers cap concurrent connections at a low
  single digit, so a sync that throws three times locks the account out for
  minutes. Symptom: sync works on a fresh launch and fails after a few retries.
- **A timestamp stored as local time is a bug that appears twice a year.** Brussels
  is UTC+1 or UTC+2 depending on the date, so a deadline written in October is an
  hour off in April, and a date stored as local midnight lands on the previous day.
  Store UTC ISO-8601, convert only when rendering. Test with the machine clock set
  to a DST boundary, not with today's date.
- **`printToPDF` on a window that has not finished loading produces a blank or
  half-rendered page, and does not error.** Wait for `did-finish-load`, then for
  fonts (`document.fonts.ready`) and any image, before calling it. An offscreen
  window that is never shown still needs this. A blank PDF in the output folder is
  this trap every time.
- **A white window in `npm run dev` is the content policy, not React.**
  Vite's React plugin injects its refresh preamble inline, so `script-src
  'self'` blocks it and every module the plugin touched then throws on
  `$RefreshReg$`. Nothing appears in the terminal: the only evidence is in the
  renderer console, which a frameless window with no menu does not open on its
  own. The development policy carries a nonce for exactly this
  ([security.md](security.md)).
- **A migration that was renamed stays behind in `dist-electron` and runs again.**
  The migrations are copied out of the source tree next to the compiled main
  process, and the runner applies every `.sql` it finds there by file name. A
  file that was renamed or regenerated leaves its old copy in the build folder,
  that name is not in `_migrations`, so it runs on the next launch and fails on
  a table it already created. The app then refuses to open, and nothing names
  the file, because the file is no longer in the repo. `scripts/after-main.mjs`
  empties the destination before copying for this reason. If a launch fails on
  "table X already exists", list `dist-electron/main/db/migrations` and compare
  it with the source folder.
- **Never write to the app's database with a different SQLite than the app
  uses.** `node:sqlite` under the host's Node is not the build Electron ships,
  and a write from the wrong one can leave the file with a schema page that
  parses on one and not on the other ("malformed database schema ... orphan
  index"). Anything that has to touch a real database outside the app runs
  under `ELECTRON_RUN_AS_NODE=1 electron`, with the app closed, on a copy
  first.
- **`capturePage()` hands back whatever the compositor last produced, which is
  not always what is on screen.** A capture taken straight after toggling the
  theme shows the previous frame, and the smoke run waits for two animation
  frames to avoid that. What the wait cannot fix is a window that is **occluded
  or minimised**: it is not composited at all, so no frame is produced and no
  wait conjures one, and a run writes a folder where whole stretches of images
  are the same picture under different names, every one of them plausible on its
  own. A smoke run's windows are past the edge of the screen, which Chromium
  counts as occluded too, so `scripts/smoke.mjs` starts Juno with the switches
  that turn that check off. Without them every capture is stale.
  **`npm run smoke` counts the identical images and says so at the end. Read
  that line before using any screenshot as evidence**, and if it reports
  repeats, look at which ones. Two captures of the same screen in the same
  state are identical too. If they are stale, the display was probably off or
  the session locked: run it again with both on.
- **A smoke step that asks the page for an element gets the one on show.**
  The modes not on show are still in the page, hidden (decision 94), so a
  bare `document.querySelector` in a walk would find a row in a mode nobody
  is looking at. `electron/main/smoke-shown.ts` hands every script a
  `document` that passes over what is hidden, and the walks ask for
  `main[data-shown]`. A mode clicked a second time comes up fresh, which is
  what a step that needs an empty screen does.
- **`tsBuildInfoFile` without `"incremental": true` does nothing at all.** tsc
  writes no build info and recompiles the whole program on every run, including
  the first pass of a `--watch`. It looks configured and is not.
- **A Tailwind token that does not exist renders nothing and reports nothing.**
  `bg-accent-strong` when only `--accent-hover` exists produces no class, no lint
  error, no build error. If a colour is not applying, check the name in
  `src/styles/tokens.css` and the `@theme inline` block before changing anything
  else ([styling.md](styling.md)).
- **Renderer code importing a node-only module works in dev and breaks when
  packaged.** Vite resolves `path`, `fs` or `node:sqlite` in the dev server and
  then ships a broken bundle, or the import silently pulls a browser shim that
  behaves differently. Anything under `src/` that needs main-process work goes
  through the preload bridge. A shared type is imported with `import type`, which
  erases at build time.
- **A `Date` object does not survive IPC intact in a way you should rely on.**
  Structured clone will carry it, but the MCP path serialises to JSON. Pass ISO
  strings across both adapters so the two callers get the same thing.
- **`app.getPath("userData")` differs between the dev app and the packaged app**
  unless the product name matches. A dev run that "loses the database" is usually
  pointing at a second file, not a corrupted one.

## 5. Definition of done

- [ ] `npm run lint` clean.
- [ ] `npm run typecheck` clean.
- [ ] `npm run test` clean, including a test for the service function you changed.
- [ ] `npm run smoke` clean, for anything touching main, preload, schema or a
      native module.
- [ ] Looked at in the app, in **both** light and dark.
- [ ] No errors in the renderer console or the main-process terminal.
- [ ] New table: all five standard columns, indexes on foreign keys, soft-delete
      filter in every read ([data.md](data.md)).
- [ ] New capability: service function, IPC handler **and** MCP tool, in the same
      commit ([mcp.md](mcp.md)).
- [ ] Anything that sends, signs, deletes or files: confirmation enforced in the
      service, never unattended.
- [ ] No secret in the DB, the renderer, a log line or the repo
      ([security.md](security.md)).
- [ ] Copy sweep run for AI tells and attribution ([writing.md](writing.md) section 7).
- [ ] Committed per [git.md](git.md), with no AI attribution.

Only report work as done when every box is genuinely ticked. If something is
blocked or skipped, say which one and why.
