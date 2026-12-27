# Saved designs, and what a styled mail fills in

A styled mail is an ordinary mail laid out on the canvas (decision 85). It is
written, saved to Drafts and sent like any mail, and a new one starts as a
copy of an earlier one. The editor is in [editors.md](editors.md) section 2,
and starting from a copy in section 3.

This file is about the two things that are still filled in by something
other than a person typing: the values a saved design once asked for, which
are written out when it is copied, and the five variables every mail has,
which take their values when it is sent.

**There are no document templates** (decision 82). A document made from one
earlier stays an ordinary document: it opens, previews and prints the body it
was made with. One made from a template nobody reviewed is a **specimen**,
recorded on the document itself: its PDF carries a red banner, the audit page
of a signature repeats the warning, and the service refuses to sign it. Write
the contract with your own checked text as a new document and sign that.

---

## A saved design

A saved design is a row of `mail_templates`: what a mail template was while
templates were filled in and sent in one step. Nothing edits one any more and
nothing is deleted. It is a card in the Start from list of the Styled mail
column, it can be copied, and it can be taken out of the list, which hides
it.

**What ships.** One example on a first install, and nothing else. An install
that already has older templates keeps them as saved designs; a new one never
gets them, and no code looks a design up by key.

### What a design may hold

A design fills in only what it asks for (decision 47): each value is one of
its own declared inputs, with a key, a label and a kind, written
`{{document.<key>}}`. Four forms, and deliberately no more:

| Form | Was |
| --- | --- |
| `{{ document.contact_name }}` | The value, HTML-escaped |
| `{{& document.contact_name }}` | The value, raw. Only in a design written as HTML |
| `{{#if document.reference }} … {{/if}}` | A line kept when the value was present |
| `{{#unless document.reference }} … {{/unless}}` | The mirror of `if` |

Whitespace inside the braces is ignored. Conditionals do not nest. A design
written before templates stopped reading records is converted the first time
Juno starts after that change: `{{client.contactName}}` becomes
`{{document.client_contact_name}}` and an input labelled "Client contact
name".

### What a copy makes of it

Nothing asks for a design's inputs any more, so a copy has each written out
(`services/mail-styled.ts`):

- A value is the input's **starting value**, or its **label** when it has
  none, as plain text to write over in place. A date reads as it does in
  Belgium, `15/12/2026`.
- An input placed as a block becomes a paragraph, or a picture for an input
  of kind image. A picture with no starting address is the editor's empty
  picture.
- A line inside an `if` is kept, because every input now has something
  standing in it. A line inside an `unless` goes.
- A design written as HTML is read into a canvas, the way the code view reads
  markup.

So a copy of "Beste {{ document.contact_name }}," with an input labelled
"Aanspreking" starts as "Beste Aanspreking,", and the person replaces the
word.

## The variables of a mail

Five, the same for a plain mail and a styled one (decision 66,
`shared/mail-variables.ts`):

| Written | Becomes |
| --- | --- |
| `{{client_name}}` | The client the message is filed under |
| `{{first_name}}` | The first name of who it goes to |
| `{{project}}` | The project it is filed under |
| `{{date}}` | The day it is sent |
| `{{my_name}}` | The owner's name |

They are chips in the plain composer and on the canvas, where the text under a
chip stays the token (decision 106). Either way they take their values when the message is sent or its
preview is drawn for an approval, and **a variable with no value stops the
send**: a client must never receive an empty hole where a name should be.

Any other braces left on a canvas stop the send too, with a sentence naming
them. Nothing fills them in, so the reader would get the braces.

## What a signature is worth

A signature is a PNG, a timestamp and a SHA-256 of the exact bytes that were
signed, plus an audit page stating all of it. That is appropriate for low-stakes
and internal documents.

It is **not** a qualified electronic signature under eIDAS, the audit page says
so in plain Dutch, and anything where that distinction matters should go through
a provider that offers one. See decision 8.
