# Security rules

Juno holds a business's mail passwords, client records and signed contracts on
one machine. These rules are strict because the blast radius is the whole company.

---

## 1. Credentials live in `safeStorage` and nowhere else

Decision 6 in [../../docs/decisions.md](../../docs/decisions.md).

- Mail passwords, app passwords and OAuth tokens go through
  `electron/main/vault.ts`, which wraps Electron `safeStorage` (Windows DPAPI, macOS
  Keychain), keyed by account id.
- **The database stores a reference, never a secret.** `mail_accounts` has a
  `credential_key`, not a password column. If a secret can appear in a `SELECT`,
  it is in the wrong place.
- **The renderer never receives a credential.** There is no IPC channel and no MCP
  tool that returns one, not even masked. The renderer says "sync account X" and
  "store this password I just typed"; it never says "give me the password".
- Every network call that uses a credential is made in the main process.
- Entering a password is a one-way trip: the input posts the value to the main
  process, the main process stores it, the renderer clears the field. Never echo it
  back to prefill a settings form. Show "set" or "not set".
- `safeStorage.isEncryptionAvailable()` is checked before the first write. If it
  returns false, refuse to store the credential and tell the user why. Do not fall
  back to plaintext.

## 2. The preload bridge is a fixed list of channels

`electron/preload.ts` exposes one frozen object through `contextBridge`, and
that object is the entire surface the renderer has.

May expose: named, typed functions that map to one IPC channel each
(`clients.list`, `mail.syncAccount`, `documents.render`).

May not expose, ever:

- `ipcRenderer` itself, or any function taking a channel name as an argument. A
  generic `invoke(channel, args)` makes every handler reachable from any injected
  script and turns the allowlist into a formality.
- `require`, `process`, `fs`, `child_process`, a path, or anything returning a
  node object.
- A function that takes a SQL string, a file path chosen by the renderer, or a URL
  the main process will fetch. Pass an id and let the service resolve it.
  `pages.openLink` takes an address from a page the person wrote and opens it only
  after `safeLinkHref` (https or mailto), the same check the page was saved with.
  `pages.chooseImage` takes no path at all: the file is picked in a dialog in the main
  process and copied into the page's own folder (decision 68). Neither is an MCP tool.
  `mail.accounts.choosePicture` takes an account id and works the same way (decision 114).
  `documents.preview` takes an id (a document, a version, a mail attachment, a project
  file) or bytes the window is about to add, never a path, and hands back a PDF's bytes,
  text, cells, or an `app://preview/<token>` address the main process issued with its own
  policy (decision 76). `documents.open` and `documents.openVersion` open a copy Juno
  wrote under the documents folder (`.working/`), never a version's own file and never
  a path from the window, and a signed or older version's copy is read only (decision 75).
  Neither has an MCP tool. Convert to PDF hands Word two paths the service built, as
  environment variables of a script whose text never changes (decision 77). The Word or
  PowerPoint that script started is ended by its process id, only after
  `mayEnd` in `services/office-process.ts` proves it is still Juno's and holds
  nobody's document (decision 105). Never end one by its image name, and when
  a part of the proof cannot be read, leave it running.
  An agent's `documents.view` takes the same four ids and is handed a drawing of the
  file, at most 1568 pixels on its longer edge and encoded again, never its bytes and
  never an address (decision 87).
  There are two exceptions, and both fetch through `services/public-fetch.ts`: https
  only, a public host on every redirect, a size cap counted as the body arrives, and
  a time limit. `mail.templates.loadPicture` is reached only after the person
  confirms a source in a dialog (`services/mail-pictures.ts`), takes raster formats
  only, and is not an MCP tool. `calendar.subscriptions.preview`, `create` and
  `update` take the address of a calendar the person pasted (decision 74); their MCP
  tools park for approval whatever the levels say, and the address is kept in the
  credential store, never returned.
  `calendar.accounts.find` and `connect` take a server address and a password the
  person typed (decision 118): requests go through `requestPublic`, https and public
  hosts only, the password only to that server or its own domain, kept in the
  credential store and never returned; neither has an MCP tool.
  A sender's logo (decision 119) is fetched only while the owner has it on, from a
  company domain Juno already holds, never a private provider, raster only and at
  most 200 KB; the window names addresses and client ids, never a URL.

`contextIsolation: true`, `nodeIntegration: false`, `sandbox: true`,
`webSecurity: true`. None of these gets turned off to make an import work. If a
renderer import needs node, the import is wrong ([architecture.md](architecture.md)).

## 3. Serve the renderer over a custom scheme, not `file://`

`file://` has a null origin, which breaks a real CSP, breaks `localStorage`
partitioning and makes every relative fetch a surprise.

- Register a privileged scheme (`app://`) before `app.whenReady()`, mark it
  `standard` and `secure`, and serve the built renderer from it. The window loads
  `app://juno/index.html` in production and the Vite dev server in development.
- Ship a real CSP as a response header on that scheme, not only as a meta tag:
  `default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline';
  img-src 'self' data:; connect-src 'self'; frame-src 'none'; object-src 'none';
  base-uri 'none'`.
- No `'unsafe-eval'`. If a dependency needs it, replace the dependency.
- **`script-src` gains one thing in development and nothing else: a nonce.**
  Vite's React plugin injects its refresh preamble as an inline script, so a
  bare `'self'` blocks it, the preamble never runs, and every module it
  transformed throws on `$RefreshReg$`. The window paints white and says why
  only in the renderer console, which is not where anyone looks first. The
  nonce is in `electron/shared/dev.ts`, it is fixed rather than per-request
  because two processes have to agree on it, and it never reaches a packaged
  build. Do not reach for `'unsafe-inline'` instead: that would leave the one
  build a developer actually looks at running a policy the shipped app does
  not have.
- **No WebAssembly in the window either.** A decoder that needs it runs in the
  file worker of the main process, as HEIC does, and hands back plain pixels
  (decision 101). A format whose only reader is WebAssembly in the window is
  refused with the reason.
- Fonts are bundled and loaded from `'self'` (decision 10). No Google Fonts link,
  no CDN, no remote stylesheet.
- **`media-src` names the preview addresses and nothing else** (decision 95),
  so a recording a preview plays comes from `app://preview/` by token, as a
  picture does. Never a file path, never a remote address.
- `setWindowOpenHandler` denies everything by default and opens genuine external
  links with `shell.openExternal` after checking the protocol is `https:`. Never
  pass a URL that came from an email straight to `shell.openExternal`.
- Block or ignore `will-navigate` to anything that is not the app scheme.

## 4. Fetched email HTML is hostile input

Treat every message body as an attacker's file that happens to be addressed to
the user.

- Render it in a **sandboxed iframe**: `sandbox="allow-same-origin"` at most,
  never `allow-scripts`, never `allow-top-navigation`, never `allow-popups`. The
  frame gets its own restrictive CSP.
- Sanitise before rendering, in the main process, with a maintained sanitiser
  (DOMPurify is the obvious choice and decisions.md does not name one). Strip
  `<script>`, `<iframe>`, `<object>`, `<form>`, every `on*` attribute, and
  `javascript:` and `data:` URLs in `href`.
- **No remote images by default.** Remote content is a read receipt and an IP leak.
  Rewrite `src` to a placeholder and offer a per-message "load images" action that
  the user clicks. Never a global default-on setting.
- **Nothing loads them on a person's behalf either.** An agent that reads a
  message is given its words and the pictures that came inside it, by id
  (`documents.view`, decision 87); a mail kept as a PDF is printed with the
  pictures it carried (decision 88). Neither fetches a picture the message only
  points at, and no tool has a "load images" argument. The window that draws a
  picture for an agent and the window that prints a mail each have a session
  that cancels every request to the network, so this does not rest on the
  sanitiser alone.
- Links inside a message open externally after the protocol check in section 3,
  and the real target is shown to the user, not the anchor text.
- Attachments are written to disk with a sanitised filename, never executed, never
  auto-opened. Strip path separators from the name a message supplies.
- The same applies to `.ics` invitations and any HTML a client sends. Parse, do
  not evaluate.
- **A saved message (`.eml`) a person keeps is the same input** (decision
  95). Its preview goes through the document sanitiser, which keeps only the
  pictures inside it, and a ZIP is listed from its directory and never
  unpacked.

## 5. Never log a secret

- No password, token, cookie, full message body or attachment content in a log
  line, a thrown error message, a stack trace, or a crash report.
- `imapflow` and `nodemailer` can log at a level that includes the auth exchange.
  Keep their loggers off in production and never at debug with a real account.
- Log an account by id, never by address plus password. Log an error class and a
  message, not the request object.
- No `console.log` in committed code ([writing.md](writing.md)). A log a developer
  left in is a log that ships to a user's machine.
- Crash and telemetry reporting is off. This app is local-first and there is
  nothing to report to (decision 5).

## 6. Build config versus runtime data

Decision 6 is explicit, and it decides where things belong.

| Build configuration | Runtime data |
| --- | --- |
| Code-signing certificate, update-feed URL | Mail accounts, passwords, tokens |
| Microsoft application (client) ID | Microsoft refresh and access tokens |
| App id, product name, icon | Client records, documents, calendar |
| Nothing else | Everything else |

- **No `.env` with an account in it, no `electron-builder` entry, no CI secret.**
  Accounts are typed in by the user at runtime and stored in `safeStorage`.
- No test account committed in a fixture, a seed script, a comment or a screenshot.
- **The Microsoft application (client) ID is public and committed**, in
  `electron/shared/oauth.ts` (decision 73). It names the application to
  Microsoft and grants nothing alone. There is no client secret: sign-in is the
  authorisation code flow with PKCE, in the system browser, back to a one-off
  listener on 127.0.0.1. A refresh token goes to `safeStorage` through the
  credential store like a password, and no tool starts a sign-in or returns a
  token (section 9).
- The signing certificate lives outside the repo and reaches CI as an encrypted
  secret. It is never a file in the tree.

## 7. Documents and signing

- A signature image plus timestamp plus audit trail (decision 8). **Do not write
  UI copy, a document footer or documentation claiming this is a qualified
  electronic signature under eIDAS.** It is not.
- The audit page (the `.cert.pdf` beside the signed file) records what was signed, when, by whom and a hash of the source
  file. Store the hash in the DB so a tampered PDF is detectable.
- Generated documents are written under the userData root with a path the service
  builds from an id. A path supplied by the renderer or by an agent is never
  joined onto a filesystem root without validating it stays inside that root.
- Anything that signs, sends, files or deletes requires explicit confirmation and
  never fires unattended. See [mcp.md](mcp.md) section 4.

## 8. The lock is three layers, and only one of them is a lock screen

Decision 15 in [../../docs/decisions.md](../../docs/decisions.md). Be precise
about what each layer buys, because a lock screen over an unencrypted file is
theatre.

| Layer | Protects against | Does not protect against |
| --- | --- | --- |
| OS account, always on | Another person's login on the same machine | Anyone holding the machine while the owner is signed in |
| Lock screen, optional, default on | Someone walking up to the running, unlocked laptop | Anything done to `juno.db` on disk |
| Database encryption, optional, off by default | A stolen machine or a copied file | A running, unlocked Juno. The key is in memory while unlocked |

- **Lock state lives in the main process.** It is the only place that knows
  whether Juno is locked. Every IPC handler and every MCP tool checks it before
  it does anything, and a renderer claiming to be unlocked proves nothing: a
  renderer that believes it is locked is a renderer that can be told it is not.
- **A PIN is never the key-derivation input for encryption.** The encryption key
  is random, generated once, and stored wrapped by `safeStorage`. A passphrase, a
  PIN or a biometric unwraps it. A four-digit PIN fed straight into a KDF is
  brute-forceable offline in seconds, and the indirection that avoids this costs
  one step.
- Unlock methods: passphrase with Argon2id and a per-install random salt, with the
  parameters stored alongside; PIN, rate-limited with an escalating lockout, and
  convenience only; Touch ID through `systemPreferences.promptTouchID()`. Windows
  Hello needs a native module and is the last one built, not the first.
- **Locking drops state, it does not only draw over it.** Sensitive renderer state
  is discarded rather than hidden behind an overlay, mail sync pauses, and no
  background job resumes until a person has re-authenticated. A screenshot of a
  locked window must not contain a client record.
- Lock triggers: idle timeout, OS lock or sleep, minimise (optional), and manually.
- **The settings screen states in one plain sentence that the lock screen does not
  protect the file on disk.** Not a tooltip, not a help page. Copy that implies
  otherwise is a bug in the same class as claiming an eIDAS signature (section 7).
- Turning encryption on requires the passphrase twice and states, in those words,
  that a forgotten passphrase means the data is unrecoverable and there is no reset.
- An MCP tool may lock Juno and may never unlock it. There is no `app.unlock`
  ([mcp.md](mcp.md) section 4). Unlocking is a person at the keyboard.

## 9. The agent server is a port, and who may use it is the whole job

Decision 42 in [../../docs/decisions.md](../../docs/decisions.md). Juno listens on
127.0.0.1 for MCP clients. A port on a laptop is reachable by every program on it
and by any web page in the browser, so:

- **Bind to 127.0.0.1 and nothing else.** Never 0.0.0.0, never a configurable host.
- **Check Host and Origin before routing.** A Host that is not a loopback name on
  this port is refused (DNS rebinding), and so is any Origin that is not the
  server's own. A program sends no Origin; a web page always does.
- **`/mcp` answers to a token and nothing else.** Only a hash of a token is kept,
  in `agent-connections.json` beside settings, never in the database.
- **A token is handed out after a person types a code.** The code is on the page
  the client opened in the browser and never in anything the app shows. Three
  wrong tries end the request. A button to press instead is the bug.
- **A client is sent back to this machine or an app address, never a web address.**
  Otherwise the authorisation code is delivered to a server somewhere.
- **No tool lets a client in, makes a token, removes one or switches the server.**
  IPC only, like `agent.approve`. The same goes for a grant, the one yes that
  covers more than one request (decision 96): it is made, listed and ended by
  a person in the window, it lives in memory and ends when Juno locks or quits
  or when its client is taken out, and no tool reaches it.
- **Refuse the handshake while locked**, and keep checking the lock on every call.
- Everything a client chose to call itself (its name, its redirect) is escaped
  where it is drawn, in the app and in the page the server serves.
