# Juno brand

What the product is called, what it sounds like, and how it looks. The tokens
themselves live in [tokens.css](tokens.css); this file is the reasoning behind
them and the rules for using them.

Open [preview.html](preview.html) in a browser to see the whole kit rendered:
swatches, type scale, controls and a dense table, in both themes. It is built
only from the tokens, so if it renders correctly the tokens are correct. Use it
as the check after changing any value.

---

## 1. The name

**Juno.** A writing desk and an office, in English, Dutch and French at once.
That trilingual overlap is the point: the people this is for are small business
owners in Belgium and around it, and the word needs no translation for any of
them.

It is a plain, real word. That is deliberate. A calm name is the honest signal
for a calm tool, and invented startup names age badly.

- Always capitalised as **Juno**. Never JUNO, never juno mid-sentence.
- No tagline locked to the logo. If a line is needed, write one for the context.
- The app is Juno. A user's own database is "your juno", lowercase, only if
  it reads naturally. Do not force it.

## 2. What Juno is for

One sentence: **Juno is where the paperwork of running a small business
happens, on your own machine, without a subscription.**

It holds clients, contracts, mail, dates and reminders in one place, generates
the documents you would otherwise retype, and exposes everything it can do to an
AI agent so the boring parts can be asked for rather than clicked through.

## 3. Values

These are decision rules, not decoration. When a design question is genuinely
balanced, the higher value wins.

| Value | What it means in practice |
| --- | --- |
| **Local by default** | The data is a file on the user's disk. Nothing leaves the machine unless the user asked for it, and the app is fully usable with the network off. |
| **You stay in control** | Automation proposes, the user disposes. Nothing is sent, signed, filed or deleted without an explicit confirmation. An agent has exactly the powers a user has, never more. |
| **Quiet** | No badge counts competing for attention, no streaks, no celebration animations, no notification the user did not ask for. The app is calm when there is nothing to do. |
| **Boring on purpose** | This is admin software. Predictable beats clever. A screen that works the same way it did last week is a feature. |
| **One place** | Mail, clients, documents and dates belong to the same record. The value is the connection between them, not any one of them alone. |
| **Free and yours** | No seats, no tiers, no cloud bill. Every record exports to a plain format. Leaving must be easy, or "local-first" is only a slogan. |

## 4. Voice

Plain, short, second person. Say what happened and what to do about it.

- **Write like a competent colleague, not like a brand.** "Two contracts are
  waiting for a signature" beats "You have pending items requiring attention".
- **Never sell inside the product.** The user already has it.
- **Errors name the cause and the next step.** "Could not reach mail.example.com.
  Check the server address in Settings." Not "Something went wrong."
- **Buttons are verbs in sentence case.** "Send reminder", not "Send Reminder",
  not "Submit".
- **Numbers and dates are specific.** "Due 3 October", not "due soon".
- **No exclamation marks.** Anywhere.

The app interface is **English**. Everything generated for a client, meaning
contracts, emails and documents, is **Dutch (Belgium)** by default. Those are two
different registers and they do not share copy.

The full blacklist of phrasing to avoid, which also covers commit messages and
code comments, is in [../.claude/rules/writing.md](../.claude/rules/writing.md).

## 5. Colour

The palette is paper and ink. A warm off-white rather than clinical white, a warm
near-black rather than pure black, and one restrained blue that reads as document
ink. It is meant to be comfortable for hours and to look like a working surface,
not a dashboard demo.

| Role | Token | Use it for |
| --- | --- | --- |
| Window | `--paper` | The application background |
| Card | `--surface` | Panels, rows and cards sitting on paper |
| Well | `--sunken` | Table headers, inset areas, empty regions |
| Text | `--ink` | Primary text and icons |
| Secondary text | `--ink-muted` | Labels, metadata, timestamps |
| Faint | `--ink-faint` | Decorative and large text only. Never body copy |
| Borders | `--line`, `--line-strong` | Dividers, then inputs and emphasis |
| Accent | `--accent` | Links, the primary action, the selected state |
| Seal | `--seal` | Signed, sealed, completed. The one warm note |
| Status | `--ok`, `--warn`, `--risk` | Plus their `-soft` background tints |

Rules:

- **Never a raw hex in a component.** A colour the design needs and the theme
  lacks is a token to add, not a value to inline.
- **The accent is rare.** One primary action per screen. If three things on a
  screen are accent coloured, none of them is primary.
- **The seal is rarer still.** It marks a finished, signed thing. Using it for
  general decoration spends its meaning.
- **Status colour is never the only signal.** Colour plus an icon or a word, so
  the meaning survives a colour-blind user and a greyscale print.
- Every pair in `tokens.css` has been checked against WCAG AA in both themes.
  Changing a colour means re-running that check, not eyeballing it.

## 6. Typography

**Inter** for the interface, **JetBrains Mono** for identifiers, amounts in dense
tables, and code. Both are bundled with the app rather than fetched, because an
offline-first application cannot depend on a font CDN.

- Default interface text is **14px**. This is a dense data application, not a
  marketing page. Table rows drop to 13px, badges to 11px.
- One `text-h1` per screen at most. Most screens need none.
- The type scale is the design's text styles, each with its own pixel line
  height (`text-h1` to `text-overline`, and `text-document` at 16/26 for the
  body of a document or an email). Letter spacing is 0 except on the overline.
- **Every column of numbers gets `tabular-nums`.** Amounts, dates and counts that
  do not line up are unreadable at a glance, which is the only way anyone reads
  a table.

## 7. Chrome: a container has to be earned

The default is **no container**. Content sits on the page, and structure comes
from space, alignment and type. A box is a claim that something is separate from
what surrounds it, and most things are not.

A surface is justified in exactly three cases:

1. **It floats.** A popover, a dropdown, a modal, a toast. It is above the page,
   so it needs an edge and a shadow to say so.
2. **It is one actionable unit.** A row you can select, a card in a grid you can
   click. The edge marks the hit area.
3. **Grouping is otherwise ambiguous.** Two adjacent lists that would read as one.
   Try a heading and more space first; reach for a border only if that fails.

Everything else is a section heading, generous space, and at most a hairline.

What this rules out, all of which are easy to write by accident:

- A card wrapped around the only thing on a screen.
- A table inside a bordered panel. The rows are the structure already.
- Filled table headers. A small uppercase label in `--ink-muted` is enough.
- Nested boxes. A bordered card holding bordered rows is one border too many.
- A panel behind the sidebar. Space and a single divider do it.
- A shadow on anything that is not floating.

### Shape and depth

- **Radius is small and rare.** 6px on controls, 8px on buttons and selectable
  rows, 12px on the few real surfaces, 16px on modals. `--radius-full` is for
  avatars and nothing else. If there is no fill and no border, there is nothing
  to round.
- **Depth is binary.** Either something is on the page, with no shadow, or it
  floats, with `--shadow-popover` or `--shadow-modal`. There is no in between and
  no third elevation.
- **`--line` separates, `--line-strong` encloses.** Dividers and row separators
  take the first. A control that genuinely needs an edge takes the second.
- **`--hover` is feedback, `--accent-soft` is state.** Hovering a row tints it
  with `--hover`. A selected or active row uses `--accent-soft`. Using the accent
  for hover makes everything look permanently selected.

### Density and rhythm

Space is the layout tool, so it has to be deliberate rather than whatever
`--space-4` happened to be nearest.

- Between a section heading and its content: `--space-4`.
- Between sections: `--space-10`, or `--space-12` on a settings screen.
- Inside a row: `--space-3` horizontally, and the row owns `--row-height`.
- A screen's outer padding is `--space-8`, and content stops at a readable
  measure rather than stretching to a wide window.

### Motion

- **Fast, and it lands.** A hover or a colour takes 120ms to 180ms. What
  arrives or slides moves on a spring (decision 94): three curves in
  `tokens.css`, of which only the bouncy one passes its target far enough to
  be seen, and that one is for small things, the pill of a switch, a menu, a
  toast. Animate opacity, transform and a clip, nothing that lays the page
  out again.
- A theme change is instant. Crossfading the whole window looks broken.
- Respect `prefers-reduced-motion` by dropping to an instant state change.

## 8. The logo

Files live in [logo/](logo/). The mark is a continuous interlocking ribbon loop forming an abstract letter **J**, rendered in deep iris and electric blue with champagne gold rim accents. Designed with no background container so it floats cleanly on any surface or dock.

| File | Use |
| --- | --- |
| `juno-mark.svg` | The mark alone, transparent background. Inline in the app |
| `juno-wordmark.svg` | Mark plus name. Inline in the app |
| `juno-wordmark-ink.svg` | Fixed dark. For light backgrounds and any `<img>` |
| `juno-wordmark-paper.svg` | Fixed light. For dark backgrounds and any `<img>` |
| `juno-icon.svg` | Standalone SVG icon with transparent background. Application and installer |
| `favicon.svg` | Clean mark SVG favicon with transparent background |

**The trap, which has already been hit once:** an SVG loaded through an `<img>`
tag renders in its own document, so `currentColor` resolves to black no matter
what the surrounding page does. The `currentColor` files only work when the SVG
is inlined in the markup. Anywhere an `<img src>` or a Markdown image is
involved, reach for the `-ink` or `-paper` variant instead.

Other rules:

- Clear space around the mark is the width of its spine on every side.
- Never recolour the mark outside the palette, never add a gradient, never add a
  shadow, never stretch it, never outline it.
- On a photograph or a busy background, use the `juno-icon.svg` tile rather
  than the bare mark.
- The wordmark files still carry live text. Outline it before the wordmark is
  used anywhere outside the app, or it will render in a fallback face on a
  machine without Inter. Marked `TODO(asset)` in those files.

## 9. What Juno does not look like

Worth naming, because these are the defaults that creep in:

- Not a dark neon dashboard. No cyan on near-black, no purple to blue gradient,
  no glow.
- Not a consumer app. No illustrations of people, no rounded pill buttons, no
  confetti, no mascot.
- Not an enterprise suite. No dense chrome, no ribbon, no nested grey toolbars.
- No gradient text, no generic drop shadow under everything, no stock hero image.
