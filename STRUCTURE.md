# Structure

A map of the repository: what is built, where each piece lives, and which file
to open for a given change. Read this and [TODO.md](TODO.md) before starting
work.

Juno is a working Electron desktop app. It builds, packages, installs and runs.

```bash
npm install
npm run dev
```

---

## What is built

| | |
| --- | --- |
| **Shell** | Five modes in the title bar, Mail, Calendar, Clients, Projects and Files (decision 92, `app/ModeSwitcher.tsx`): all five always on show (decision 107), the one on show as a white pill, labels from 1280px, Ctrl or Cmd 1 to 5, and the last one used on launch. Search, the bell, New and a record's "..." at the right of the title bar (`app/TitleBar.tsx`). A 30px status bar along the foot (`app/StatusBar.tsx`): Settings, whether mail is online with every account in its panel (`app/AccountsStatus.tsx`, `app/account-health.ts`), the timer (`app/TimerStatus.tsx`, decision 56), the agent and a waiting update (`app/UpdateStatus.tsx`), each opening its panel upward. The window's width decides how much is drawn (`lib/use-window-width.ts`). Overview was removed; `briefing.overview` stays for an agent |
| **Reminders** | Grouped by bucket, recurring, snooze and complete, one daily notification. One that exists is edited in a popup over the screen that asked (`reminder-editor.ts`, `ReminderEditorHost.tsx`, decision 107). Reached from the bell in the title bar and from Calendar. The next VAT return has one, made by `services/vat-reminders.ts` from a setting; Files lists what never went to the accountant, and a mobile number has a WhatsApp link (`shared/whatsapp.ts`, decision 115) |
| **Clients** | Clients, contacts and projects, with search and undo. A client has a language (`nl`, `nl-je`, `fr`, `en`, decision 67). The list has a status switch, a search and a funnel over it (`StatusSwitch.tsx`, `ClientFilters.tsx`), and one click opens a client. A record has a flat header with Send mail, Log call and New project, and pill tabs: Activity (the timeline, drawn as a line with a node per entry), Projects, Documents and Mail from `ClientMail.tsx`. Its details, contacts, notes, open work and dates stand in a column beside every tab from 1280px and are a Details tab below that. The status changes from the button beside the name |
| **Projects** | A piece of work. Cards, rows or a dense list; a project need not belong to a client, and one click opens it. A record opens on a flat header (name, status, client and due date, and an Add menu), with its "..." in the title bar, over five tabs (`features/projects/`): Activity (its own text saved as typed, a Details column, links, start commands and then its timeline, `services/project-timeline.ts`), Documents (its documents, and its own files under them), Mail (the conversations filed under it, linked from a picker or from the reader), Time (entries and one app-wide timer, `services/time-entries.ts`, shown in the status bar by `app/TimerStatus.tsx`, decision 56) and Calendar (its dates and reminders). What a client still owes is noted under Activity (`features/projects/AmountsDue.tsx`, `services/amounts-due.ts`, decision 116), with a Dutch reminder drafted from it, and the late ones are under the bell. Archive sets an Archived status. The "..." and Add buttons are `components/ActionMenu.tsx`, which opens the same native menus as a right click |
| **Notes** | Removed as a place (decision 91). Every note was written again as a page on launch (`services/notes-to-pages.ts`), on its client's or project's Documents tab or in Files |
| **Files** | A mode (decisions 82 and 92, `features/files/FilesScreen.tsx`): the owner's own documents, kept under no client and no project. It is the Documents tab below with no record, with Files as its heading, a search that unfolds in the bar over the list, and New (a page) and Add files in the title bar keeping what they make there (`documents.listUnfiled`) |
| **Documents** | On a client's and a project's Documents tab (decision 81, `features/documents/DocumentsPanel.tsx`), and in Files for the owner's own, and there are no folders. A bar with the heading and a count ("3 of 7 selected" while anything is selected), the view switch (a dense list or tiles with pictures, remembered in `explorer-prefs.ts`), New (a page, or an existing document brought here) and Add files; under it, with no card around it, Name, Type, Size, Modified and Status (a document with more than one version says so beside its name, decision 107), and Project on a client's tab, which lists its projects' documents too (`ExplorerView.tsx`). A project's own files sit under its documents as Project files. A click selects, and a double click, Space or Enter open the full preview over the content area (`DocumentDetail.tsx` in `components/FullPreview.tsx`, Previous and Next through the list, the details column can be put away, decision 107), and closing it comes back to the tab; its own app is reached from the preview's header and the right-click menu only (decision 97). Ctrl and Shift select (`lib/list-selection.ts`), and so does a rectangle dragged over empty space (`lib/band-select.ts`), and the list keys are `lib/list-keys.ts`: Space, Enter, F2, Delete, Ctrl A, D, C, X and V, on the rows and on the list's empty space. Copy and paste go through the system clipboard, read in the main process (`services/clipboard.ts`, the Windows side in `services/clipboard-system.ts`, decision 82): documents copied here paste as copies, and files from Explorer, a picture or text go through Add files. Files dropped on the tab or chosen with Add files are kept for that record, and one that looks like a document already kept is shown beside it first (`AddFilesFlow.tsx`), with what differs word by word when both have words (`services/document-compare.ts` over `services/text-diff.ts`, `TextDiffView.tsx`, and `documents.compare` for an agent). Copy to and Move to pick Files, a client or a project (`RecordPickerDialog.tsx`, `place-options.ts`), and Duplicate, Copy to and a paste copy a page with its own files of its pictures, whole or not at all (`copyPage` in `services/pages.ts`, decision 104). A document with a file is dragged as the platform's drag of a copy of its newest file named by its title (`services/document-drag.ts`, `lib/document-drag.ts`), so it lands on the desktop, in Explorer or another app, attaches when let go of on the composer, and moves when let go of on a client or project in the list the modes open while it is dragged (decisions 90 and 92, `app/ModeSwitcher.tsx`, `app/DropFlyout.tsx`, `app/rail-drop.ts`); the right-click menu is the platform's (`file` kind, with a `several` context for a selection, decision 82). Signing, sending and a page take the record's screen (`DocumentTakeover.tsx`), and a document asked for from another screen is previewed over it (`DocumentCover.tsx`, `lib/return-to.ts`). A mail attachment and a project's file preview in the same frame (`components/FileQuickLook.tsx`), and an attachment is kept from its header: Keep in the place it will go, a menu to change it, link the conversation or add it to the project's files instead, and Keep, which turns into where it was kept and Open document (`features/mail/AttachmentKeep.tsx`). A document keeps every file it has been as a version, opens as the newest, and recognises an incoming file that is one of its versions by its text. Signed by opening the PDF with the stamp on it, placing it (on a page turned by a quarter turn too, `visibleFrame` in `services/pdf-sign.ts`) and pressing Sign, or Sign digitally with the owner's own certificate. The signing details go in a `.cert.pdf` beside the signed file, opened from the version list, so the signed PDF gains no page. A page is a document too (decision 62, `services/pages.ts`, `features/documents/PageView.tsx`): blocks of text, headings, checklists and tables written in place, saved as typed, with a slash menu, a format toolbar (marks, lists, a link and a picture) and Ctrl F, which reaches table cells too. A link opens only after `safeLinkHref` (https or mailto), and a picture is a file in the page's own folder, kept by `services/page-images.ts` and shown over `app://asset/page/` (decision 68). A document is kept under a client, a project, both or neither (decisions 48, 81 and 82), and a Documents tab adds one from an import, a page, a paste, or a search over the documents that already exist. Document templates were removed (decision 82): their rows are soft deleted by migration 0036, and a document made from one is an ordinary document that prints its stored body. A preview shows a PDF in the viewer and anything else by its kind (`components/FilePreviewView.tsx`), with where it is kept in the header (In, and the place, which moves it: `features/documents/PlacePicker.tsx` and `PlaceMenu.tsx`) and the details, a version picker and a timeline in the column on the right. Looking at an older version and then emailing, downloading or signing asks first, in a native dialog. **Behind the screen (decisions 75 to 77):** any file is a document, and a version records its name, media type and size (`documents.pdf_path` is the newest version's path whatever its type). An incoming file is matched by its bytes, its words (PDF through pdf.js, Word through Mammoth, `.xlsx` through ExcelJS, CSV and text; `services/file-text.ts`) or its name, each candidate with its reason. Mammoth, ExcelJS, the CSV reader, pdf.js and the word comparison (`services/text-diff.ts`) run in a worker thread, never on the main process (`workers/file-worker.ts`, jobs in `services/file-jobs.ts`, started lazily, reused and given thirty seconds a job by `services/file-reader.ts`); the size and ZIP checks stay in the main process, and tests start the worker from the sources through `workers/file-worker-fixtures.ts`. Moving, duplicating, copying and renaming are `services/document-organise.ts`, and where a document is kept is `services/document-place.ts` over the owner rule; `document_folders` is kept, its rows soft deleted by migration 0035, and nothing reads it. Every file has a preview made in the main process (`services/file-preview.ts`): a PDF as bytes, a picture, an SVG, a Word file as sanitised HTML from `app://preview/<token>` with its own policy, a spreadsheet as cells, text as text, an iWork file as its own picture followed by its words (`services/iwork-read.ts`, read in the file worker), Markdown drawn by the window (`components/MarkdownPreview.tsx`), a saved message, a calendar file, contact cards and a font as pages made in the main process (`services/file-pages.ts`, `services/vcard.ts`, `services/calendar-preview.ts`), which an agent's `documents.view` draws too (decision 87), an OpenDocument spreadsheet as cells (`services/ods-read.ts`), a TIFF, a Photoshop file, a HEIC photo and a camera raw file as a picture decoded in the file worker (`services/picture-decode.ts` over `tiff-read.ts`, `psd-read.ts`, `heic-read.ts`, `raw-preview.ts` and `png-write.ts`), an older `.xls` as cells and an Outlook `.msg` as a message (both over `services/cfb-read.ts`, then `xls-read.ts` and `msg-read.ts`), an EPUB as one page of its chapters (`services/epub-read.ts`), a Kindle `.mobi` or `.azw` the same way (`services/mobi-read.ts`), a ZIP, 7-Zip, RAR, TAR, GZip, bzip2 or xz as the list of what it holds (`services/archive-list.ts`, the others read in the file worker by `services/archive-read.ts`, bzip2 and xz over `services/bzip2-decode.ts`, `services/xz-decode.ts` and `services/lzma-decode.ts`), JSON and XML as lines that fold (`shared/data-tree.ts`, `components/DataTreeView.tsx`), a 3D model to turn (`services/model-read.ts` in the file worker, `components/ModelPreview.tsx` over `lib/model-painter.ts`) and a DXF as its lines (`services/dxf-read.ts`, `components/DrawingPreview.tsx`), both drawn for an agent by `services/model-picture.ts` and `drawing-svg.ts` (decision 101), audio and video in the player (`components/MediaPreview.tsx`, byte ranges in `main/byte-range.ts`), and anything else the thumbnail Windows draws or a sentence naming what the file is (decision 95, the list in `docs/file-types.md`). When Word or PowerPoint is installed, a Word file or a deck is previewed as the PDF its program makes of a copy (`services/office-preview.ts`), kept in `preview-cache` in the data folder by version id or hash (`services/preview-cache.ts`, decision 83); a tile never starts either program. The preview is a viewer (decision 83): every kind zooms (`lib/preview-zoom.ts`, `lib/use-preview-zoom.ts`, `components/ZoomControls.tsx`), a PDF's text is laid over its page with pdf.js so it is selected and found (`components/PdfPageView.tsx`, `components/PreviewFind.tsx`), a picture pans and copies as a picture through the main process (`components/ImagePreview.tsx`, `documents.clipboard.copyPicture`), and a sheet's cells are selected and copied as tab-separated text (`lib/cell-selection.ts`). Opening a document in its app opens a working copy under `.working/` in the documents folder, and an edit saved there becomes a version when the window gains focus or the document is read (`services/document-working.ts`, `document_working_copies`); a signed or older version opens read only. Convert to PDF goes through Word when it is installed (`services/word-convert.ts`, which drives PowerPoint for a deck the same way, from a copy with a name of its own; when a run fails, takes too long or is cut off by a quit, the program it started is ended only if `services/office-process.ts` can prove it is Juno's and holds nobody's document, decision 105) and through Juno otherwise (`services/document-convert.ts`), and signing refuses a newest version that is not a PDF. The preview's header holds Open in its app and Convert to PDF as icon buttons, and Sign is in its "..." menu |
| **Mail** | Its folders are a sidebar on the page colour beside the sheet, a group for all accounts and one per account, shown and hidden by the button before the modes (`TitleBarSlot` side `lead`) and closed by a swipe to the left (`lib/use-swipe.ts`), folded away below 1280px until asked for. A folder is named in the list (`FolderNameField.tsx`), a double click on an account's heading syncs it, and a conversation is swiped to the left, or double clicked, onto Archive, Flag and Trash, and swiped all the way to trash it (`lib/use-swipe-reveal.ts`, decision 93). Beside an open message the whole conversation stands as a graph, newest first (`ConversationPanel.tsx`), brought in by a swipe to the left over the mail or its button and pushed out by one to the right (decision 102). All, Unread and Flagged switch the list. New asks for a plain message or a styled mail; Styled mail opens a column on the right that lists what a new styled mail can start from (`StyledMailPane.tsx`, `services/mail-styled.ts`, decision 85): earlier styled mails and the saved designs, as cards, with "Use a copy" and "New, empty". A styled mail is a draft with a canvas (`mail_outbox.layout_json`), marked Styled in Drafts and Outbox, and opens in the canvas editor instead of the composer. IMAP accounts pulled into SQLite. Threads, a sandboxed reader, search, client linking. The composer opens in the pane beside the folders, with the page title empty, as the design draws it. The composer attaches any document, searched, and any file from this computer by picker or drop; those are sent and not kept unless ticked: a PDF becomes a document, anything else a file of the message's project (decisions 49 and 50). A conversation can be filed under a project from the reader, which lists it on the project and lets its attachments go into the project's files. An attachment saves to the conversation's project, or its client, in one click from its chip, its right-click menu (the `attachment` kind) or Save all, each checked like a drop (the same bytes skipped, a likely version compared first); one already kept by its bytes shows In documents and opens that document; a conversation filed under nothing asks where, starting from the project its mail suggests, and can be filed there in the same step (`services/document-mail.ts`, `features/mail/AttachmentPlacePage.tsx`, decision 79). A mail itself is kept as a PDF with Keep as document, in the reader's "..." and the list's right-click menu: the one message in view, or the one the row stands for, straight to the conversation's place or after the same question, where Files is an answer too (`features/mail/use-keep-mail.ts`, `KeepMailPage.tsx`, `services/mail-document.ts`, decision 103). Filing that reaches the server, and an outbox that sends over SMTP behind a confirmation gate. Each mailbox has rules written by the owner on its account page in settings (`services/mail-rules.ts`, `src/features/settings/mail-account/`, decision 64): tests on the sender, recipients, subject, client and attachments, and actions that mark read, flag, link, move, trash or archive, checked top to bottom on new inbox mail after each sync, once per message, with a history row for every action. Two buttons at the start of the composer toolbar add an intro and an outro (`mail_blocks`, `services/mail-blocks.ts`, `src/features/mail/blocks/`): a rule per block picks one for a new message, its variables sit in the composer as chips and take their values when the message is sent, and a variable with no value stops the send (`shared/mail-variables.ts`, decision 66), the one higher in the list wins, and a right click opens Settings, Mail, Intros and outros over the message, which reads the blocks again when the window closes (decision 99). Enter in the composer follows the line spacing under Settings, Mail, Writing: Spaced puts an empty line between paragraphs, Close goes to the next line, and Shift and Enter is always the next line. Words are spell checked while a message is written, in Dutch or English as the message reads, offline with the dictionaries in `build/dictionaries/`, and a right click on an underlined word offers corrections and Add to dictionary (`main/spelling.ts`, `features/mail/use-spelling.ts`, `lib/spelling.ts`, decision 100). Reading: a link in a message shows its real address in a popover (the frame reports it, `LinkPopover`), Ctrl F finds in the open message (`components/FindBar.tsx`, the frame does the searching), and calendar, project and reminder suggestions sit under the header (a project named in the words is offered as a link of the conversation to it, and a request by a day or a promise to follow up as a reminder, decision 70; `services/suggestions.ts`, answers in `mail_suggestion_states`, switches in settings.json). Sending an agent's draft yourself closes its request (`agent-actions.closeForSentDraft`). A message that has not gone out is edited or deleted, never cancelled: Edit takes a waiting, queued or failed one back to a draft first (`mail-outbox.returnToDraft`, decision 78). Drafts and Outbox rows select together with the conversations, in one order (`thread-entries.ts`, `OutboxRow.tsx`), and a conversation dragged onto Clients or Projects in the rail is filed from the list that opens beside it (decision 90). Each account has a sender name, a plain-text signature put under new mail (`shared/signature.ts`) and a picture kept on this machine (`services/mail-account-pictures.ts`), and its stored password is replaced from its settings page, which also links to the provider's own (decision 114). With Show a logo switched on under Writing (off by default), a company's favicon stands beside its mail and its client (`services/sender-logos.ts`, `shared/mail-domains.ts`, `lib/use-sender-logos.ts`, served as `app://asset/logo/`, decision 119). A conversation can be snoozed from its menus and comes back on time or on new mail (`services/mail-snooze.ts`, the Snoozed view), a sent message can ask for a reminder when nobody answers (`services/mail-watches.ts`), and Send later keeps a queued message until its time (`features/mail/SendButton.tsx`), all local and decision 117; one clock runs the first two (`services/mail-followups.ts`). |
| **Calendar** | The month heading, previous, Today, next and the view switch live in the title bar (`TitleBarSlot` left), New reminder, import, export and the layers behind its "...". Events and recurring series with an IANA zone each, month, week and agenda views, drag to move and resize, .ics in and out. An event has a meeting link with Join, and guests who are invited by an ordinary mail with a calendar part whose answers are read by mail sync (`services/calendar-invitations.ts`, `services/calendar-meeting.ts`, decision 112). Reminders and project deadlines on the grid can be edited, completed, deleted and dragged too. A client or a project lists its own dates and reminders (`ScheduleSection`) and can add them from there. Calendar subscriptions (decision 74, `services/calendar-subscriptions.ts`, `features/settings/calendar-subscriptions/`) are read from an https address on a schedule and drawn read only in their colour; each can be hidden from the "..." menu, and their address is kept like a password. A connected calendar account syncs both ways over CalDAV (decision 118): accounts and calendars in `services/calendar-accounts.ts`, the sync in `caldav-sync.ts` over `caldav-client.ts`, `caldav-xml.ts` and `caldav-ics.ts`, the rows in `calendar-remote.ts`, and Settings, Mail, Accounts in `features/settings/calendar-accounts/`. Its events are ordinary rows of `calendar_events` with the calendar, address and etag beside them, and one Juno cannot keep whole is read only |
| **Agent** | An MCP server on a localhost URL that a client is let into with a code, each tool in one of five permission rows (read, change, drafts, send and file, delete) whose level is set under Settings > MCP > Permissions: Off refuses, Ask first parks for approval, Allow runs, and send, sign, file and delete can never be Allow (decision 57, `services/agent-permissions.ts`). The owner's instructions are handed to a client when it connects. Requests, Log and Automations are its three tabs (decision 58). A request is one sentence from `services/agent-summary.ts`, and an answered one stays as a card, with View mail where the mail still exists. The log records reads as well as changes (decision 68), purging reads after thirty days and everything else after six months. Automations, briefings across every domain. A result goes to a client once, as compact JSON in a text block, and a list row has no body (decision 86, `mcp/http-server.ts`, held by `mcp/tool-budget.test.ts`). A read comes whole where that saves calls: a conversation with its bodies (`mail.threads.get_full`), a client or a project with what belongs to it (`services/client-profile.ts`, `services/project-profile.ts`), several bodies or files at once. A client's details change in one call and are removed in another (`clients.update_details`, `clients.remove_details`), several documents move or are removed together, and a received file goes onto a draft or out again with a forward (`services/mail-outbox-files.ts`). An agent looks at a picture or a PDF page as a drawing of it, scaled down and never the file (`documents.view`, `services/agent-pictures.ts`, drawn in the hidden window of `services/picture-raster.ts`, decision 87), and keeps a whole mail as a PDF document (`documents.import_message`, `services/mail-document.ts`, decision 88). One yes can cover more than one request (decision 96): beside Approve a person chooses this one only, this and the rest of the batch, or anything like it in this conversation, and a grant made that way is kept in memory (`services/agent-grants.ts`, limits read by `services/agent-grant-limits.ts`, the never-list in `shared/agent-grants.ts`) with a ceiling, a time, a limit and the one client that asked. It ends on a count, a clock, a lock, a quit, a client taken out and the owner, never covers a signature, a delete, a mailbox rule, a calendar subscription or an automation, and has IPC channels (`agent.actions.grantOptions`, `agent.grants.list`, `agent.grants.end`) and no tool. An agent fills the `{{name}}` places of a Word file into a new version (`services/document-fill.ts`), adds a version from text or base64, and replaces text in a page (`pages.replaceText`). It cannot sign: `documents.suggest_signature` parks a request whose button, Open to sign, takes the owner to the signing page, and approving it signs nothing (`services/signature-suggestions.ts`) |
| **Styled mail** | A mail laid out on a canvas that is a tree of tagged elements (containers of eight tags that nest, columns tables, text of any tag, pictures and dividers) in a Figma-shaped editor (`features/templates/StyledMailEditor.tsx`, docs/editors.md section 2): layers on the left, To, Subject, the paperclip, Delete and Send over a pannable sheet, a design panel on the right with fills, strokes, effects, actions (a link on click, a fill, colour, underline or opacity on hover), typography and linked fonts, Figma's resizing, colour picker and keyboard with undo, breakpoints sent as media queries, a floating toolbar of five groups, each with a menu and a key for every element (the button is a text with a link, in the Text menu), text edited in place, the five variables drawn as chips over the token that is stored, put in by the Variable button beside the zoom (`canvas/variable-chips.ts`, `chip-editing.ts`, `VariableMenu.tsx`, decision 106), and any element convertible to its own HTML and CSS. A canvas is sent with nothing around it. Compiled to the HTML a message is made of, with an editable code view back into it. It saves itself to Drafts as it is written and is never a reply. The mail templates of earlier versions are saved designs: nothing edits one, a copy has each value it asked for written out as its starting value or its label, and a first install is given one example. There are no document templates (decision 82) |
| **Shortcuts and search** | One palette (Ctrl or Cmd K, the search icon in the title bar) goes to a screen, starts a new record, or finds a client, project, document or conversation by name, and Recent hangs under it (Ctrl or Cmd E). Ctrl or Cmd 1 to 5 go to the modes and 6 to the agent, Ctrl or Cmd N starts a new record in the mode in view, Alt Left backs out of a record, Ctrl or Cmd slash shows the sheet. The title bar holds the modes at the left, then the way back and the record's name, and at the right the screen's own controls, search, the bell, New and a record's "..." (`TitleBarSlot` sides `lead`, `left`, `right` and `overflow`); the modes, a segmented control and a row of tabs are rails that step on a swipe and take a dragged pill (`lib/use-rail.ts`, `lib/rail.ts`, decision 93); a list's search is in the bar over the list (`components/ListSearch.tsx`). The lock is a palette command and Ctrl or Cmd Shift L. Right-click menus are the platform's and carry icons the renderer draws and hands over (`lib/menu-icons.tsx`, decision 59). Pages fill the window, and what arrives is animated (`styling.md` sections 5d to 5f) |
| **Settings** | An 888 by 664 window (decision 69). Theme, lock (one switch), reference data, owner profile, accounting link, a Mail group of three pages (decision 99): Accounts (added from a provider tile or an address, signed in with a password, an app password with a guide, or Microsoft in the browser, and saved only once receiving and sending both work; `features/settings/add-account/`, `shared/mail-providers.ts`, decision 73), Writing (the line spacing, `features/settings/WritingSection.tsx`, and spelling with the added words, `SpellingSection.tsx`) and Intros and outros (`features/settings/blocks/`), a documents folder and the signature image, release notes for every version (`build/release-notes.md`, decision 71, shown again for an incoming update under Updates), backup with the agent log purge and the Recent list, what an agent can do (kind and calls), and a search over all of it (`features/settings/search.ts`: add an entry with keywords for any new section, and list its anchor on a page in `pages.ts`) |

**Not built:** the in-app assistant panel, which needs a decision about which
model and where its key lives. An external agent pointed at the Agent screen
drives the same surface today.

**Built but not yet met a real server:** reading and sending mail. Both are
proven against a mailbox and a transport held in memory, which are exactly the
kind of servers that never disagree with the RFCs. Expect the first real
account to find something the fakes could not.

## The shape

Four layers, one job each. This is the rule the rest of the project is built
on, and [.claude/rules/architecture.md](.claude/rules/architecture.md) is the
long version.

| Layer | Lives in | Job |
| --- | --- | --- |
| Renderer | `src/` | React screens and view state. Never touches SQLite, `fs` or IMAP |
| Preload | `electron/preload.ts` | A fixed list of named channels, no logic |
| Adapters | `electron/main/ipc/`, `electron/main/mcp/` | Unwrap arguments, call one service, return the result |
| Services | `electron/main/services/` | Every capability, implemented exactly once |

**The services layer is the API.** A capability is written once and both the
window and an agent get it. A feature an agent cannot drive is not finished,
and writing one twice is a bug in the design.

## Repository layout

```
STRUCTURE.md            This file
TODO.md                 What is deliberately not done, and what unblocks each
CLAUDE.md               Loaded automatically. The rules index, key rules inline
docs/
  decisions.md          Locked technical decisions and the reason for each
  editors.md            How the note and styled mail editors are specified
  templates.md          Saved designs, what a styled mail fills in, and what a specimen is
brand/
  BRAND.md              Name, values, voice, colour and logo rules
  tokens.css            The design tokens. The source of truth for every value
  preview.html          The kit rendered in both themes. Open it in a browser
  logo/                 Mark, wordmark, application icon, favicon
.claude/
  rules/                How to write code here, one file per topic (8 files)
  skills/               Step-by-step workflows for recurring tasks (6 skills)
electron/
  main.ts               Entry point. The boot order is commented and matters
  preload.ts            The contextBridge surface, and the whole of it
  main/db/              Schema, 38 migrations, the node:sqlite shim
  main/services/        All business logic. The API
  main/ipc/             Thin adapters over services, behind the lock guard
  main/mcp/             Thin adapters over the same services, for agents
  main/windows/         Main, settings, new-record, update, splash, the shared chrome, and `context-menu.ts` (the native right-click menu)
  main/workers/         `file-worker.ts`, the worker thread that parses Word files, workbooks, CSV and PDF text off the main process
  main/tray.ts, notifications.ts, background.ts  The Windows half of the desktop: tray icon, taskbar badge, global shortcut, toasts (decision 63). Rules are in `services/desktop.ts` and `services/notifications.ts`
  main/vault.ts         safeStorage read and write, keyed by account id
  shared/               The contract both processes typecheck against
src/
  app/                  Shell: the modes, title bar and status bar
  features/             One folder per screen or family (14 of them, including `files/`, `new-record/` and `onboarding/`, which holds the walkthrough)
  components/           Dialog, FormPage, SidePanel, Button, Field, Toast, Checkbox, Tabs, Segmented, Notice, CountBadge, BulkBar
  lib/                  Renderer-only helpers and the typed bridge client. A list that means "all of them" reads page by page with `list-all-clients.ts` or `list-all-threads.ts`, because a service list stops at its default page without saying so
  styles/tokens.css     Copied from brand/tokens.css
scripts/                dev, build, smoke, the MCP bridge, icon generation
```

## Where to make a change

| You want to change | Open |
| --- | --- |
| A business rule | `electron/main/services/<domain>.ts`, and nowhere else |
| The database shape | `electron/main/db/schema/`, then `npm run db:generate` |
| What an agent can do | `electron/main/mcp/<domain>.ts`, one declaration per tool |
| What the window can call | `electron/main/ipc/<domain>.ts` and `electron/preload.ts` |
| A screen | `src/features/<domain>/` |
| Something two screens share | `src/components/` |
| A colour, a size, a radius | `brand/tokens.css`, then copy to `src/styles/tokens.css` |
| Window behaviour | `electron/main/windows/` |
| What a right-click menu offers | `electron/main/services/menu-registry.ts` (the items), `menu-actions.ts` (what the main process does itself), and the screen's handlers beside its `contextMenuFor` or `ActionMenu` (`src/lib/native-menu.ts`). A new kind is added to `shared/menu.ts` first |
| What a mode keeps while another is on show, and what it starts from | The shell in `src/app/App.tsx` (which sheets are kept, what is restored on the way back), `src/app/ScreenSheet.tsx` (one kept screen), `src/app/kept-sheet.ts` (why a hidden one stays laid out), `src/app/warm-up.ts` (what is read and built while idle), `src/lib/warm.ts` (the last read, emptied by the lock) and `src/lib/keep-same.ts` (decision 94) |
| Where a link to a record lands, and where closing it goes back to | `src/lib/open-entity.ts` (the requests), `src/lib/return-to.ts` (which open over the screen they came from), and the shell in `src/app/App.tsx` |

## The structural facts that will bite you

1. **Storage is `node:sqlite` behind a shim**, not `better-sqlite3`, because
   this machine has no C++ compiler (decision 18). Drizzle is assembled by hand
   in `electron/main/db/index.ts` because its own entry point requires
   `better-sqlite3` at module load. If a Drizzle upgrade breaks, the fix is
   that one file.
2. **Tests run under Electron's Node, not the host's.** `node:sqlite` before
   Node 24 has no `StatementSync.setReturnArrays`, which the shim needs, so
   every query throws on an older host Node. `npm run test` handles it.
3. **`npm run smoke` is the only check that proves the app runs.** A clean
   typecheck says nothing about the custom scheme, the preload bridge or the
   database. `JUNO_SMOKE_DEMO=1 npm run smoke` walks every screen and every
   settings tab in both themes and photographs each into `.smoke/`. Several
   real bugs were found only by looking at those images. Read the line at the
   end that counts identical images before trusting any of them.
4. **Calendar dates are `YYYY-MM-DD` strings and the maths is UTC.** Never
   round trip one through a local `Date`. That is how a reminder fires on the
   wrong day twice a year.
5. **A calendar event is a wall clock plus a zone, never an instant.**
   `start_local` is `2026-09-22T10:00:00` and `timezone` is `Europe/Brussels`;
   `start_utc` exists only so a range query can be indexed. A series is
   expanded on the wall-clock values and each occurrence converted afterwards
   (decision 23). The test named after the October change is the one to keep.
6. **A message body is never a string in the renderer.** It is served over
   `app://mail/message/<id>` with its own policy, into a frame with an empty
   sandbox, and the window's CSP handler must leave those responses alone
   (decision 20). Widening either policy to make something work is the wrong
   fix. A file's preview is the same shape on a host of its own:
   `app://preview/<token>`, a token `services/file-preview.ts` issued for one
   preview and keeps in memory, never a file name (decision 76).
7. **Nothing an agent can call queues a message by itself, and there is one
   way to send.** An agent writes drafts (`mail.draft`, `mail.reply`, and
   `mail.styled.create` for one laid out on the canvas), which open in the
   editor, and asks to send one with `mail.send`. That parks in
   `agent_actions` with the whole message as a preview, and only a person's
   approval under Agent, or the Send button, reaches `requestSend` (decisions
   44 and 85). A styled mail is a draft like any other, its body always
   compiled from its `layout_json`, and it is never a reply. Adding a way to
   queue that skips the gate is the one change that would make
   [.claude/rules/mcp.md](.claude/rules/mcp.md) section 4 false.
8. **An agent's call does not run when it is made, unless the owner allowed it.**
   Send, sign, file and delete always park in `agent_actions` and return a
   pending envelope; a person approves it under Agent and only then does the
   handler run (decision 24). Reads, changes and drafts follow their row's
   level, and an automation step that is not a read always parks (decision 57).
   The host test in `electron/main/mcp/host.test.ts` checks a new tool's flags against
   what the rules require, and is meant to fail when they do not match.
9. **Sync cannot write, and the type it is handed enforces that.**
   `MailboxSource` has no method that writes. Filing goes through
   `MailboxWriter` in `mail-writer.ts`, and the Sent copy through a third
   interface again. Every filing call changes the server first and the local
   rows second, so a server that cannot be reached fails the whole call with
   nothing changed here. The one thing that acts on the server after a pass is
   the owner's mailbox rules (decision 64): sync is handed a hook
   (`afterInbox`, wired in `main.ts`) and keeps no import of the filing code.
   A rule runs on a message once, ever, remembered by Message-ID in
   `mail_rule_seen`, and only on mail newer than `mail_accounts.rules_since`.

10. **A styled mail's canvas compiles to flexbox and grid, and Outlook cannot
    render either.** Outlook on Windows uses Word's engine, so it stacks every
    section into one column and drops the gaps and the alignment. That was
    chosen over compiling to nested tables, and the section inspector states
    it where the choice is made. A columns table is the one layout that is a
    table, for what has to stay side by side. Nothing in the model is positioned: custom
    CSS is allowed and `sanitiseDeclarations` strips the positioning
    properties out of it, so the escape hatch cannot reintroduce what the
    model refuses. `layout_json` is null on `mail_templates` for every saved
    design written before the canvas, and such a one is read into a canvas
    when a styled mail is copied from it; on `mail_outbox` null means a plain
    mail.
11. **A project's command has no MCP tool, and adding one would be the
    mistake.** It runs in a real shell with the owner's privileges, so a tool
    that writes one plus a tool that runs one is a remote shell with an
    approval dialog in front of it (decision 35). `projects.list_commands` is
    read-only and is the only command tool there is.
12. **An agent is never handed a file, only what it says or how it looks.**
    `documents.preview` gives words and cells; `documents.view` gives a
    drawing made in a sandboxed window whose session cancels every request
    (`services/picture-raster.ts`), at most 1568 pixels on its longer edge,
    three pictures and 720,000 bytes a call, checked again before it is sent
    (`services/agent-pictures.ts`). A service marks pictures with
    `agentContent` and the server sends them; nothing else may put bytes in a
    reply. Raising a limit there is a decision (87), and a tool that returned
    an attachment's bytes would be the way around all of it.

## The first run

A first run opens the main window ready to use, with nothing asked (decision
113). Each empty screen says what to do and has one button that does it. The
walkthrough over the real app runs only when asked for, from Settings, Help and
about. The lock is off until one is set under Settings, Security. To test a
first run, `npm run dev:clean`.

There is one modal child at a time. Opening settings closes the small record
window and the other way round, and when either closes the main process sends
`window.childClosed`.

A new event, client, project or reminder is the second modal child (decision 60):
a 720 by 640 window at `#/new/<kind>`, built in `src/features/new-record/`, opened
by the New menu, the palette, Ctrl N, the calendar grid and the quick adds on a
client or project record, which pass a prefill in the address
(`shared/new-record.ts`). `window.childClosed` carries `{ created, changed }`,
and `useRecordsChanged` (`src/lib/new-record.ts`) is how a screen reads again.
Editing an event, a client or a project opens the same window (decision 109,
`EditRecordWindow.tsx`); a reminder is edited in its popup. Event and reminder are one window with
an Event | Reminder switch (`NewEventWindow.tsx`): `#/new/event` and
`#/new/reminder` only pick the side it opens on. A new event always takes the
computer's time zone, and editing one has no zone field either.

## Before saying something works

`npm run check` is lint, typecheck and test together. `npm run smoke` is
required for anything touching the main process, the preload bridge, the
schema or the windows. Anything visual gets looked at in both themes. The
traps and the full definition of done are in
[.claude/rules/verify.md](.claude/rules/verify.md).
