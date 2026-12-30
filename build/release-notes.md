# Release notes

Newest first. The rules for writing an entry are in `.claude/rules/release-notes.md`.

## 1.5.9
Released: 2026-12-30

Juno opens with no setup, your calendar syncs with iCloud, Fastmail or Nextcloud, mail can wait or go later, and projects keep what clients owe.

### New
- Connect a calendar account under Settings, Mail, Accounts. Events sync both ways with iCloud, Fastmail or Nextcloud.
- Snooze, on a conversation's right-click menu, hides it until the time you pick. New mail in it brings it back at once.
- Remind me, beside Send, makes a reminder when nobody answers within the days you choose.
- Send later, in the menu beside Send, keeps a message in the Outbox until the time you pick. Juno has to be open then.
- Sender logos, under Settings, Mail, Writing, shows a company's icon beside its mail. It is off until you switch it on.
- A first start opens Juno straight away. Your details, theme, lock and mail accounts are set in Settings when you want.
- An event has a Meeting link field. Paste a Teams, Meet or Zoom link and the event shows a Join button.
- An event has Guests. Save and invite mails them an invitation their own calendar understands, and shows their answer.
- Each mail account has its own signature, added under new messages, replies and forwards from that account.
- Each mail account can have a picture, shown in Juno only, and a Change password button with a link to your provider.
- A project keeps Amounts due: what a client owes, until when, and whether it was paid.
- Draft a reminder, on an amount due, writes a Dutch payment reminder in three tones for you to read and send.
- The reminders bell lists overdue payments, with the client, the amount and the days late.
- VAT returns, under Settings, Your business, Accounting, reminds you before each Belgian or Dutch filing date.
- Files lists what was not sent to the accountant in a quarter, from its "..." menu, with Send all.
- A client's mobile number has a button that opens a WhatsApp chat.
- An agent can add guests, ask to invite them, and keep and read amounts due. Invitations wait for your yes.

### Improvements
- An empty Mail, Projects, Files or agenda says what to do and has one button that does it.
- Show the walkthrough, under Settings, Help and about, starts the tour when you ask for it.
- A meeting link in a calendar you import or subscribe to is picked up, and shows Join.
- The From field of a message shows each account's picture.

- With VAT returns switched on, the older built-in VAT reminder is set aside, so you see one and not two.

### Fixes
- Changing the From account of a draft that had already been saved was ignored.

## 1.5.5
Released: 2026-12-29

Files go to your accountant in two clicks, an agent can fill in a Word file and ask you to sign, and editing happens in the small window.

### New
- Send to accountant, on a file's or a mail attachment's right-click menu, mails it to the address your accounting tool gave you.
- Settings, Your business, Accounting holds your accountant's inbox address, its name and the account to send from.
- A file's details say when it went to the accountant.
- Files exports everything kept in a quarter or a year as one ZIP with a list, from its "..." menu.
- Export hours, on a project's Time tab, saves the project's hours as a CSV file.
- An agent can send a file to your accountant. It waits for your yes every time.
- An agent can fill in the {{name}} places of a Word file. The result is kept as a new version and the original stays.
- An agent can add a version to a document from text or a file it holds, and change words in a page.
- An agent can ask you to sign a document. Open to sign, on its request under Agent, takes you to the signing page.

### Improvements
- Editing an event, a client or a project opens the small window, with the screen you were on still behind it.
- The location of a new event suggests places as you type.
- In a narrow window the calendar's Month, Week and Agenda are in its "..." menu, where they are at every width.
- The window no longer gets narrower than 760 pixels.

### Fixes
- Scrolling the hours of a week to midnight turned to the next week. Only a sideways swipe does that.
- In a narrow window the calendar's view switch lay over search and New.

## 1.5.3
Released: 2026-12-29

A Word file shows its text at once and its pages a few seconds sooner. The modes stay open in the title bar, a reminder is edited in a popup, and a long list of faults in mail, the calendar and backups is fixed.

### New
- A reminder is edited in a popup over the screen you were on, instead of a page of its own.
- A day in the month view takes a double click or a right click anywhere on it, also when it has events.

### Improvements
- A Word file shows its text straight away, and its real pages take its place when Word has made them.
- The pages of a Word file or a deck show about three seconds sooner the first time.
- All five modes stay on show in the title bar, so the first click on one always counts.
- A click selects a file and a double click opens it, so you can pick files to move or delete without opening them.
- The document list has no card around it, and a document with several versions says so beside its name.
- A popup no longer closes when you click outside it. It blinks and keeps what you typed.
- Search finds documents in Files and in your own projects, not only those under a client.

### Fixes
- A styled mail could lose what you had just typed, and its undo history, when you left Mail and came back.
- Coming back to Mail saved an open draft again, which made Juno refuse a send an agent had asked for.
- The signing page put the stamp and the name back to their defaults when you looked at another mode.
- The calendar jumped back to an event opened from elsewhere each time you returned to it.
- The reminder popup came back each time you returned to Reminders or pressed Show completed.
- A reminder left open when Juno locked was shown again once you were back in.
- A mail that failed to send and went to someone else afterwards could carry the first person's name.
- A mail being sent when Juno closed stayed on "sending" for good. It is marked failed, with a note to check Sent.
- A mail could be sent twice when the connection dropped at the last moment. Juno asks you to check Sent instead.
- A mail the server refused for some of its recipients was recorded as sent to all of them.
- After a mailbox was rebuilt on the server, a new mail could show the text of an old, deleted one.
- Restoring your oldest backup failed and could leave Juno unable to open its data.
- Importing a calendar file again took the client and the project off events you had filed.
- A reminder for the 31st moved to the 28th for good after any edit made in February.
- Resetting statuses could remove a document status that documents still used.
- An occurrence moved to before its series began, or after it ended, was missing from the calendar.
- An event on a project that changed client, or was deleted, could not be edited or moved.
- Clearing the notes or the location of one occurrence brought the ones of the series back.
- A cancelled occurrence in a subscribed calendar showed as a normal event.
- A client's briefing missed mail sent to that client when much was sent to others since.
- The overview counted at most 200 clients and 500 unread conversations.

## 1.5.2
Released: 2026-12-27

A mail can be kept as a PDF document from its own menu, and a styled mail shows its variables as chips. A copied page is always complete, and Word no longer stays behind after a conversion.

### New
- Keep as document, in an open mail's "..." menu and the list's right-click menu, keeps that message as a PDF.
- A mail from a conversation filed under a client or a project goes straight to its Documents tab.
- For any other mail Juno asks where it goes, and can file the conversation there in the same step.
- The message afterwards says when the mail had attachments that are not in the PDF.
- An agent that keeps a mail as a document can file its conversation in the same step.
- Variable, beside the zoom in a styled mail, puts a first name, date or project in the text you are writing.

### Improvements
- A variable in a styled mail is a chip instead of braces, and turns amber while it has no value.
- A copied page keeps the status of the original, as a copied file does.

### Fixes
- A styled mail with a variable in a heading was refused when you sent it.
- Copying a page that could not be finished used to leave an incomplete page in the list.
- A picture whose file is missing used to vanish from a copied page. The copy keeps its place and says it is missing.
- A Word or PowerPoint that got stuck making a PDF no longer keeps running unseen.
- A document you open in Word while Juno makes a PDF stays open when Juno is done.

## 1.5.1
Released: 2026-12-26

The conversation beside a mail shows the newest message first and slides in with a swipe.

### Improvements
- The conversation beside an open mail lists the newest message at the top.
- Swipe left with two fingers over an open mail to bring in its conversation, and right to push it away.
- The conversation slides in from the right while the message makes room, instead of appearing at once.
- The button that shows the conversation has its own icon, two messages on a line.

## 1.5.0
Released: 2026-12-26

3D models, CAD drawings and iPhone photos open in the preview, and JSON and XML files fold.

### New
- 3D models (STL, OBJ, PLY, 3MF, glTF, GLB) open in the preview, to turn and zoom, solid or as edges.
- The preview says how large a 3D model is and how many triangles it has.
- DXF drawings show their lines and words, sharp at every zoom, with their size and number of layers.
- HEIC and HEIF photos, the kind an iPhone takes, show in the preview.
- JSON and XML files show in colour as lines that fold, with Collapse all, Expand all and find.
- An agent can look at a 3D model, a DXF drawing or a HEIC photo, and read a model's measures.

### Improvements
- Fonts, messages, contact cards, e-books and 3D models have icons of their own in your file lists.

## 1.4.17
Released: 2026-12-19

Mail checks your spelling as you write, in Dutch or English.

### New
- Words the dictionary does not know are underlined while you write a mail, and a right click offers corrections.
- Each message is checked in the language it is written in, Dutch or English, and the right-click menu switches it.
- Add to dictionary in the right-click menu stops a name or a term from being underlined.
- Turn spell check off, pick the languages and remove added words under Settings, Mail, Writing.
- Spell check works offline, with the dictionaries that come with Juno.
- An agent can read the spelling settings and the added words, and change them after you approve.

## 1.4.16
Released: 2026-12-17

Settings has a Mail group, with a choice of how far apart the lines of a mail sit.

### New
- Choose under Settings, Mail, Writing whether Enter leaves an empty line between paragraphs or goes straight to the next line.
- Intros and outros are edited and ordered under Settings, Mail, Intros and outros.
- An agent can read and change the line spacing of mail, after you approve the change.

### Improvements
- Mail accounts moved to Settings, Mail, Accounts.
- Manage on the intro or outro button opens Settings over your message, and the message picks up what you changed.

## 1.4.15
Released: 2026-12-11

Lists in a mail show their bullets, a forward takes its attachments along, and the preview opens many more files.

### New
- Choose how a list in a mail looks: a dot, a dash, a check, numbers or letters, from the arrow on the list button.
- Approve an agent's request for a batch or a conversation, with a limit on the count and the time that you set.
- The Agent screen lists each wider approval that is still running, what it did and a button to end it.
- TIFF pictures and Photoshop files (.psd) show in the preview, a Photoshop file as its flattened image.
- Raw photos from a camera (DNG, CR2, CR3, NEF, ARW, ORF, RW2) show the picture the camera stored inside them.
- Older Excel files (.xls) show as a table, and an Outlook message (.msg) shows as the message.
- EPUB and older Kindle books (.mobi, .azw) show as one page, with their pictures.
- A 7-Zip, RAR, TAR, GZip, bzip2 or xz archive lists what is inside it, without unpacking anything.
- An agent can look at a saved mail, a calendar file, a contact file, a Markdown file or a font, not only read its words.

### Improvements
- Forward takes the attachments of the original message along, and one box leaves them out.
- A file opens in Juno on a click and on a double click. Open it in its own app from the preview or the right-click menu.
- The preview of an attachment says in its header where the file will be kept, with a menu to change the place.
- A mail an agent writes has the same lines and spacing as one you type.

### Fixes
- A list in a draft shows its bullets and numbers; they used to be missing while you wrote.
- The outro of a reply no longer sits against the quoted message; an empty line keeps them apart.

## 1.4.13
Released: 2026-12-05

A file's preview shows many more kinds of file, from a saved mail to a voice memo.

### New
- Audio and video play in the preview: MP3, WAV, M4A, FLAC, Ogg, MP4, MOV and WebM.
- A saved mail message (.eml) shows as the message, with its pictures and no remote content.
- A calendar file (.ics) lists its events, and a contact file (.vcf) lists its cards.
- A ZIP lists what is inside it, without unpacking anything.
- Markdown shows formatted, with headings, lists, quotes, code and tables.
- TSV and OpenDocument spreadsheets (.ods) show as a table, like a CSV.
- A font file shows a sample of the font at several sizes.

### Improvements
- A file Juno cannot show says what kind of file it is, such as a 3D model or a program.
- The Type column names many more kinds of file.

## 1.4.12
Released: 2026-12-04

Changing mode is immediate, and each mode is as you left it when you come back.

### Improvements
- Mail, Calendar, Clients, Projects and Files open at once when you change mode, with their lists already there.
- A mode keeps the record you had open, your place in the list and your search while you work in another.
- Click the mode you are in to go back to its overview.
- A list shows what it held last while it reads again behind it, so there is no empty screen to wait through.
- The pill in the modes, a filter and a row of tabs lands with a small bounce, and so do menus and dialogs.
- Mail reads the folders of all your accounts at the same time, so it is ready sooner when you have several.
- Double click a conversation in Mail to open its Archive, Flag and Trash, the same as a swipe to the left.
- The buttons that floated over a conversation under the pointer are gone, since the swipe and the double click offer them.
- Switching between Month, Week and Agenda slides the calendar the way the pill in the switch moves.

### Fixes
- Stepping to another month or week in the calendar slides again; in the installed app it used to jump.

## 1.4.10
Released: 2026-12-04

Juno answers two fingers on a touchpad: swipe a conversation, step through the modes, close Mail's folders.

### New
- Swipe a conversation in Mail to the left for Archive, Flag and Trash, or all the way to move it to the trash.
- Two fingers moved sideways over the modes, a filter or a row of tabs step to the option beside the one picked.
- Press the pill in the modes, a filter or a row of tabs and drag it to another option.
- Double click an account's name in Mail's folders to sync it, or All accounts to sync every account.

### Improvements
- A mail folder is named in the folder list itself: Enter keeps the name, Escape or a click elsewhere cancels.
- The button for Mail's folders is at the left of the title bar at every window size, with a clearer icon.
- Two fingers moved left over Mail's folders close them, and Juno remembers whether you had them open.
- File type icons are redrawn in Juno's own outline, one colour and one mark per kind of file.

## 1.4.9
Released: 2026-12-04

The modes stay open under the pointer, and more of Juno moves when you touch it.

### Improvements
- The modes unroll from the one on show and roll back around it.
- The pill in a filter such as All, Unread and Flagged slides to the one you pick.
- A mail account's folders slide open and closed, and so do a folder's own.
- The status bar says Online or Offline for mail, with every account and Sync now in its panel.
- With several conversations selected, the bar offers Mark unread once all of them are read.
- Buttons, rows and links ease into their hover colour, and small icon buttons give when pressed.

### Fixes
- The modes used to close when the pointer moved right of the first one, and took no click there.

## 1.4.8
Released: 2026-12-04

Juno has a new look: modes at the top, a status bar at the foot, and one click to open.

### New
- Mail, Calendar, Clients, Projects and Files are modes at the top left, opened on hover and switched with Ctrl 1 to 5.
- A status bar along the foot shows Settings, each mail account's sync, the timer, the agent and a waiting update.
- Juno opens in the mode you used last.
- New in Mail asks whether you want a plain message or a styled mail.
- Clients and Projects have a status switch over the list, and Mail has All, Unread and Flagged.

### Improvements
- Each note became a page, on its client's or project's Documents tab, or in Files when it belongs to neither.
- Overview is gone: mail sync and agent requests are in the status bar, and reminders that are due are behind the bell.
- Recent is under the search icon, and Ctrl E opens it.
- One click opens a client or a project.
- A client opens on Activity, with its details beside every tab when the window is wide enough.
- A project's tabs are Activity, Documents, Mail, Time and Calendar, with its details, links and commands on Activity.
- Mail's folders sit beside the list and fold behind a button in a narrower window.
- Search in a list unfolds from the icon over the list, and Ctrl F still opens it.
- Icons are drawn with a lighter line, and screens change with a short crossfade.
- With reduced motion turned on in Windows, everything that moved fades instead.

## 1.4.7
Released: 2026-12-03

Drag over a list to select, and drop mail or documents on a client or project in the sidebar.

### New
- Dragging a conversation or a document onto Clients or Projects in the sidebar opens a list to drop it on, and files it there.
- Dragging over the empty part of any list draws a rectangle that selects the rows it touches.

### Improvements
- Drafts and Outbox messages select like conversations, with a click, Ctrl, Shift, the arrow keys and Delete.

## 1.4.6
Released: 2026-12-02

Every list selects the same way, and Mail shows a conversation beside its list.

### New
- Mail shows the conversation you select beside the list, so you file one and read the next without going back.
- The folders in Mail fold away while you read, and a button in the title bar keeps them on show.
- Ctrl Shift M moves the selected mail to a folder you find by typing, or files it under a client or project.
- A bar at the foot of a list holds the actions for the rows you selected, in Clients, Projects, Notes, Files and Mail.

### Improvements
- A click selects a client or a project and a double click or Enter opens it, as in Files.
- Ctrl and Shift with a click, Shift with the arrows, Ctrl A and Escape work in every list.
- A right click on one of several selected rows acts on all of them.
- Deleting a client, project, note or document no longer asks first. The message that follows offers Undo, and so does Ctrl Z.
- Typing the first letters of a name goes to that row in Clients, Projects and Notes.
- Unread mail is marked with a small still dot instead of the pulsing oval.

## 1.4.5
Released: 2026-12-01

A forward can no longer be turned into a styled mail.

### Fixes
- An agent used to be able to give a forward or another plain draft a layout afterwards, which made it a styled mail.

## 1.4.4
Released: 2026-11-30

An agent connected to Juno reads more in one request, sees pictures and scans, and keeps a mail as a document.

### New
- An agent can look at a picture or at pages of a scanned PDF, from a mail, a document or a project's files.
- An agent can keep a whole mail as a PDF document, with its attachments as documents beside it.
- An agent can forward a mail with its attachments, or put a received attachment on a draft.
- An agent can read a whole conversation with the text of every message in one request.
- An agent can read a client with every email, phone, address, link and contact in one request.
- An agent can change several of a client's details at once, and you approve them as one request.
- An agent can move or delete several documents at once, as one request that names each of them.

### Improvements
- Juno's answers to an agent are less than half as long, which leaves it more room to work.
- An agent can list the mail filed under a project, and the mail in every Sent or Drafts folder at once.

### Fixes
- An agent was told that only a PDF could be attached to a mail, when a document of any kind can.

## 1.4.3
Released: 2026-11-30

A styled mail is written like any mail and saves to Drafts. A new one starts from a copy of an earlier one.

### New
- A styled mail saves itself to Drafts while you write it, and opens on the canvas again from Drafts or Outbox.
- Styled mail in Mail lists your earlier styled mails, and Use a copy starts a new one from the one you pick.
- New, empty in the Styled mail column starts from a blank canvas.
- To, Subject, attachments, Delete and Send sit over the canvas, as they do on a plain message.
- An agent can start a styled mail from a copy, change its layout, and ask to send it like any draft.

### Improvements
- Your mail templates are in the Styled mail column as saved designs, ready to copy.
- The Fill step is gone: a copy shows each value a design asked for as text, which you write over in place.
- The Styled mail screen and its Manage button are gone, because a styled mail is edited where it is written.
- A styled mail carries a Styled mark in Drafts and Outbox.
- An element you paste keeps its phone layout, also in another styled mail.
- An agent sends a styled mail as a draft, since a template can no longer be sent in one step.

## 1.4.2
Released: 2026-11-30

An agent connected to Juno can read and write formatted mail.

### New
- An agent can write bold, italic, underline, lists and links in a draft or a reply, and read them in a message or a draft.

## 1.4.1
Released: 2026-11-30

PDF previews show their real text again.

### Fixes
- A PDF with its own fonts, such as one saved from Pages or Word, used to preview as rows of symbols.

## 1.4.0
Released: 2026-11-20

Mail has an Outbox for what is still on its way, and its status is one line.

### New
- Outbox, after Sent in Mail, holds every message waiting to go out or that failed to go.
- Drafts can be ticked together and sent or deleted in one go.
- A reply still in Outbox shows in the conversation, in red when it did not go.

### Improvements
- The status at the foot of the mail folders is one line with a green, yellow or red dot. Click it to see each part.
- Drafts lists only drafts. A message waiting for approval, queued or failed is in Outbox.

### Fixes
- A draft open in the editor used to stay on screen when you clicked another folder.

## 1.3.2
Released: 2026-11-19

Two fixes for adding a mail account.

### Fixes
- A new mail account with only an inbox used to stay without Drafts, Sent or Trash, which Juno makes on the next sync.
- The mail icon in the Address field of Add mail account used to sit on top of the text.

## 1.3.1
Released: 2026-11-16

A file's preview works like a real viewer: zoom, scroll, select and copy, with Word and PowerPoint shown page by page.

### New
- Word files and PowerPoint decks preview page by page with their real layout, made by Word or PowerPoint on your computer.
- Every preview zooms with Ctrl and the wheel, Ctrl plus or minus, or the buttons above it, and Ctrl 0 fits it again.
- Text in a PDF, a text file or a Word file can be selected and copied, and Ctrl F finds a word in it.
- Cells in a spreadsheet preview can be selected and copied with Ctrl C, ready to paste into Excel.
- A picture in a preview can be copied with Ctrl C or its right-click menu, and dragged around once you zoom in.
- Pages, Keynote and Numbers files show their words under the cover picture, so you can read and copy them.

### Improvements
- Open and Convert to PDF are small icon buttons in the preview, and Sign moved to its "..." menu.
- A PDF preview says which page you are on, and a second look at a Word file or deck opens at once.

## 1.3.0
Released: 2026-11-16

Documents live with their client or project, your own files have a place called Files, and files copy and paste like in Explorer.

### New
- Files in the sidebar holds your own files that belong to no client or project, such as a price list or your terms.
- Each client and project has a Documents tab with every file, page and signed document kept for it.
- Files copy and paste with Ctrl C and Ctrl V, also from Explorer, and pasted text or a picture becomes a file.
- Select files like in Explorer with Ctrl, Shift, Ctrl A and the arrow keys, and duplicate one with Ctrl D.
- Space previews a Word file, workbook, PDF or picture inside Juno, and Enter opens it in its own app.
- A new version of a file marks the words it adds and leaves out compared with the one before.
- A mail attachment saves to the conversation's project in one click, and any attachment can be previewed first.
- A message waiting in the outbox can be edited or deleted before it is sent.
- Juno copies your data before an update changes it, and says so at launch if that copy failed.
- Names of clients, projects and events in a line of text open that record when clicked.

### Improvements
- Document templates are gone: write a contract in Word or as a page and keep it on the client's Documents tab.
- Documents left the sidebar and moved to the Documents tab of each client and project.
- Every file shows the icon of its type, in documents, project files and mail attachments.
- New in Mail and Calendar opens a menu with what each of them can start.
- A mail you open is marked read at once, and the server hears it at the next sync.
- Lists and cards show the shape of what is loading instead of the word.
- Escape steps back from a settings page instead of closing Settings.

### Fixes
- Deleting a note straight after typing used to lose the last keystrokes.
- A reminder ticked in two places at once used to skip an occurrence.
- The agenda used to show 00:00 on the later days of an event that ends late.
- A resized event in the week view used to be saved twice.
- A refused email address or phone number used to vanish from its field.
- The palette used to say Nothing matches before its lists had loaded.

## 1.2.0
Released: 2026-11-08

Adding a mail account takes a few clicks, calendars can be subscribed to, and every list can select rows together.

### New
- Adding a mail account starts from a list of providers, finds the servers from your address and tests both directions before saving.
- Settings, Mail accounts can subscribe to a calendar by its address, such as Google's secret iCal address, and shows it read only.
- Clients, projects and notes can be selected together to mail, archive, duplicate or delete them at once.
- A new event or reminder opens in one window with a switch between the two, a client and project picker, and formatted notes.
- Reminders can have a time of day as well as a date.
- A client's details are edited in place on its page: double-click a value to change it, and notes save as you type.
- Each list's search is in the title bar, and Ctrl F puts the cursor in it.

### Improvements
- The title bar shows the page title on the left, and the bell and the agent open a dropdown instead of a screen.
- The calendar slides whole months and weeks into place like a scroll, without a flash.
- Unread mail is marked by an iris shape behind the sender's picture, and every picture lines up.
- A client's page has Send mail, Log call and New project in the title bar.
- The mail reader's top bar is smaller, with reply, forward, flag and trash side by side.
- Intros and outros are plain text, written as you want them to read.
- Colours have more contrast, and weekends and days outside the month stand out in the calendar.
- Events are saved in your computer's time zone, so the time zone field is gone.

### Fixes
- Tooltips near the edge of the window used to be cut off.
- The tick for selecting a mail used to sit beside its picture instead of on it.

## 1.1.0
Released: 2026-11-08

Juno shows what changed in every version, and select all in Mail takes every matching conversation.

### New
- Settings has a Release notes page with what changed in every version of Juno.
- Settings, Updates shows what an update changes before you install it.

### Improvements
- Select all in Mail takes every conversation that matches the folder, filters and search, not only the ones on screen.
- Mail offers to link a conversation to the client's open project, even when the mail does not name the project.
- Changing the theme repaints the whole window at once, the title bar buttons included.
- The Clients list and the client picker show their clients as soon as they open.

### Fixes
- Mail and an open page used to keep redrawing in the background, which made them feel slow.

## 1.0.0
Released: 2026-11-07

Juno 1.0 adds Notes and pages, a rebuilt Overview and mailbox rules. Small windows now open for new records, and agents get permission levels you set.

### New
- Notes and pages have their own place in the rail, with links and pictures in a page.
- The Overview shows what is overdue and waiting, a Coming up agenda and your unread mail.
- Mailbox rules file incoming mail for you, per account, with a history of what each rule did.
- Mail offers a reminder under a message that asks for something by a day or promises to follow up.
- Time entries and a timer in the title bar track the hours you spend on a project.
- You can choose how much an agent may do on its own, under Settings, MCP, Permissions.
- Intro and outro blocks can be added to a message from the composer.
- A client can have a language: Dutch, Dutch informal, French or English.
- Toasts have buttons, and Juno shows a tray menu, a taskbar badge and a global shortcut on Windows.
- Documents can be built from reusable components placed by reference.

### Improvements
- A new event, client, project or reminder opens in a small window instead of a full page.
- Right-click menus on records are now the menus your system draws.
- Every client is listed, not only the first 200, and long lists scroll smoothly.
- Search and Recent sit in the title bar, and the palette groups its commands.
- The calendar, the client record, the project record and the settings window follow the new design.
- You can find text inside an open message, and links show their real address when you hover.
- A signature stamp lands in the right place on pages that are turned a quarter turn.
- Messages open only https links.

### Fixes
- Juno no longer suggests an invoice reminder, because it does not invoice.
- Agent tokens are kept when the connection store cannot be read.

## 0.3.32
Released: 2026-10-21

Conversations can now be filed under a project, and agent clients connect by address only.

### New
- A mail conversation can be linked to a project and read from the project.

### Improvements
- Agent clients connect by URL. Juno no longer writes their configuration files.

### Fixes
- Agent tokens survive a failed read of the connection store.

## 0.3.31
Released: 2026-10-20

You can attach any file from your computer to a message.

### New
- Attach any file to a mail, not only documents already in Juno.
- Add an existing document to a client or a project.

## 0.3.30
Released: 2026-10-14

Mail is easier to follow and Juno keeps running in the background.

### New
- Mail shows a status line and offers undo after a move.
- Styled mail opens as a column beside the mailbox.
- Juno keeps running when you close the window, so an agent can still reach it.

### Improvements
- Dropped mail connections are retried on their own.
- Folders open from their names, and mail rows have cleaner hover states.
- The rail is slimmer and the agent button moved up.
- Linked template pictures load after you confirm the source.

## 0.3.29
Released: 2026-10-13

Mail templates fill more of themselves in.

### New
- A template input can fill from the linked client or project.

### Fixes
- Mail template previews have the right size, and remote pictures show a placeholder.

## 0.3.28
Released: 2026-10-13

Juno has a new look at the edges: icon, loading screen and empty states.

### New
- A loading screen shows while Juno opens.
- Empty screens explain what to do next and name the shortcut.

### Improvements
- The application icon, the installer artwork and the welcome page use the new bureau drawing.

## 0.3.27
Released: 2026-10-11

A fix for the Claude Desktop connection.

### Fixes
- The Claude Desktop connection starts again when Juno is loaded by the built-in runner.

## 0.3.26
Released: 2026-10-11

Documents and mail templates are easier to place.

### New
- A document can belong to a client, a project, both or nothing.
- A project page has a notes section.

### Improvements
- A project opens from the Projects tab of a client.
- A mail template opens on a page of its own.
- A mail template fills in only what it asks for.

## 0.3.25
Released: 2026-10-10

Claude Desktop joins the list of agent clients you can connect.

### New
- Claude Desktop can be connected from the MCP page, through an extension that links to Juno.
