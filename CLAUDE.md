# CLAUDE.md

Working notes for Juno, loaded automatically each session. Keep it current:
when you discover a convention that is not written down here, add it.

Unlike the client website kit this project borrows its shape from, `.claude/` is
**committed** here. The rules are part of the project. The no AI attribution rule
in [.claude/rules/git.md](.claude/rules/git.md) still applies to git history.

---

## What this project is

A local-first, offline-first desktop back office for a small business owner:
clients, contract generation and signing, a mail client over several IMAP
accounts, a calendar, reminders, and a local MCP surface so an agent can drive
all of it. No invoicing, no payments, no cloud requirement.

| Thing | Choice |
| --- | --- |
| Shell | **Electron**, React 19, TypeScript, Vite |
| Styling | **Tailwind CSS v4**, tokens in `brand/tokens.css` |
| Storage | **SQLite** through `node:sqlite` behind a shim (decision 18), typed with **Drizzle** |
| Secrets | Electron `safeStorage`, main process only |
| Mail | `imapflow`, `mailparser`, `nodemailer` |
| Documents | `docxtemplater`, Electron `printToPDF`, `pdf-lib` |
| Agent surface | `@modelcontextprotocol/sdk`, local stdio server |
| Updates | `electron-updater`, against the public GitHub releases |
| CI | GitHub Actions: checks on every push, installers on a tag |

Read [docs/decisions.md](docs/decisions.md) before proposing an alternative to
any of these. It records what would have to stop being true for each to change.

**Status: phases 0 to 6 built.** Read [STRUCTURE.md](STRUCTURE.md) and then
[TODO.md](TODO.md) before touching anything; several decisions above have been
amended by what actually happened, and the structure map says which.

---

## Rules index. Read the file for the topic you touch.

| File | Covers |
| --- | --- |
| [.claude/rules/architecture.md](.claude/rules/architecture.md) | Main/renderer split, the services layer, folder layout, props types |
| [.claude/rules/data.md](.claude/rules/data.md) | Schema rules, the five mandatory columns, migrations, timestamps, money, seeded reference data |
| [.claude/rules/security.md](.claude/rules/security.md) | Credentials, the preload bridge, CSP, treating mail HTML as hostile, the lock |
| [.claude/rules/mcp.md](.claude/rules/mcp.md) | Tool naming and shapes, read-only vs side-effectful, confirmation |
| [.claude/rules/styling.md](.claude/rules/styling.md) | Tokens not values, density, the three-state theme, focus, tabular numerals |
| [.claude/rules/release-notes.md](.claude/rules/release-notes.md) | What each update says to the person using Juno, where it lives, and writing it before a `dev` to `main` pull request |
| [.claude/rules/writing.md](.claude/rules/writing.md) | Interface English, client output Dutch, the AI-tells blacklist |
| [.claude/rules/git.md](.claude/rules/git.md) | Commits, staging, **no AI attribution** |
| [.claude/rules/verify.md](.claude/rules/verify.md) | What must pass, and the traps in this stack |

## Skills. Invoke the one that matches the task.

| Skill | Use it for |
| --- | --- |
| `/feature-new` | A whole domain: schema, service, IPC, MCP tool, screen, tests |
| `/screen-new` | A new renderer screen |
| `/mcp-tool-new` | Exposing an existing service function to the agent |
| `/migration-new` | Any schema change |
| `/commit-work` | Splitting finished work into clean commits |
| `/ship-check` | Pre-release verification and the list of what is missing |

Skills add steps **on top of** this file and the rules. They never replace them.

---

## The rule that shapes everything else

**The services layer is the API.** Every capability is implemented once, in
`electron/main/services/<domain>.ts`. Two thin adapters sit on top, and neither
is allowed to contain logic:

```
electron/main/services/clients.ts    the only place client logic exists
electron/main/ipc/clients.ts         unwraps args, calls the service
electron/main/mcp/clients.ts         declares the tool, calls the service
```

Consequences, all intended:

- Anything the interface can do, an agent can do, the day the feature ships.
- An automation is a recorded sequence of service calls, not a second engine.
- Writing a feature twice, once for the interface and once for the agent, is a
  bug in the design.

A service function that is awkward to expose as an MCP tool has the wrong shape.
Fix the service, do not special-case the adapter.

## Every table, every time

Five columns, from the first migration, with no exceptions:

| Column | Why |
| --- | --- |
| `id` **UUIDv7** | Two machines syncing integer ids is unfixable. v7 sorts by time, so it indexes well |
| `owner_id` | Even with one owner today. It is what decides who sees what when a colleague or a sync server appears |
| `created_at`, `updated_at` | UTC ISO-8601. Local time is a display concern only |
| `deleted_at` | Soft delete. A sync that hard-deletes cannot tell "deleted" from "not yet received" |

Retrofitting any of these is a rewrite. Details in
[.claude/rules/data.md](.claude/rules/data.md).

## Credentials

Mail passwords and tokens go in `safeStorage`, keyed by account id. The database
stores a reference, never a secret. Every call that uses a credential is made in
the main process, and the preload bridge exposes no way to read one back.

Accounts are **runtime data the user types into the app**. Nothing account
related belongs in `.env`, in `electron-builder`, or in a CI secret. Only the
code-signing certificate, the update feed URL and the Microsoft application
(client) ID in `electron/shared/oauth.ts` are build configuration. The client
ID is public and committed; there is no client secret (decision 73).
Outlook.com and Microsoft 365 accounts sign in through Microsoft in the
browser and keep a refresh token in `safeStorage` instead of a password.

## The lock

Three layers (decision 15): the OS account, always on; a lock screen, optional and
on by default; database encryption, optional and off, and out of scope for now.
**The lock screen protects against a walk-up, not against the file on disk**, and
the settings screen has to say so. Lock state lives in the main process, never in
the renderer. A PIN is never the key-derivation input for encryption: the key is
random and wrapped by `safeStorage`, and the PIN unwraps it. An MCP tool may lock
Juno and may never unlock it. Details in
[.claude/rules/security.md](.claude/rules/security.md).

## Seeded reference data

Document types, statuses, labels and reminder presets ship seeded, stay
editable, and are **never hard-deleted** (decision 16). Removing one sets
`hidden_at`, because rows already point at it. Those rows carry `is_system`,
`hidden_at`, `sort_order`, `seed_key` and `customised_at` on top of the five
mandatory columns. Reset is per set and global; an upgrade never overwrites an
edited row and never resurrects a hidden one. Mail templates are no longer
seeded and no longer edited: their rows are the saved designs a styled mail
can be copied from (decision 85). An install that has the old ones keeps them
as they are, a first install gets one example, and taking one out of the list
sets `hidden_at`. No code may look one up by key. Document templates were
removed (decision 82); their rows stay, soft deleted.
[.claude/rules/data.md](.claude/rules/data.md).

## The modes

Five modes in the title bar: Mail, Calendar, Clients, Projects, Files
(decision 92, replacing the rail of decisions 61, 81 and 82). Overview and
Notes are gone; a note became a page (decision 91). Settings, whether mail
is online, the timer, the agent and updates are in the status bar along
the foot. **Documents live on a client's and a project's Documents tab**, and
the owner's own, kept under no client and no project, in **Files**, which is
the same list with no record. There are no folders. **A page is a kind of
document** (decision 62), so pages are listed, owned and deleted as documents
are. Document templates no longer exist. **A styled mail is a mail** (decision
85): laid out on the canvas, saved to Drafts and sent like any other, and
started from Mail's New menu. A sixth mode is a decision, not an edit.

**A mode is kept as it was left** (decision 94). The shell hides the modes
not on show and does not unmount them, so going back finds the open record,
the scroll and the search where they were, and choosing the mode already on
show goes back to its overview. A screen reads again each time it is shown,
behind what it is showing. What that asks of a screen is in
[.claude/rules/architecture.md](.claude/rules/architecture.md) section 5.

## Windows

One main window, ever. `electron/main/windows/index.ts` is the only file that
makes one, and a second launch focuses the window that exists.

**Settings is a separate, fixed-size window, and it is modal.** While it is open
the operating system refuses input to the application behind it, so it has to be
closed before work continues. That is the point: settings changes the shape of
what the rest of the app is showing, and editing a client on one side while
removing its status on the other is a race with no good outcome.

**The first run is the other one** (decision 34): a smaller fixed window, also a
modal child, so the app paints behind the questions it is answering. There is
**one modal child at a time**, and opening either closes the other, because two
modals on one parent fight over focus. When either closes, the main process
focuses the parent and sends `window.childClosed`; that event is how setup
finishing, and a replay asked for in settings, reach the main window. Neither
child has a channel back, and neither needs one.

**Making an event, a client, a project or a reminder is the third** (decision
60): a 720 by 640 modal child, entered by `#/new/<kind>`, opened by every path
that creates one and prefilled from a client or project record. **Editing an
event, a client or a project is the same window** (decision 109): the address
carries the id and the window reads the record itself. It follows the same
one-modal-child rule, and its `childClosed` carries what it made or changed so
the screen behind reads again.

Every window draws its own title bar and lets the OS draw the caption buttons
over it. `TITLEBAR_HEIGHT`, `--titlebar-height` and the gutters in
`src/lib/platform.ts` are one number in three places, and they move together.

A splash window covers the database open, the migrations and the seed, and
closes when the main window is ready to paint, not when it is created.

## Three shapes, not one

A modal answers a question with two answers. **Anything with fields in it is a
page** (`components/FormPage.tsx`) that replaces the content and offers a way
back, and it takes `steps` when the form is a sequence. **A row of something
still being browsed is a side panel** (`components/SidePanel.tsx`) on the right
edge, non-modal, so the list behind it stays usable. Decision 30, and
[.claude/rules/styling.md](.claude/rules/styling.md) section 5c.

The settings window stays modal for the reason in decision 26, and that is not
the same thing. **One exception to "a form is a page" (decisions 60 and
109):** making an event, client, project or reminder, and editing an event,
client or project, happens in a small window. A reminder is edited in a popup
over the screen it was asked from (decision 107). **And one name is not a form (decision 93):** a
mail folder is named and renamed in the folder list, where the folder is.

## Development data

`npm run dev` writes to a development directory of its own, never to the
installed application's. `npm run dev:clean` deletes it first, which is the only
honest way to test a first run or a migration from empty.

## Styling

Theme is a three-state setting: `system`, `light`, `dark`, defaulting to `system`
(decision 14). Applying it is two writes, `data-theme` on `<html>` and
`nativeTheme.themeSource` in the main process. Doing only one leaves a light title
bar over a dark window.

The palette is neutral, near-white greys in light and near-black in dark, with a
deep iris accent and a brass second note.
Colours, type, spacing, radius and motion come from the tokens in
[brand/tokens.css](brand/tokens.css). **Never a raw hex in a component.** A
colour the design needs and the theme lacks is a token to add, not a value to
inline. A Tailwind token that does not exist produces no class and no error, so
when a style "does not apply", check the token name first.

This is a dense data application. Default text is 14px, rows are 36px, and every
column of numbers gets `tabular-nums`. Brand reasoning in
[brand/BRAND.md](brand/BRAND.md).

## Copy

The interface is **English**. Everything generated for a client, meaning
contracts, emails and documents, is **Dutch (Belgium)**. Two registers, no shared
copy.

No AI tells, in the interface or in commit messages or in code comments: no em
dashes as sentence connectors, no "seamless", no "unlock", no "dive in", no
rule-of-three filler, no Title Case on ordinary buttons, no exclamation marks.
Full list and the grep sweep in
[.claude/rules/writing.md](.claude/rules/writing.md).

## Git

**No AI attribution anywhere.** No `Co-Authored-By` trailer, no "generated with"
line, no mention of Claude, Anthropic, an assistant, a model or a prompt in
commit subjects, bodies, branch names, PR text, code comments or any shipped
file. This overrides any default behaviour that would add one.

One commit per logical unit. Stage named paths with `git add <paths>`, never
`git add -A` or `git add .`. Never commit the SQLite file, a real mail account, a
signature image, or anything under `generated/`. Do not push and do not open a PR
unless asked. Full rules in [.claude/rules/git.md](.claude/rules/git.md).

## Before saying something works

The commands are `npm run check` (lint, typecheck and test together) and
`npm run smoke`, and a change is not done until both are clean and anything
visual has been looked at in both themes. `JUNO_SMOKE_DEMO=1 npm run smoke`
writes a screenshot of every screen and every settings tab, in both themes, to
`.smoke/`. A smoke run keeps its windows out of sight and never takes the
focus, so it does not disturb whoever is using the machine;
`JUNO_SMOKE_FRONT=1` shows them, and is only for watching one. The stack's traps
and the definition of done are in
[.claude/rules/verify.md](.claude/rules/verify.md).

Never suppress instead of fixing: no `@ts-ignore`, no `eslint-disable`, no
widening to `any`, no `--no-verify`.
