# Todo

What is genuinely still open. First what is asked for next, in order. Then
what only Nathan can do or decide, what code could still do, and what is left
out on purpose, so nobody builds it by accident.

The Figma screen passes are finished: every frame has been compared with the
app and what still differs is listed at the end, with the reason it was left.

---

## Next, in this order

Asked for on 2026-12-04. Each is drawn in the Figma file and agreed before any
code is written.

### 1. An approval that covers more than one action

Today a person approves each thing an agent sends, signs, files or deletes,
one at a time. A bulk call is already one request that lists every row, but
nothing is remembered from one request to the next (decisions 44 and 57, and
`.claude/rules/mcp.md` section 4: "No confirm once, apply to all. No remembered
consent"). The owner wants that to give: one yes can cover a batch, such as
twenty mails, or a stretch of work, such as one conversation with an agent.

This replaces a rule, so it starts with a new decision that amends 44 and 57
and rewrites that section. What the decision has to say:

- **What a yes covers.** A grant is offered on the request itself, beside
  Approve: this one only, the rest of this batch, or this conversation. It
  names the permission row (send, file and so on), a ceiling on the count, and
  what it is limited to (these recipients, this client, this project, this
  account). Anything outside it parks as it does now.
- **How it ends.** When the count is used up, after a set time, when Juno is
  locked or quit, when the client disconnects, and whenever the owner ends it
  from the Agent tab. It is never kept across a restart and never becomes a
  setting.
- **What it can never cover.** Proposed: signing, a permanent delete, mailbox
  rules, calendar subscriptions, and anything an automation runs. Sending and
  filing are what it is for. The owner picks the list.
- **Where it is enforced.** In the service, with the gate
  (`services/agent-actions.ts`, `services/agent-permissions.ts`), so IPC and
  MCP read the same grant. No tool makes, widens or renews one: that is a
  person in the window, as `agent.approve` is.
- **What the owner still sees.** Every action done under a grant is in the
  audit log with the grant it ran under, the Agent tab shows live grants with
  what is left of each and a button to end it, and a mail sent this way is in
  Sent like any other.
- **Wording.** The request says what the yes covers in plain words before it
  is given ("Send this and up to 19 more to clients of Noir koffiebar, for the
  next 30 minutes").

Then: the grant table or in-memory store (it does not outlive the run, so
likely memory, with the audit rows in the database), the gate, the Agent tab,
`host.test.ts` and the permission tests, the rules files, and release notes
that say plainly what changed about approvals.

### 2. Preview the hundred most used file types

A preview knows PDF, Word, PowerPoint, Excel and CSV, iWork, pictures (PNG,
JPEG, GIF, WebP, BMP, ICO, AVIF, SVG) and about fifty text and code types, XML
and TSV among them, shown as their source (`services/file-kind.ts`,
`services/file-preview.ts`). Everything else shows its Windows thumbnail or
nothing. First step: write the list of a hundred, by how often a small
business meets them, and sort each into one of these.

- **Already shown.** Nothing to do but the label and the icon.
- **Shown as text, and worth more.** TSV as a table like CSV. XML and JSON
  folded and coloured. Markdown drawn. An `.eml` or `.msg` as a message, with
  the mail sanitiser. `.ics` as its events and `.vcf` as its cards.
- **Needs a decoder.** HEIC, TIFF, PSD and the camera raw formats, decoded in
  the main process to a picture. Older `.xls` and `.ods`. EPUB.
- **Needs a viewer.** Audio and video (MP3, WAV, M4A, MP4, MOV, WebM) with
  the player Chromium has, which means a media source in the content policy
  for the preview address and nothing else. A ZIP, 7z or RAR as a list of
  what is inside, never unpacked to run. A font file as a specimen.
- **3D.** STL, OBJ, PLY, 3MF, glTF and GLB, with a viewer bundled in the
  renderer (the content policy allows no CDN) that turns and zooms the
  model. A compressed GLB needs a WebAssembly decoder, which the content
  policy refuses today, so either those are left out or the policy change is
  its own decision. FBX,
  STEP, IGES and the CAD formats have no small honest reader: say so in the
  preview and offer Open in its app. DXF can be drawn; DWG cannot.
- **Cannot be shown.** Say what the file is and offer Open in its app. No
  blank page.

Each kind that gets a preview also needs: its family in `file-kind.ts` with a
test, a media type in `shared/mime`, a label in `src/lib/file-type.ts`, an
icon from `scripts/make-file-icons.mjs`, a size limit, the skeleton while it
loads, Find where it has words, a drawing for an agent's `documents.view`
(decision 87), and a line in the smoke walk. Every new parser reads a file a
stranger sent: it runs with no network, never executes anything, and is
bounded in time and memory (`.claude/rules/security.md` section 4).

### 3. An attachment's preview without the column beside it

In Mail, an attachment's full preview has a column at its right for keeping
it in Documents: the client, the project, the link to the conversation, and
Add to project files (`features/mail/AttachmentSaveColumn.tsx`, placed by
`MessageView.tsx` through `FullPreview`'s `column`). The owner wants the
column gone and the same thing shown better. Nothing it does may be lost:
keeping the file, choosing where, linking the conversation, opening the
document it already is, and adding it to the project.

Draw it first. One direction to try: the preview takes the whole width, and
its header says where the file will be kept as one line ("Keep in Noir
koffiebar, Website") with Keep beside it and a small menu to change the
place, turning into "Kept in Noir koffiebar, open it" once it is. The same
header then serves a document's and a project file's preview, which have no
column today.

---

## A. Only you can do these

### A1. Your own real contracts

Document templates were removed (decision 82). A document made earlier from an
unreviewed template is still a specimen and cannot be signed: write your real
contracts in Word or as a page, keep them on the client's Documents tab or in
Files, and sign those. **Do not send a specimen to a client.** That is what the
banner is for.

- **Paste from Explorer has not been tried on this machine by hand.** Copy two
  files in Explorer and press Ctrl V in Files, then copy two documents in Juno
  and paste them into an Explorer folder. The list is read and written through
  PowerShell (decision 82); note it if either side takes only the first file.

### A2. Things that need a real account, client or program

Everything decided and buildable here is built. What is left needs your hands.

- **No real mail server has been used yet.** Reading and sending are proven
  against a mailbox and a transport held in memory, which never disagree with
  the RFCs. Expect the first real account to find something the fakes could not.
- **No other calendar has read a Juno .ics file yet.** Export a month, open
  it in Google Calendar or Outlook, and check the moved occurrence of a
  recurring event after the October change. Then import an Outlook export the
  other way; its Windows zone names are handled through the file's VTIMEZONE,
  which is tested against a hand-written one and not yet a real one.
- **Claude Desktop has not installed the extension yet.** Claude Code
  connects by address and works. Press Connect next to Claude Desktop under
  Settings > MCP > Connect a client, install, paste the token, and call a tool
  from a chat. Then close Juno, check the chat says Juno is not running, and
  open it again.
- **No client has been shown a picture or the single-copy result yet.**
  Version 1.4.4 sends a tool's result once, as text, and no longer as
  `structuredContent` too (decision 86), and it can send pictures (decision
  87). Both are tested against the SDK's own client and in the smoke run, and
  neither against Claude Desktop or Claude Code. Connect one, ask it to list
  clients and check the answer is read as before, then ask it to look at a
  scanned PDF on a client's Documents tab (`documents.view`) and at a photo
  attached to a mail, and write down whether it sees them and whether three
  pages in one call come through. If a reply is refused for its size, the
  ceiling is `PICTURE_LIMITS.maxBytes` in `services/agent-pictures.ts`.
- **The example styled mail has not been read in a real mail client yet.**
  Start a copy of it (Mail, Styled mail, the example, Use a copy), address it
  to yourself and send it. Put a real logo and a real
  photo address in first: the two at example.com will not load. Then open it in
  Gmail on a phone and in Outlook on Windows, and write down what each shows.
  Expect Gmail to show Arial for the heading, since it loads no web fonts, and
  no hover colour on the button; expect Outlook on Windows to stack the two
  columns, keep the comparison table side by side, and paint no gradient,
  shadow, rounded corner or transparent colour. Anything else is a finding.
- **No real Windows toast has been clicked yet.** Complete, Snooze and Review
  are tested in the service and the toast is built with those buttons, but a
  smoke run cannot press one. Leave one reminder due today and no others, wait
  for the summary (or clear `lastNotifiedOn` in settings.json), press Complete
  and Snooze a day on two of them, then make an agent request, wait a minute
  and press Review. Also lock Juno first and check the toast shows no names and
  has no buttons. Same page: the tray menu (Open, New note, Quit), the number
  on the taskbar button clearing with the last request, and the Ctrl+Alt+N
  shortcut from another program, including the message when another program
  already owns the combination. Settings > General > Notifications and tray.
- **No mailbox rule has run against a real server yet.** The rules (Settings >
  Mail accounts > an account) are proven against a mailbox held in memory. Use a
  spare account first, not your working one. Connect it and let the first sync
  finish, and check that none of the mail already there is touched. Write a rule
  for your own address that marks read, flags and moves to a folder, send
  yourself two messages, sync, and check the webmail shows the read mark, the
  flag and the move as well as Juno does, and that the history on the account
  page names the rule for each action. Write a rule whose folder you delete on
  the server, send one more message, and check the failure is listed once with
  its reason and not tried again at the next sync. Note which provider you used,
  and whether it answered the move with the new UID or only at the next sync.
- **No real contract or deck of yours has been previewed through Office yet**
  (decision 83). A hand-made `.docx` and `.pptx` went through Word in about
  seven seconds and PowerPoint in about five on this machine. Open one of your
  contracts and one of your decks from a Documents tab, note how long the first
  look takes and what differs from Word or PowerPoint, then open them again and
  check the second look is instant. Try one with a password too: it should
  fall back to the HTML or the picture within a few seconds, with no window.
- **Only one real Pages file has been read, and no Keynote or Numbers file.**
  The one Pages file in your documents reads well: its running text in order,
  then the answers typed into its tables. Add a Keynote deck and a Numbers workbook of
  yours and write down what their words miss or put in the wrong order.
- **The release itself.** `npm run smoke:packaged` and an installer on a clean
  machine, then the first published release, are yours to run.

### A3. Decisions that are yours

- **What the in-app assistant runs on (parked on purpose).** Phase 6 is built
  except its assistant panel. Everything it would drive is there: more than 200
  tools, the approval gate, briefings and automations. What it needs and nothing
  else does is a model, which means three answers. Which provider, and whether
  Juno ever talks to one at all (the app must open, sync and work with no key
  configured, so the panel is additive and absent by default). Where the key
  lives (`safeStorage`, like a mail password, decision 6, never `.env` or the
  build). What it may do unattended (nothing changes about the gate). Until then
  an external agent does the same work, connected under Settings > MCP.
- **itsme and eID signing.** A digital signature uses a .p12 or .pfx
  certificate imported under Settings > Documents > Digital signature. itsme
  needs an agreement and client credentials, and the eID key never leaves the
  card, so it needs a card reader driver and a native module. Needs an itsme or
  signing-provider agreement, or a decision to take on eID through PKCS#11
  (decision 38).
- **A trusted timestamp and a trust list for digital signatures.** The
  certificate is checked for a key, a validity period and its intended use. It is
  not checked against a trust list, and no timestamp authority is used, so a
  signature does not carry a trusted time and cannot be verified after the
  certificate expires. A timestamp authority is an outside service you would pick
  (and may pay for), and a trust list is a choice of which authorities to believe.
- **The mascot.** Parked. Two attempts were rejected: a hand-drawn set
  (`brand/mascot`, delete it) and ten free CC0 outline candidates from
  Openclipart (`brand/mascot-candidates`, contact sheet in `preview.html`,
  licences in `SOURCES.md`), none of which was liked. Nothing is chosen, and
  the design still uses the stand-in mark. The next attempt needs a different
  source or a commissioned drawing, and you pick the direction and the artwork.
  Once chosen: files in `brand/mascot/` with `SOURCES.md` and the licence text,
  `brand/BRAND.md` and `brand/logo/` updated, `npm run icons`, poses in
  `components/EmptyState.tsx`, `components/LoadingScreen.tsx` and
  `components/LockScreen.tsx`, and the splash and setup windows drawn with it.
  No raster in the renderer bundle, no text inside the SVGs, animation only for
  loading with `prefers-reduced-motion` honoured (already global).

### A4. Work in the Figma file

The file is read only from the code side. These are yours to draw or tidy.

- **Draw** the Sign flow (place the stamp,
  sign digitally, the audit page), the Notes empty state (the screen uses the
  shared empty state until it is drawn), and a home for automations (they are
  the Agent screen's third tab until then).
- **Place the mascot** in the logo frames, the splash, setup, lock and every
  empty state, once one is chosen.
- **Settle the title bar height.** The Title Bar component, the main window
  frames and the Settings frames draw 40px, and the Setup frames draw 44. The
  app draws 40 everywhere, so only Setup differs. Pick one and the other side
  follows.
- **Small overflows left in components,** all a few pixels: Stat Card (91 tall
  in an 88px slot), Notice (45 in 40), Suggestion Bar (59 in 56), Toggle (43 in
  40), Setting Row (64 in 56), Request Card (183 in 160). Make them hug.
- **Component upkeep.** Re-stack the Components page sections with an 80px gap
  and check for overlaps, since the Settings rebuild added sets (Settings Nav
  Row, Settings Search, Editor Tool, Block Menu, Block Menu Row).
- **Frame names** in the Settings row are the old page names (`Your business`,
  `Documents`, `MCP`, `Agent`). Rename them to the page each now shows (Your
  details, Signature image, What an agent can do, Permissions).

---

## B. What code could still do

Nothing here needs a decision, only time.

- **Keeping a mail as a document has no place in the window.** An agent can
  (`documents.import_message`, decision 88) and a person cannot: the reader's
  "..." and the list's right-click menu have no "Keep as document". The
  service is `mail-document.keepMessage` and takes a message id, where the
  mail menu is asked about a thread, so the item also needs the message in
  view passed along (`services/menu-registry.ts`, the `mail` kind), an IPC
  channel, and the place question for a conversation filed under nothing
  (`AttachmentPlacePage`). Draw the menu item first.
- **Forward in the composer carries no attachments.** The window's Forward
  starts from `replySeed`, which is text. `mail-outbox-files.forward` makes
  the draft with the original's files on it and is what an agent calls
  (`mail.forward`); pointing the Forward button at it changes what Forward
  does for a person, so it waits for a yes.
- **`documents.list` has no page.** It returns every document of the client,
  the project or the whole business, without bodies since 1.4.4. A limit in
  the service would also cut the window's list, which reads all of them, so
  it needs the page-by-page helper the clients and notes lists have
  (`src/lib/list-all-*.ts`) first.
- **A scan read through wasm is drawn without it.** The window that draws a
  PDF page for an agent loads pdf.js with no fonts and no decoders beside it,
  as the viewer in the app does, so a page whose pictures are JPEG 2000 may
  come out blank where they are. No real scan has been tried.
- **A page cannot be duplicated or copied yet.** Its pictures live in a folder
  named after the page (decision 68), so a copy would need its own folder and
  its blocks pointed at it. The service refuses with a sentence until then.
- **Word that hangs is stopped, and its process can stay.** A conversion that
  passes the minute stops the script, but Word was started by COM, not by the
  script, so a Word stuck on a dialog keeps running hidden until it is ended
  in Task Manager. Recording its process id at start would let Juno end it.
- **An iWork file's words come in the order the file keeps them** (decision
  83). Pages keeps its running text in order; a deck's slide order, where a
  Pages table sits in the text, and a workbook's cells as a grid live in
  messages that differ by app and version. Reading those would put the
  answers of a Pages form under their questions, the slides in order, and a
  Numbers sheet in the table preview. Keynote's slide thumbnails (`Data/st-*`)
  could then be shown in order too. Each needs real files of each app to
  check against.
- **Find does not reach into Word shown as HTML.** That page runs in a frame
  with an empty sandbox, which no script reaches by design (decision 20).
  With Word installed the file is a PDF and Find works; without it, Find
  would need the text sent beside the page.
- **A variable on the canvas is typed as braces, not placed as a chip.** In a
  styled mail `{{first_name}}` and the other four are filled in when the
  message is sent, as in a plain mail (decision 85), but the canvas shows the
  braces where the composer shows a chip, and has no menu to insert one. The
  frame of the styled mail editor draws chips. Drawing them means the text
  being edited in place (`canvas/InlineText.tsx`) and the text at rest both
  rendering a token as a chip, and a button over the canvas that inserts one
  at the caret.
- **One element is copied at a time on the canvas.** The selection is one
  element with everything in it, so a whole design cannot be selected and
  pasted into another styled mail; starting that mail as a copy is the way.
  Selecting several top-level elements would need the selection to become a
  list in the canvas, the layers and the design panel.
- **Dragging a document onto another record's Documents tab moves nothing.**
  Drop it on Clients or Projects in the rail instead (decision 90), or use
  Move to. A drop of Juno's own drag on a Documents tab is let go of; taking
  it as a move there would need the tab to tell its own drag from one started
  on another tab.
- **The list beside the rail cannot be searched while dragging.** Nothing can
  be typed during a drag, so it shows every client or project, the ones
  touched last first, and scrolls when the pointer rests at its edge. With
  hundreds of them, Move to (Ctrl Shift M) is quicker.

---

## C. Not tasks

Written down so nobody builds them by accident.

- **Nothing files mail on its own except the owner's mailbox rules**
  (decision 64). An agent or an automation still cannot: filing is
  side-effectful, so it is excluded from anything unattended by the same rule
  that keeps sending out of an automation, and an agent can only ask for a rule
  through the approval gate.
- **No OCR for scans.** A PDF with no text layer cannot be matched to a
  document, only imported. OCR needs a large engine and language data shipped
  in the app, which is a decision about installer size and not a missing piece.
  An agent can look at the pages (`documents.view`, decision 87) and read them
  itself; Juno still stores no words for them.
- **No tool hands an agent a file's bytes, and none loads a remote picture.**
  What it gets is words, or a drawing of the file (decision 87). A "download
  attachment" tool or a "load images" argument would undo the bounds that
  decision sets.
- **No bulk `documents.link`.** It would be `documents.move_many` without the
  check that a title is unique in a place (decision 86).
- **An automation cannot pass one step's result to the next.** Anything that
  needs the output of a previous step is a job for an agent, which can read and
  then decide, rather than for a recording.
- **The branch `wip/mail-phrases` is a reference only.** Its model of greetings
  differs from the intros and outros that were built (decision 55) and it is not
  to be merged.
- **A picture cannot be added to a page by an agent.** Only a person picks a
  file (decision 68).

### Where the app differs from the frames on purpose

Each of these was compared with its frame and kept, for the reason given.

- **Settings, setup, splash and lock.** The `Signature image` frame draws a
  switch for "Keep every version"; the app says every version is kept and has no
  control, since turning it off would delete history (decision 69). The Mail
  step of setup draws three fields and an Add account button; the app opens the
  account form in Settings instead, because an account needs SMTP and a
  connection test. The Security frame draws Lock, Backup and Agent log on one
  page under a nav that lists two; the app puts the agent log and Recent on the
  Backup page. The Help and about frame draws no About card, and the app keeps
  it (version and database path). Mail accounts rows keep Pause, Edit and Remove
  beside the status badge, which the frame omits.
- **Documents, Files, Agent and Notes.** The viewer frame draws a pencil in
  the title bar for a document made from a template, which has no edit (a new
  version is the way), a viewer bar 125px tall (the app keeps 48) and the
  details as plain text (the app keeps the status, client and project as
  fields, and the source and timeline under them). The Files frame's menu draws
  Open in the default app under Open; the app leaves it out, because Open
  already opens a file in its own app, and keeps Copy to, Move to, Convert,
  Sign, Download and Send under Rename. The mail editor frame draws a reduced layers and design panel, where the
  editor has breakpoints, spacing, typography and a code view. The Notes list
  frame says "Previous 7 days" where the app uses the shared day split.
- **Mail.** The styled mail editor keeps its toolbar over the foot of the
  canvas, its breakpoints and its code view, none of which the frame draws,
  and shows a variable as braces where the frame draws a chip (section B).
  The composer toolbar has an emoji button the frame does not draw.
  The intros and outros page keeps a second help line about a variable with no
  value, which the frame leaves out. The reader draws a message on a white sheet
  in dark, because the sanitised document carries its own colours
  (`mail-sanitise.ts`); the frame has no dark reading screen.
