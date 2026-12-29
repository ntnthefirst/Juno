# Styling rules

Tailwind CSS v4, configured CSS-first. Every value in the UI comes from
`brand/tokens.css`, copied into the app as `src/styles/tokens.css` and imported
once at the top of the global stylesheet.

---

## 1. The tokens are the design system

`brand/tokens.css` is the source of truth for colour, type, spacing, radius and
motion. The `@theme inline` block at the bottom of that file is what turns a token
into a utility class.

Real token names, so use these and not something that sounds right:

| Group | Tokens | Utilities |
| --- | --- | --- |
| Surfaces | `--paper`, `--surface`, `--sunken` | `bg-paper`, `bg-surface`, `bg-sunken` |
| Ink | `--ink`, `--ink-muted`, `--ink-faint` | `text-ink`, `text-ink-muted`, `text-ink-faint` |
| Lines | `--line`, `--line-strong` | `border-line`, `border-line-strong` |
| Accent | `--accent`, `--accent-hover`, `--accent-ink`, `--accent-soft` | `bg-accent`, `text-accent-ink`, `bg-accent-soft` |
| Seal | `--seal`, `--seal-soft` | `text-seal`, `bg-seal-soft` |
| Status | `--ok`/`--ok-soft`, `--warn`/`--warn-soft`, `--risk`/`--risk-soft` | `text-ok`, `bg-risk-soft` |
| Focus | `--focus` | `outline-focus` |

The palette is neutral: near-white greys in light, near-black in dark, with a
deep **iris** accent and a **brass** second note. Iris carries every interactive state. Brass is signed and sealed only, and
should appear about twice on a screen.

- `--paper` is the window background, `--surface` sits on it (cards, rows, panels),
  `--sunken` is for wells and table headers. Don't use `--surface` as a page
  background because it looks close enough in light mode; it is wrong in dark.
- `--ink-faint` is for decorative and large text only. **Never body copy, never a
  table cell.** It does not pass contrast at small sizes.
- `--seal` is the one warm note, used sparingly for signed and sealed states. It
  is not a second accent.
- Status colours come in a pair: the plain token for text and icons, `-soft` for
  the background tint behind them.

## 2. Never a raw value where a token exists

- **No hex, rgb or hsl in a component.** Not in `className`, not in `style`, not
  in an SVG `fill` that should follow the theme (use `currentColor` and set
  `text-accent`).
- **No `bg-[#28456c]`.** A colour the UI needs and the tokens lack is a token to
  add to `brand/tokens.css` and to the `@theme inline` block, not an arbitrary
  value at the call site. Say so in one line before adding it.
- **One exception: another company's logo.** The provider marks on the Add
  account screen and the mail account rows (`src/assets/providers/`, drawn by
  `features/settings/add-account/ProviderLogo.tsx`, sources in `SOURCES.md`
  beside them) keep their own colours in both themes. They are bundled image
  files, not themed icons, so they never go through `Icon.tsx` or the tokens.
  The tile around them is tokens as usual.
- **The other exception: file-type icons** (decisions 80 and 93). The icons in
  `src/assets/file-types/`, shown by `components/FileTypeIcon.tsx`, are Juno's
  own: one page in the interface's outline on a soft tint, told apart by the
  colour people know a type by and one mark for its family. They keep their
  own colours in both themes, so they are images, never recoloured and never
  routed through `Icon.tsx`. `scripts/make-file-icons.mjs` writes them: change
  a colour or a mark there and run it, not in forty files. If one is hard to
  read on a surface, change the tile around it. Nothing else qualifies.
- Spacing uses the 4px scale (`--space-1` through `--space-16`). Radius uses
  `--radius-sm` (6px) for inputs and badges, `--radius-md` (8px) for buttons and
  rows, `--radius-lg` (12px) for cards, `--radius-xl` (16px) for modals. `--radius-full` is avatars
  and nothing else.
- Motion has its own section, 5e. In short: transform, opacity and colour only,
  never a layout property, and every curve and duration is a token.
- Shadows: `--shadow-popover` and `--shadow-modal` exist for things that float.
  Everything else is separated by a border. Borders do the work here.
- Opacity variants of a token are fine and preferred over a new token:
  `bg-ink/5`, `border-line/60`.

## 3. The Tailwind v4 trap: a missing token is silent

Adding a token to `:root` does **not** create a utility. The `@theme inline` block
has to map it (`--color-seal: var(--seal);`).

**A utility whose token does not exist produces no class and no error.**
`bg-accent-strong` when only `--accent-hover` exists renders unstyled, lint stays
green, the build passes. If a colour "isn't applying", check the token name in
`src/styles/tokens.css` before you change anything else.

So: add the token to `:root`, to both dark blocks, and to `@theme inline`, in the
same edit. All four or none.

## 4. This is a dense data application

Juno is a back office, not a marketing page. The type scale in the tokens is
already dense; don't reach past it.

- **Default UI text is `text-base` (14/21).** Table cells and list rows are
  `text-dense` (13/20). Secondary labels `text-sm` (12/18), badges and table
  meta `text-micro` (11/16, medium).
- **Rows are `--row-height` (36px).** Not 48, not 56. A screen shows twenty clients
  without scrolling or it is the wrong screen.
- `text-h1` (32/40) appears at most once per screen, and most screens don't need
  it at all. A section heading is `text-h3` (20/25). `text-h2` is 24/30.
- **The text styles are the Figma styles (decision 53), one utility each.** Each
  carries its pixel line height, so never pair one with a `leading-*` to get the
  design's value. `text-h1`, `-h2` and `-h3` are semibold and `text-micro` is
  medium, built in. `text-lg` is 16/24 for large body, `text-document` is 16/26
  for the body of a document or an email, and `text-overline` is 11/16
  semibold with 6% tracking, used with `uppercase`. Weights the design draws in
  several (base, dense, small, large body) are set on the element.
- **Never `text-[length:var(--text-x)]`.** It sets a size and leaves the line
  height at the inherited 1.5, which is not the design's. Letter spacing is 0, so
  no negative `tracking-*` on a heading. The only tracking is the overline's.
  `leading-none` and `leading-tight` stay for badges and dense blocks of fixed
  height, where the line box is the point.
- The titlebar is `--titlebar-height`, a token because other things are
  measured against it, and because the title bar height is also the height of
  the native caption-button overlay ([architecture.md](architecture.md)
  section 4b). The status bar is 30px.
- A row that carries an avatar is `--row-height-roomy` (44px). A row with no
  avatar is still `--row-height`.
- Padding inside a dense row is `--space-2` / `--space-3`. Marketing-page
  breathing room (`--space-12` and up) belongs to empty states and onboarding,
  nowhere else.

## 5. Theme is three states, and both of them get checked

The setting is `system`, `light` or `dark`, defaulting to `system` (decision 14).
A two-state toggle cannot say "follow the OS", which is what the setting is on
most machines most of the time.

Theme resolution is `:root` (light), then `@media (prefers-color-scheme: dark)`
guarded by `:root:not([data-theme="light"])`, then `:root[data-theme="dark"]` for
an explicit choice that wins. That cascade in `brand/tokens.css` already handles
all three states. Do not add a second mechanism next to it.

**Applying the setting is two writes, and one without the other is a bug you will
see immediately:** the renderer sets `data-theme` on `<html>`, and the main process
sets `nativeTheme.themeSource` to the same value so the title bar, the menus and
the native dialogs follow. Set only the first and a light title bar sits over a
dark window. Set only the second and the window chrome changes while the app does
not. `system` means removing the attribute and setting `themeSource` to `system`,
not resolving the OS preference yourself.

**And the page goes first.** The main process sends the theme to every window,
waits for each to answer after the frame that shows it (at most 120ms), and
only then changes `themeSource`, the overlay and the window background
(`windows/theme-switch.ts`). While it changes, `data-theme-switching` on
`<html>` holds every transition off, so colours land in one frame instead of
easing across one control at a time. Applying the theme never sets React state
at the root of a window: `useThemeSync` writes the attribute and nothing else.
The native colours are `windows/native-palette.ts`, and its test fails when
they drift from `--paper` and `--ink-muted`.

- Every screen gets looked at in **both** themes before it is done, and that
  includes screens reached only from a settings page or a lock screen. Toggle the
  `data-theme` attribute on `<html>`, don't just trust the tokens.
- The dark palette is not an inversion. `--accent` goes from a dark blue to a
  light one, and `--accent-ink` flips with it. A hardcoded white label on an
  accent button is invisible in dark mode; use `text-accent-ink`.
- Shadows are redefined in dark (heavier, blacker). Don't write your own.
- Images, logo variants and any generated PDF preview need checking too. There is
  a paper wordmark and an ink wordmark in `brand/logo/` for exactly this.

## 5a. The title bar holds the modes, and is otherwise quiet

Decision 92. The main window draws its own title bar and status bar in the
page colour (`--paper`) with no rule under or over them. The content is one
`--surface` sheet with a `--radius-lg` corner, a hairline `--line` border and
an 8px margin at either side (`SHEET` in `app/ScreenSheet.tsx`). Every mode
that has been opened keeps its sheet, all of them filling the same box, and
only the one on show is drawn (decision 94). Mail is the one screen
that draws its own sheet (`BARE_SHEET`), because its folders sit on the page
colour beside it. A screen never paints its own `--paper` background or its
own border at its edge: sticky headers and side columns inside the sheet use
`--surface`. The bar is still the drag region and the caption buttons sit on
it.

From the left: the `lead` slot, where a screen with a side column of its own
puts the button that shows and hides it, the modes (`app/ModeSwitcher.tsx`),
then on a record the way back, the trail and the record's name, then the
`left` slot. At the right: the
`right` slot, search (the palette, Ctrl or Cmd K, with Recent under it on
Ctrl or Cmd E), the reminders bell, New as the one `--accent` button, and the
`overflow` slot, where a record keeps its "...". A screen puts its own
controls in a slot with `app/TitleBarSlot.tsx`: Calendar puts its month,
previous, Today, next and the Month, Week and Agenda switch on the left, Mail
the button for its folders in the lead, at every width, Files Add files on
the right.

**The modes.** At rest only the mode on show is drawn, a white pill
(`--surface`, `--shadow-pill`, a `--line` ring) in a `--sunken` track, with
the next mode peeking behind it under a fade. Under the pointer, on focus or
while something is dragged the five open over the bar, and the pill slides to
the one picked. Labels show from 1280px; below that the pills are 38px icons
with a tooltip. Juno opens in the mode used last.

The folded row and the open one are the same element. Folded, it is moved so
the mode on show is at its left and clipped just past it; opening runs the
clip out to the right and slides the row to its own order, in
`--duration-quick`, and folding takes 60% of that. The box around it
(`data-modes`) is as wide as what is drawn, with a margin that gives the
difference back so nothing beside it moves: it is the `no-drag` box, and a
row laid over the drag region gets no pointer at all.

**Every rail answers a swipe and a drag** (decision 93, `lib/use-rail.ts`).
The modes, a `Segmented` and `Tabs` are rails. Two fingers moved sideways
over one step to the option beside the one picked, the way the fingers went,
once per swipe however long it glides; over the modes a plain wheel steps
too, because nothing under them scrolls. A press that is dragged carries the
pill to the option under the pointer, a little smaller while it is held, and
the option is picked when it is let go. The arithmetic is `lib/rail.ts`,
which is tested; a new rail marks its options `data-rail-option` and calls
the hook, and never writes a wheel handler of its own.

**A record stands in for New.** `<TitleBarSlot side="right" replacesNew>`
takes New out of the bar while it is mounted, because the record's own
actions are in its header. A client and a project do this. The slot counts
each request through `hideNew` in `app/titlebar-slot-context.ts`, so New comes
back when the last one unmounts. Ctrl or Cmd N still works there.

**New offers what the mode starts and nothing else.** Where a mode starts one
kind of record (`NEW_AT_RIGHT` in `app/screens.ts`) it makes that at once.
Mail opens its own menu (`NEW_MENUS`): Message ("Plain, like a reply") and
Styled mail ("Laid out on the canvas, from a copy"), each with its line under
it, then New folder, New mailbox rule and New intro or outro. Calendar's menu
is New event, New reminder, Subscribe to a calendar and Import a calendar
file. An item reaches its screen through `requestScreenAction`; a screen on
show takes it where it is (`useLiveScreenAction`).

**A list's search is in the bar over the list**, not the title bar
(`components/ListSearch.tsx`, `ListSearchBar.tsx`): a segmented filter at the
left, a search icon that unfolds into a field over the bar (Ctrl or Cmd F),
and the funnel for the rest of the filters. An open message or page finds
inside itself with the same keys instead. **The lock has no button**: it is
the palette command and Ctrl or Cmd Shift L.

## 5b. The status bar says what Juno is doing

`app/StatusBar.tsx`, 30px along the foot, on `--paper`. At the left Settings,
a divider and one item for mail: a 6px dot (`--ok` online, pulsing `--accent`
while an account syncs, `--risk` when one failed, `--ink-faint` offline) and
"Online" or "Offline". When each account last synced is in the item's panel
and in Mail, never in the bar; a failure is the one detail that stays, as
"sync failed" or "2 accounts failed". The panel lists every account with its
dot, what it last did and Sync now. At the right the running timer, the agent
with "N waiting", and an update while there is one. Items are 22px, `text-sm`,
`--ink-muted` with a `--hover` tile under the pointer. Each opens its panel
upward (`TitleMenu` with `above`). Below 1280px the detail text goes, except a
failure's, and below 760px only the dots, the glyphs and the counts stay.

There is no sidebar. Recent is under search, the reminders that are due are
behind the bell, and Reminders and the Agent screen are reached from them.

### Files and the Documents tabs

A client's and a project's Documents tab (`features/documents/DocumentsPanel.tsx`)
is laid out as the frames `11 Client Record / Documents` and `13 Project Record
/ Documents` draw it: a bar with the heading "Documents" and a count at the
left and, at the right, the view switch (list, tiles), New and Add files as
quiet text buttons with icons; under it a bordered `--radius-lg` card with the
column header (Name, Type, Size, Modified, Status, Versions; a client's tab
adds Project after Name) and 36px rows. A project's own files sit under that
card as Project files.

Files (`features/files/FilesScreen.tsx`, frames `15 Files / List` and
`15 Files / Selecting`) is the same panel with no record: the heading "Files"
and a count of files, New in the title bar makes a page at once, Add files
beside it keeps files there, and its search unfolds in the bar over the list. Every one of these lists selects like a
file explorer (decision 82): the bar reads "3 of 7 selected" while anything is
selected, a selected row is `--accent-soft` with no checkbox, and the keys and
the right-click menu are listed in that decision.

Mail does it differently, by the owner's choice. Styled mail in Mail's New
menu opens a column on the right (`features/mail/StyledMailPane.tsx`, frame `229:18463`,
decision 85): "Start from", a list of cards, each an earlier styled mail or a
saved design with the message in miniature, its name and one line ("Sent to
Noir koffiebar, 28 Nov", "Draft, edited today", "Saved design"). The picked
card is `--accent-soft` with an `--accent` border. "New, empty" is the quiet
button in its header and "Use a copy" the primary one in its foot; a double
click or Enter uses a copy too, and the card's right-click menu shows it wide.
Nothing is sent from the column: a copy is a draft, and it opens in the
styled mail editor.

The plain composer (`features/mail/ComposePage.tsx`, frames `N21` to `N23`,
decision 98) writes a `<div>` a line with no margin, and a body made for an
agent is built from the same pieces (`shared/mail-lines.ts`). A list button
that is on carries a chevron with the markers (`ListTool.tsx`); the marker is
written on the list, never as a class. A forward has one row above its
attachments, a box that takes the original's files along or leaves them out
(`OriginalFilesRow.tsx`), and each of their rows reads "From the original".

The styled mail editor (`features/templates/StyledMailEditor.tsx`, frame
`229:18285`) takes the whole sheet while a styled draft is open, with the way
back in the title bar: layers at the left, the design panel at the right, and
over the canvas a `--surface` strip with To, the status, a red Delete and
Send on one row and the Subject with the paperclip under it. The strip over
the sheet has the Variable button left of the zoom, whose menu never takes the
focus from the text being written. A variable on the sheet is a chip in the
type of its text, in the `--canvas-chip` colours, amber (`--canvas-chip-empty`)
with a dashed edge when it has no value yet; like the rest of `--canvas-*`
they are the same in both themes, because the sheet is always light
(decision 106). A styled draft
carries a quiet "Styled" badge (`text-micro`, a `--line` border) on its row
in Drafts and Outbox.

### Avatars and the time split

`components/Avatar.tsx` is initials on one of eight tints (`--tone-1` to
`--tone-8`, each with its `-ink`). The tint comes from the name, so a name is the
same colour everywhere. People are round, businesses and projects are squares.
Brass is never an avatar tint.

A list that is ordered by time is split with `lib/day-groups.ts`: Today,
Yesterday, Last 7 days, Last 30 days, then a month each. A list ordered by
relevance (a search) is not split, because the days would come out of order.

## 5c. Three shapes, and picking the wrong one is the bug

Decision 30. A surface is one of three things, and the choice is not a matter
of taste.

| Shape | Component | For |
| --- | --- | --- |
| Modal | `components/Dialog.tsx` | A question with two answers. Delete, discard, which occurrence |
| Page | `components/FormPage.tsx` | Anything with fields in it. Replaces the content, offers a way back |
| Side panel | `components/SidePanel.tsx` | One row of something still being browsed. Right edge, non-modal |

- **A form is never a modal.** A dialog is narrower than the screen it covers,
  it traps focus away from the record being described, and a sequence does not
  fit in one. `FormPage` takes `steps` for that, and a step rail offers the
  steps already passed, never the ones ahead.
- **A screen renders a form page instead of its list**, not on top of it, so the
  state belongs to the screen. If the pane you are in is too narrow to hold a
  page, the state is in the wrong component.
- The submit button lives in the page footer, outside the `<form>`, and reaches
  it with `form={id}` from `useId()`.
- A side panel does not trap focus and does not block a click behind it. That is
  the point: the grid it opened from stays usable. A click on that grid also
  closes the panel, the same way Escape does, unless the click is on whatever
  opens or swaps the panel's own content (a row, an "Add" or "Edit" button
  marked `data-opens-panel`) or lands inside a menu, a dialog or another
  popover the screen or the panel opened on top of everything.
- **A record's right-click menu is the platform's**, not drawn (decision 59), and it
  carries the glyph the frame draws beside each item (`MenuEntry.icon`, a name in
  `MENU_ICONS`). A new item names its icon in the registry or it has none.
  A record's right-click menu is the platform's, not drawn (decision 59). A
  row calls `contextMenuFor(target, handlers)` and a "..." button is an
  `ActionMenu`; neither holds a list of items, because the main process builds the
  menu from the kind and the record. The drawn `ContextMenu` is for menus that are
  not a record's.
- **A folder's name is typed where the folder is** (decision 93,
  `features/mail/FolderNameField.tsx`). New folder, New folder in, and Rename
  turn the row into a field: Enter keeps it, Escape or leaving the field
  gives it up. One name is not a form, and a file manager does the same. It
  does not spread to anything with a second field.
- **One exception, from the design (decisions 60 and 109): a new event, client,
  project or reminder is a small modal window**, not a page
  (`features/new-record/`, entered by `#/new/<kind>`), and editing an event, a
  client or a project is that same window with other words. It is 720 by 640,
  follows the one-modal-child rule and tells the screen behind it to refresh
  when it saves. It does not spread: a fifth record, or any form with steps or
  a table, is a page.
- The settings **window** is still modal, for the reason in decision 26. Reading
  a row changes nothing; changing a setting changes what every screen shows.

## 5d. Pages use the width they are given

A page is as wide as the window. There is no reading column and no centred
900px strip: a list, a table, a record and the template screens fill the
width of the window, and a wider window shows more of them.

What keeps a measure is what is read or filled in as a line, never a page:

- Paragraphs of explanation (`max-w-[62ch]`), so a sentence does not run the
  width of a monitor.
- A form page (`FormPage` at its default width, 620px) and a dialog. A field
  stretched across 1600px is harder to use, not easier.
- A popover, a menu, a side panel and a tooltip, which are sized to what is in
  them.

A new page container is `w-full`. `max-w-[var(--content-width)]` is gone from
the tokens, and an arbitrary cap on a page is the thing to take out in review.

## 5e. Motion

Things that arrive are animated, things that are already there are not, and
nothing moves while you are reading it. The tokens are in
`brand/tokens.css`:

| Token | For |
| --- | --- |
| `--duration-fast` 120ms, `--duration-base` 180ms | A hover, a colour, a press |
| `--duration-slow` 360ms | Something arriving: a card, a screen, a panel |
| `--ease` | Colour and the quickest changes |
| `--ease-smooth` | A spring that does not pass its target. A clip, a collapse, a card, a page of the calendar |
| `--ease-snappy` | A spring that passes it by under 1%. A record or a side panel arriving |
| `--ease-spring` | The bouncy one, about 5% past and back. The pill of a rail, a menu, a dialog, a toast |
| `--duration-quick` 250ms, `--duration-smooth` 400ms, `--duration-bouncy` 450ms | The three springs (decision 92): a menu or a dialog, a panel or a record, a toast. What arrives leaves in 60% of its time |
| `--duration-mode` 150ms | Changing mode: the content crossfades and nothing else moves |

The three curves are springs written as `linear()` stops (decision 94), and
`scripts/make-springs.mjs` writes them: change a bounce there, never a stop by
hand. A bouncy curve goes with `--duration-bouncy` or `--duration-smooth`,
because a spring is at its target a third of the way in and spends the rest
settling. Nothing that is read while it moves, and nothing wider than a
panel, takes the bouncy one.

The animations are utilities, not keyframes written at the call site:

| Utility | For |
| --- | --- |
| `animate-screen` | A whole screen, on its `main`, each time it is shown. A crossfade, no movement |
| `animate-push` | A record opening from its list, 24px in from the right |
| `animate-rise` | A card, a tile, a row. Stagger a list with `stagger(index)` from `lib/motion.ts`: a 36ms step, and nothing past the tenth |
| `animate-scale` | A dialog, a menu, the palette |
| `animate-slide` | A side panel, from the edge it lives on |
| `animate-lift` | A toast, and the bar for a selection |
| `animate-sink` | That bar leaving |
| `animate-fade` | A scrim, or content replacing content in place |

- **Transform and opacity only.** An animation that changes height, margin or
  top relayouts the page on every frame. Collapsing a row is the one place a
  size changes, and it is done by animating `grid-template-rows` between `1fr`
  and `0fr`, which the browser does without measuring. Mail's folders and
  the conversation beside a mail open sideways the same way, on
  `grid-template-columns`. `components/Collapse.tsx`
  is that for a list under a heading, and the heading's chevron turns a
  quarter rather than swapping its glyph.
- **A clip may move too.** `clip-path` is painted, not laid out, so the modes
  unroll and the pill of a `Segmented` slides and takes its width by animating
  an `inset()`. A clip cuts a shadow off, so the shadow is drawn apart (the
  modes) or as a `drop-shadow` filter on the wrapper (the pill).
- **A hover eases.** Whatever changes colour under the pointer carries
  `transition-colors duration-[var(--duration-fast)] ease-[var(--ease)]`, and
  whatever a row reveals under the pointer fades with `transition-opacity`. A
  hover that snaps is the thing to fix in review.
- **A press gives.** Buttons scale to 97% while down, icon buttons to 90%.
- **Numbers count up** (`useCountUp`) the first time they have a value. Once.
- **Loading is the shape of what is coming**, not the word, so the card does
  not grow under whatever is below it. `RowsSkeleton` for a list (rows at
  `--row-height`, roomy with `avatar`), `CardSkeleton` for a card or a section
  (`framed={false}` inside one already drawn), `RecordSkeleton` for a client
  or a project, and `SkeletonBar` for a single line. They pulse in opacity
  (`animate-skeleton`), and reduced motion stops them on the resting frame.
- **Reduced motion is honoured in one place.** `global.css` turns every
  `animate-*` into a 120ms fade and cuts every other animation and transition
  to nothing under `prefers-reduced-motion`, and
  `prefersReducedMotion()` is for the code that waits on a delay of its own. A
  new animation needs nothing to opt in.
- **A file's full preview scales in** (`components/FullPreview.tsx`,
  `animate-scale`) over the content area, the tiles of a folder rise one after
  another, and while a preview is read the space holds the shape of a page
  (`PreviewSkeleton`), so nothing moves when it lands. A Word file shows the
  HTML Juno makes of it while Word lays out its pages, with one line saying
  so, and a deck holds the shape of a page meanwhile (decisions 83 and 108). A zoom is not animated: the page takes its new size at once,
  and a PDF page keeps its old drawing, stretched, until the sharp one is
  ready, so it never blanks.
- **A model and a drawing are canvases with the theme's colours** (decision
  101, `lib/use-gl-canvas.ts`): read through `lib/theme-colour.ts`, never
  written in a shader, drawn only when something changed, and given up when
  the mode is hidden. The arrow keys turn a model that has the focus and go to
  the next file when it has not.
- **The calendar pages like a scroll** (`features/calendar/PageSlide.tsx`):
  the old month or week slides out the whole way while the next one follows
  edge to edge, with no fade, and the page waits for its items before it
  moves, so nothing appears after it lands. A change of view slides the same
  way, sideways, in the direction the pill in the switch moves. A duration
  read from the page for an animation made in code goes through
  `lib/css-time.ts`: the built stylesheet says `.36s` where the token says
  `360ms`.

## 5f. The keyboard

`lib/shortcuts.ts` holds every combination as a string (`mod+shift+l`), where
`mod` is Command on a Mac and Control elsewhere. The sheet in
`ShortcutsDialog`, the tooltips and the listener in `app/use-shortcuts.ts` all
read the same strings, so they cannot disagree.

- **Digits are read from the physical key.** On a Belgian AZERTY keyboard the
  unshifted number row types `&`, `é` and `"`, so `event.key` never says "3".
  Punctuation ignores Shift for the same reason: `?` is on a different key on
  every layout. Letters and named keys match Shift exactly.
- **Every shortcut carries the modifier, so it works while typing.** There is no
  bare-key shortcut: the template editors own keys such as `?`, and two
  listeners for one key is a bug that depends on which mounted first.
- **Nothing fires under a dialog**, so a shortcut cannot move you from beneath a
  question that is waiting. The palette is the exception, and its own shortcut
  closes it.
- **"New" asks, and the screen opens its form.** `requestScreenAction` brings the
  screen up fresh and `useScreenAction` in that screen opens its form once it
  has mounted. A screen that can start something adds the hook, and an entry in
  `NEW_ON` in `app/screens.ts` says what the command is called there.
- **The palette adds no capability.** What it opens is what a click opens, through
  the same requests (`requestOpen`, `requestOpenClient`). A command that only
  the palette can do is a feature with one way in.
- A new shortcut goes in `SHORTCUT_GROUPS` in the same commit, or the sheet is
  wrong.

## 5h. Lists select one way

Decision 89. A list of records uses `useListSelection` and nothing of its own:
spread `containerProps` on the element that scrolls and `rowProps(id)` on each
row, and take the row's menu target from `targets(id)`.

- **A selected row is `--accent-soft`, rounded, and inset from the edge of the
  list**, never a full-width band. The row showing in a pane beside the list
  and not selected is `--hover`. A row never carries both.
- **The box is a second way in.** It stands where the avatar is (Mail), or
  before the name, under the pointer, and on every row once two are selected.
- **A row's own actions float over its right edge** under the pointer, in a
  bordered `--surface` pill. Nothing in the row moves to make room for them,
  and they stay away while several rows are selected. A conversation in Mail
  is the exception: nothing floats over it, and its actions are behind a
  swipe or a double click (below).
- **`BulkBar` is the only bar for a selection.** It shows from two rows,
  floats over the foot of the list (`placement="float"`, in a `relative`
  parent) or sticks to the foot of a long page (`"sticky"`), arrives with
  `animate-lift` and leaves with `animate-sink`. The scroller under it keeps
  `pb-16` or more so the last row can be read above it.
- **Mail is folders, list, conversation**, side by side. The folders are on
  `--paper` beside the sheet. They show from 1280px and fold away below it
  until the button before the modes says otherwise, and that choice is kept
  for the window. Two fingers moved left over them close them
  (`lib/use-swipe.ts`), and the column opens and closes by animating its grid
  track. A double click on an account's heading syncs it, and on All accounts
  syncs them all. The list column is 340px, 380 from 1280
  and 420 from 1500; under 900 the conversation takes its place. A new mail
  screen state goes in the pane, not over the list.
- **One click opens** (decision 92). A plain click on a client or a project
  row opens it; Ctrl, Cmd and Shift only select. A file's click opens it in
  Juno, and so do a double click and Enter. Its own app is reached from the
  preview's header and the right-click menu, never by a click (decision 97).
- **Unread mail is an 8px iris dot in the row's gutter** and a heavier name.
  It does not move.
- **A conversation is swiped open, as a phone's mail is** (decision 93,
  `lib/use-swipe-reveal.ts`, `components/SwipeAction.tsx`). Two fingers
  moved left over a row push it left and uncover three pills at its right,
  each with its name under it: Archive on `--line-strong`, Flag on `--warn`
  and Trash on `--risk`, the trash first and each growing to its size as the
  row clears it. Let go and the row rests open on them, closed by a swipe
  back, Escape or a press anywhere else. Pushed well past them, the trash
  stretches over the other two and is done when the fingers let go. A double
  click opens the row onto the same three, for a mouse with no sideways
  wheel, and a second one closes it. The row is moved by writing its
  transform, never by state, and it stays away while several rows are
  selected.
- **The conversation beside a mail is swiped in and out** (decision 102). Two
  fingers moved left over the mail bring it in from the right edge, and right
  over the mail or the column push it back out. A mail that scrolls sideways
  keeps the swipe. It runs newest first, its 348px column moves on its grid
  track with `--duration-smooth` and leaves in 60% of that, and its rows take
  a click and no swipe.
- A list that drops rows after an action does not animate them out. The rows
  below close up at once.
- **Empty space draws a rectangle** (decision 90, `lib/band-select.ts`). A
  1px `--accent` border on `--accent` at 12%, `--radius-sm`, kept inside the
  list it was drawn in. The hook does it; a list only has to leave space
  beside or under its rows that is not a row.
- **Unsent messages are rows like conversations**: the avatar of the first
  recipient doubles as the box, and the selected and showing states are the
  same.
- **The modes take a drop** (decisions 90 and 92). While something that can
  be filed is dragged, the modes open, Clients and Projects carry a
  `--line-strong` ring, the one whose list is open an `--accent` ring and an
  iris icon. The list is 280px of `--surface` with `--shadow-popover` under
  the mode, an overline heading, 36px rows with a
  20px square avatar, and the row under the pointer `--accent-soft` with an
  `--accent` border and "Drop to file here".

## 5g. Layout faults the design file learned, checked in every screen

- **A row that holds an input sizes to its content.** No fixed height on a row
  with a field in it, and an action beside an input aligns to the bottom of the
  box (`items-end`), not to the label.
- **A grid that should fill the window is told to fill it.** Parent and rows
  fill (`min-h-0 flex-1`), never a fixed height.
- **An empty cell has a height.** An empty cell takes the row height, or the row
  collapses around it.
- **No empty header block.** When a title has moved to the title bar, remove the
  block it sat in rather than hiding its text.
- **A clip hides a mistake.** `overflow-hidden` on something smaller than its
  content looks fine and is wrong. A page longer than its window scrolls.
- **A label that wraps pushes its neighbour.** Shorten the copy or let the row
  grow, and keep button labels `whitespace-nowrap`.
- **Icons scale.** An SVG has a `viewBox` and a size, never a fixed pixel drawing.

## 6. Numbers line up

`font-variant-numeric: tabular-nums` on **every column of numbers**: amounts,
dates, counts, ids, times, file sizes. The `.tabular` class in the tokens file
exists for this.

Without it, a column of euro amounts is unreadable and a list of dates jitters as
it updates. This is not a preference.

Monospace (`--font-mono`, `font-mono`) is for ids, hashes, code and raw headers.
Not for amounts, which are tabular sans.

## 7. Focus, hit targets, accessibility floor

- **Focus rings are never removed.** Restyle them:
  `focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus`.
  `outline: none` with nothing in its place is a keyboard user lost on a dense
  table.
- A focus ring must be visible on `--paper`, `--surface` and `--sunken`, in both
  themes. `--focus` is picked to work on all of them; a custom ring colour is not.
- **Minimum hit target is 32x32px** for a dense control inside a row (an icon
  button in a 36px row), and 40x40px for anything standalone: toolbar buttons,
  primary actions, anything in a modal. Pad a small icon out to the target rather
  than growing the icon.
- **One exception, by the owner's choice: the styled mail editor.** Its design
  panel, layers and floating toolbar use Figma's sizes, 28px controls and 34px
  tools, because that editor is a canvas tool and is used like one. It does not
  spread: every other screen keeps the targets above.
- Every interactive element is a `<button>` or an `<a>`, never a `div` with
  `onClick`. Icon-only buttons carry an `aria-label`.
- Text contrast at least 4.5:1 against its actual background. `--ink-muted` passes,
  `--ink-faint` does not. Check the pair, not the token in isolation.
- A row that is clickable gets a visible hover (`bg-accent-soft`) and the same
  state on keyboard focus.
- **A toast is heard through the window's one live region** (`lib/announce.ts`),
  never a region of its own: a region added to the page together with its text
  is not read by every screen reader. Anything else that has to be heard without
  moving the focus calls `announce()` too.
- **Something that covers the content takes the focus and gives it back**, as
  `FullPreview`, `AddFilesFlow` and `MailPlacePage` do, so the list keys
  underneath never act on what it hides. Its Escape leaves an open menu or an
  open list under a field (`aria-expanded="true"`) to close itself first.

## 8. Global CSS stays tiny

`src/styles/global.css` holds the Tailwind import, the tokens import, the
bundled `@font-face` rules for Inter and JetBrains Mono (decision 10, no network
fetch), and base `html`/`body` background, colour and font. Nothing else,
except rules for markup no utility can reach: the Find highlights (the CSS
Custom Highlight API) and the `.textLayer` pdf.js writes over a PDF page so
its text can be selected (decision 83), copied from pdf.js's own rules.

No component classes, no `@apply` chains, no `!important`. Everything else is a
utility class on the element.
