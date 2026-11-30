import type {
	MailAddress,
	MailDraftInput,
	MailLayout,
	MailOutboxState,
	StyledSourceKind,
} from "../../shared/types";
import * as outbox from "../services/mail-outbox";
import * as outboxFiles from "../services/mail-outbox-files";
import * as styled from "../services/mail-styled";
import type { ToolDescriptor } from "./types";

/**
 * Writing and sending tools.
 *
 * An agent can send mail in exactly one way: a draft, with `mail.send`. It does
 * not run when it is called. The request is parked under Agent with the whole
 * message as a preview, nothing shows up in the mail screen, and a person
 * approves or rejects it there (.claude/rules/mcp.md section 4). There is no
 * tool that approves.
 *
 * A draft is plain (`mail.draft`, `mail.reply`, `mail.forward`) or styled, laid out on the
 * canvas (`mail.styled.create`, decision 85). A styled mail starts as a copy of
 * an earlier one or of a saved design, and is changed with `mail.outbox.update`
 * like any draft. It is never a reply.
 *
 * The drafts an agent writes open in the editor like ones a person started.
 *
 * Read receipts and tracking are permanently out of scope, so there is nothing
 * here that could ask for one.
 */

const OUTBOX_STATES: MailOutboxState[] = [
	"draft",
	"pending",
	"queued",
	"sending",
	"sent",
	"failed",
];

const ADDRESS_LIST = {
	type: "array",
	items: {
		type: "object",
		properties: {
			name: { type: ["string", "null"] },
			address: { type: "string" },
		},
		required: ["address"],
		additionalProperties: false,
	},
};

/**
 * What body_markdown understands. One place, so the three tools that take it say
 * the same thing. The conversion is in services/mail-markdown.ts.
 */
const MARKDOWN_SUBSET =
	"Markdown, this subset only: paragraphs split by a blank line, a single line break inside a " +
	"paragraph, **bold**, *italic*, <u>underline</u> (the only HTML accepted), lists with `- ` or " +
	"`1. ` at the start of a line (indent a line by two spaces for one nested level), links as " +
	"[text](url) where url is https: or mailto: (any other address is written as plain text), and " +
	"quote lines starting with `> `. Everything else is literal text, escaped: no raw HTML, no " +
	"images, no headings. Write `\\*` for a star that must stay a star. {{client_name}}, " +
	"{{first_name}}, {{project}}, {{date}} and {{my_name}} are filled in when the message is sent.";

function addresses(value: unknown): MailAddress[] {
	if (!Array.isArray(value)) return [];
	return value
		.filter(
			(v): v is { name?: string | null; address: string } =>
				typeof v === "object" && v !== null && typeof (v as { address?: unknown }).address === "string",
		)
		.map((v) => ({ name: v.name ?? null, address: v.address }));
}

/**
 * The canvas, as an argument.
 *
 * Declared loosely on purpose: the shape is large, it is versioned in
 * shared/types.ts, and `normaliseLayout` in services/mail-layout.ts is what
 * actually decides what a valid layout is. A second copy of those rules
 * written out as JSON Schema would be a second thing to keep in step, and the
 * one that drifted would be this one.
 */
const LAYOUT_SCHEMA = {
	type: "object",
	description:
		"The canvas, a tree. { version: 2, width, widthMode: fill or fixed, minHeight, fill, " +
		"fonts, customCss, children, breakpoints }. The message is sent with nothing around it: " +
		"with widthMode fill it is as wide as the reader's mail client, with fixed it is at most " +
		"width and centred. children is a list of nodes, each a container, a columns table or a " +
		"block, and a container's own children are the same. A container is { kind: container, " +
		"id, tag: section, div, header, footer, main, article, aside or nav, hidden, name, " +
		"alignSelf, grow, layout, box, children }; it lays its children out with flex or grid, " +
		"nothing is positioned absolutely, and custom CSS that tries to is dropped. A columns " +
		"table is the one layout that stays side by side in Outlook on Windows: { kind: columns, " +
		"id, hidden, name, alignSelf, grow, gap, box, rows: [{ id, cells: [{ id, width (percent " +
		"or null), verticalAlign, box, children }] }] }. A block has a kind (text, heading, " +
		"button, image, divider, spacer, field or html) and, for text, a tag (p, blockquote, " +
		"pre, address, span, ul or ol, where ul and ol write their html as <li> items), and for " +
		"heading, a tag (h1 to h6). Every container, columns table, cell and block carries " +
		"actions, empty by default: at most one on click, { id, trigger: click, kind: link, mail or " +
		"call, target, hidden }, where target is the address after https://, the email address or " +
		"the phone number and the message is sent with a link to it, and any number on hover, at " +
		"most one for each change, { id, trigger: hover, change: fill, color, underline or opacity, " +
		"hidden } plus the value the change needs (fill, a colour, underline as true or false, or " +
		"opacity from 0 to 1). An element that sits in a link, or " +
		"holds one, cannot have a click of its own, a link cannot hold a link, so the inner one is " +
		"dropped; a button block has its own href instead of a click. A picture links through a click " +
		"action, not an href. Hover is sent as a :hover rule in the head, which Apple Mail, iOS Mail " +
		"and Outlook on the web apply and Gmail and Outlook on Windows do not, and it is the same at " +
		"every width. There is no script and no other trigger: every mail client removes them. A box carries fill (solid or a two-stop gradient, each with hidden), " +
		"stroke (borderWidth, borderColor, borderStyle, borderSides, strokeHidden), radius or " +
		"four corners, opacity, effects (shadow or blur, each with hidden), padding and margin " +
		"(pixels on each side; a margin on a side the element's alignment already sets to auto is " +
		"ignored, and a cell takes none), width, minHeight and clip. " +
		"A container's layout is { kind: flex, direction, justify, align, gap, wrap } or { kind: " +
		"grid, columns, gap, align, justify }, where a grid's justify is across its cells and " +
		"stretch is the default. An empty container with a minHeight and a fill or a one-sided stroke is a divider. " +
		"A text style carries fontFamily, weight (thin to black), italic, decoration, transform, " +
		"letterSpacing and both alignments. fonts: [{ family, source: google or link, href for a " +
		"link, weights, italic, fallback: sans, serif or mono }]; a block names a font by its " +
		"family. A code block is { kind: html, html, css }. breakpoints: [{ id, name, maxWidth, " +
		"sections: { [id]: { hidden, alignSelf, grow, layout, box } }, blocks: { [id]: { hidden, " +
		"grow, alignSelf, box, text, ... } } }], keyed by the id of any container, columns table, " +
		"cell or block, each holding only what changes at that width and narrower, as partial box " +
		"and text styles (a cell can change only its box, and its width, vertical alignment and " +
		"the table's gap are the same at every width); content is the same at every width. Colours are hex, #rrggbbaa for an " +
		"opacity; images and links https only (a link may also be mailto or tel). Version 1, one level of sections holding blocks, " +
		"is still accepted and read as each section becoming a section container. Call " +
		"mail.outbox.get on a styled draft, or mail.styled.get on anything in mail.styled.list, to see " +
		"the shape. Write {{client_name}}, {{first_name}}, {{project}}, {{date}} or {{my_name}} in a " +
		"text and it is filled in when the message is sent. Any other {{...}} is refused when sending.",
};

export const mailOutboxTools: ToolDescriptor[] = [
	{
		name: "mail.styled.list",
		title: "List what a styled mail can start from",
		description:
			"Styled mails, the ones laid out on the canvas, newest first: drafts still being written (kind " +
			"draft) and ones that were sent (kind sent), then the saved designs (kind design), which are the " +
			"mail templates of earlier versions. Each row is small: kind, id, name (the subject, or a design's " +
			"name), firstRecipient, sentAt and updatedAt. Read one with mail.styled.get, and start a new mail " +
			"as a copy of one with mail.styled.create. Returns { items, nextCursor }.",
		readOnly: true,
		requiresConfirmation: false,
		inputSchema: {
			type: "object",
			properties: {
				limit: { type: "integer", minimum: 1, maximum: 100, description: "Rows in this page. Default 24." },
				cursor: { type: ["string", "null"], description: "nextCursor of the page before. Leave out for the first page." },
			},
			additionalProperties: false,
		},
		handler: async (args) =>
			styled.styledSources({
				...(args.limit !== undefined ? { limit: Number(args.limit) } : {}),
				...(typeof args.cursor === "string" ? { cursor: args.cursor } : {}),
			}),
	},
	{
		name: "mail.styled.get",
		title: "Read what a styled mail can start from",
		description:
			"One entry of mail.styled.list in full: its subject and its layout, the canvas a copy of it " +
			"starts with. For a saved design that asked for values, each is already written out as its " +
			"starting value or its label, which is the text to replace. Nothing is changed.",
		readOnly: true,
		requiresConfirmation: false,
		inputSchema: {
			type: "object",
			properties: {
				kind: { type: "string", enum: ["draft", "sent", "design"], description: "The row's kind, from mail.styled.list." },
				id: { type: "string", description: "The row's id, from mail.styled.list." },
			},
			required: ["kind", "id"],
			additionalProperties: false,
		},
		handler: async (args) => styled.styledSource(String(args.kind) as StyledSourceKind, String(args.id)),
	},
	{
		name: "mail.styled.create",
		title: "Start a styled mail",
		description:
			"Makes a new styled draft, a mail laid out on the canvas, and opens it in the editor for a person. " +
			"Nothing is sent. Pass from_kind and from_id (a row of mail.styled.list) to start from a copy of " +
			"that mail or saved design: its layout and subject are copied, its recipients are not. Leave both " +
			"out to start from an empty canvas. It is always a new conversation, never a reply or a forward; " +
			"answer a message with mail.reply, which is plain. Change the layout, recipients or subject " +
			"afterwards with mail.outbox.update, and ask to send it with mail.send.",
		readOnly: false,
		requiresConfirmation: false,
		inputSchema: {
			type: "object",
			properties: {
				account_id: { type: "string", description: "The account it is sent from, from mail.accounts.list." },
				from_kind: { type: "string", enum: ["draft", "sent", "design"], description: "With from_id: what to copy." },
				from_id: { type: "string", description: "With from_kind: the id of the row to copy, from mail.styled.list." },
				to: ADDRESS_LIST,
				cc: ADDRESS_LIST,
				bcc: ADDRESS_LIST,
				subject: { type: "string", description: "Replaces the subject of what is copied." },
				client_id: { type: ["string", "null"] },
				project_id: { type: ["string", "null"] },
			},
			required: ["account_id"],
			additionalProperties: false,
		},
		handler: async (args) =>
			styled.createStyledDraft({
				accountId: String(args.account_id),
				from:
					args.from_kind !== undefined && args.from_id !== undefined
						? { kind: String(args.from_kind) as StyledSourceKind, id: String(args.from_id) }
						: null,
				to: addresses(args.to),
				cc: addresses(args.cc),
				bcc: addresses(args.bcc),
				...(args.subject !== undefined ? { subject: String(args.subject) } : {}),
				clientId: (args.client_id as string | null) ?? null,
				projectId: (args.project_id as string | null) ?? null,
				actor: "agent",
			}),
	},
	{
		name: "mail.outbox.list",
		title: "List the outbox",
		description:
			"Every composed message with its state: draft, pending (waiting for a person), queued, " +
			"sending, sent or failed, newest change first. styled is true for one laid out on the canvas.",
		readOnly: true,
		requiresConfirmation: false,
		inputSchema: {
			type: "object",
			properties: {
				account_id: { type: "string" },
				states: { type: "array", items: { type: "string", enum: OUTBOX_STATES } },
				limit: { type: "integer", minimum: 1, maximum: 500 },
			},
			additionalProperties: false,
		},
		handler: async (args) =>
			outbox.list({
				...(args.account_id !== undefined ? { accountId: String(args.account_id) } : {}),
				...(Array.isArray(args.states) ? { states: args.states as MailOutboxState[] } : {}),
				...(args.limit !== undefined ? { limit: Number(args.limit) } : {}),
			}),
	},
	{
		name: "mail.outbox.get",
		title: "Read an outbox message",
		description:
			"One composed message in full, including its state and any error. For a plain mail bodyMarkdown " +
			"is the body in the same Markdown subset body_markdown writes, so read it, change it and send it " +
			"back with mail.outbox.update. A reply's quoted original is in it as `> ` lines. For a styled " +
			"mail (styled is true) there is no bodyMarkdown: layout is the canvas it is laid out on, and the " +
			"body is compiled from that, so change the layout and send it back the same way.",
		readOnly: true,
		requiresConfirmation: false,
		inputSchema: {
			type: "object",
			properties: { id: { type: "string" } },
			required: ["id"],
			additionalProperties: false,
		},
		handler: async (args) => outbox.get(String(args.id)),
	},
	{
		name: "mail.draft",
		title: "Write a draft",
		description:
			"Writes a draft and opens it in the editor for a person. Nothing is sent. Give the body as " +
			"exactly one of body_text (plain text, no formatting) or body_markdown (bold, italic, " +
			"underline, lists, links, quotes); either is turned into HTML in the house style. Use it for a new mail. To answer a received message " +
			"use mail.reply, which works out the recipients, subject and quote itself; " +
			"reply_to_message_id here only threads a draft whose addresses you chose. To send the " +
			"draft ask with mail.send. For a mail laid out on the canvas use mail.styled.create instead. " +
			"document_ids attach documents, of any kind of file.",
		readOnly: false,
		requiresConfirmation: false,
		inputSchema: {
			type: "object",
			properties: {
				account_id: { type: "string" },
				to: ADDRESS_LIST,
				cc: ADDRESS_LIST,
				bcc: ADDRESS_LIST,
				subject: { type: "string" },
				body_text: { type: "string", description: "Plain text. Exactly one of body_text or body_markdown." },
				body_markdown: {
					type: "string",
					description: "The body as " + MARKDOWN_SUBSET + " Exactly one of body_text or body_markdown.",
				},
				reply_to_message_id: { type: ["string", "null"], description: "A mail.messages id." },
				client_id: { type: ["string", "null"] },
				project_id: { type: ["string", "null"] },
				document_ids: { type: "array", items: { type: "string" } },
			},
			required: ["account_id", "to", "subject"],
			additionalProperties: false,
		},
		handler: async (args) => {
			const input: MailDraftInput = {
				accountId: String(args.account_id),
				to: addresses(args.to),
				cc: addresses(args.cc),
				bcc: addresses(args.bcc),
				subject: String(args.subject),
				...(args.body_text !== undefined ? { bodyText: String(args.body_text) } : {}),
				...(args.body_markdown !== undefined ? { bodyMarkdown: String(args.body_markdown) } : {}),
				replyToMessageId: (args.reply_to_message_id as string | null) ?? null,
				clientId: (args.client_id as string | null) ?? null,
				projectId: (args.project_id as string | null) ?? null,
				documentIds: Array.isArray(args.document_ids) ? args.document_ids.map(String) : [],
				actor: "agent",
			};
			return outbox.createDraft(input);
		},
	},
	{
		name: "mail.reply",
		title: "Reply to a message",
		description:
			"Writes a reply to a received message the way the Reply button does, from the new text " +
			"alone. Juno works out the recipients (the sender, or Reply-To), the Re: subject, the " +
			"threading headers and the client, and puts the original quoted under your text. Read " +
			"the thread first with mail.threads.get and mail.messages.body, then pass the id of the " +
			"message you are answering. Give your text as exactly one of body_text (plain text) or " +
			"body_markdown (bold, italic, underline, lists, links), never HTML, and only your part: do " +
			"not repeat the quote. mode reply_all keeps everyone on the original, and forward needs " +
			"a to and carries no attachments; mail.forward carries them. It writes a draft and opens it in the editor for a person. Nothing is sent: to send " +
			"it ask with mail.send. A reply is always plain; a styled mail is never a reply.",
		readOnly: false,
		requiresConfirmation: false,
		inputSchema: {
			type: "object",
			properties: {
				message_id: { type: "string", description: "A mail.messages id, the message being answered." },
				body_text: {
					type: "string",
					description: "The new text, plain, without the quoted original. Exactly one of body_text or body_markdown.",
				},
				body_markdown: {
					type: "string",
					description:
						"The new text as " + MARKDOWN_SUBSET + " Without the quoted original. Exactly one of body_text or body_markdown.",
				},
				mode: { type: "string", enum: ["reply", "reply_all", "forward"], description: "Default reply." },
				to: { ...ADDRESS_LIST, description: "Only to replace the worked-out recipients. Required for a forward." },
				cc: { ...ADDRESS_LIST, description: "Only to replace the worked-out Cc." },
				bcc: ADDRESS_LIST,
				include_quote: { type: "boolean", description: "Default true." },
				document_ids: { type: "array", items: { type: "string" } },
			},
			required: ["message_id"],
			additionalProperties: false,
		},
		handler: async (args) =>
			outbox.createReply({
				messageId: String(args.message_id),
				...(args.body_text !== undefined ? { bodyText: String(args.body_text) } : {}),
				...(args.body_markdown !== undefined ? { bodyMarkdown: String(args.body_markdown) } : {}),
				...(args.mode === "reply" || args.mode === "reply_all" || args.mode === "forward"
					? { mode: args.mode }
					: {}),
				...(args.to !== undefined ? { to: addresses(args.to) } : {}),
				...(args.cc !== undefined ? { cc: addresses(args.cc) } : {}),
				...(args.bcc !== undefined ? { bcc: addresses(args.bcc) } : {}),
				...(args.include_quote !== undefined ? { includeQuote: Boolean(args.include_quote) } : {}),
				documentIds: Array.isArray(args.document_ids) ? args.document_ids.map(String) : [],
				actor: "agent",
			}),
	},
	{
		name: "mail.forward",
		title: "Forward a message with its attachments",
		description:
			"Writes a forward of a received message as a draft: the Fw: subject, your text, the original quoted " +
			"under it, and a copy of every attachment the original came with (inline pictures left out). Pass " +
			"attachment_ids to send only some, or include_attachments false for none. Refused when the files are " +
			"over 25 MB together. Give your text as exactly one of body_text or body_markdown, the same subset as " +
			"mail.draft. It opens in the editor for a person and nothing is sent: ask with mail.send. Always " +
			"plain; a styled mail is never a forward.",
		readOnly: false,
		requiresConfirmation: false,
		inputSchema: {
			type: "object",
			properties: {
				message_id: { type: "string", description: "A mail.messages id, the message being passed on." },
				to: { ...ADDRESS_LIST, description: "Who it goes to." },
				cc: ADDRESS_LIST,
				bcc: ADDRESS_LIST,
				body_text: { type: "string", description: "Your text, plain, without the quoted original." },
				body_markdown: { type: "string", description: "Your text as Markdown, the subset of mail.draft." },
				include_attachments: { type: "boolean", description: "Default true." },
				attachment_ids: {
					type: "array",
					items: { type: "string" },
					description: "Only these attachments of the message, from mail.messages.get.",
				},
			},
			required: ["message_id", "to"],
			additionalProperties: false,
		},
		handler: async (args) =>
			outboxFiles.forward({
				messageId: String(args.message_id),
				to: addresses(args.to),
				...(args.cc !== undefined ? { cc: addresses(args.cc) } : {}),
				...(args.bcc !== undefined ? { bcc: addresses(args.bcc) } : {}),
				...(args.body_text !== undefined ? { bodyText: String(args.body_text) } : {}),
				...(args.body_markdown !== undefined ? { bodyMarkdown: String(args.body_markdown) } : {}),
				...(args.include_attachments !== undefined ? { includeAttachments: args.include_attachments !== false } : {}),
				...(Array.isArray(args.attachment_ids) ? { attachmentIds: args.attachment_ids.map(String) } : {}),
				actor: "agent",
			}),
	},
	{
		name: "mail.send",
		title: "Ask to send a draft",
		description:
			"Asks for a draft to be sent. It does not send: the request waits under Agent in Juno, " +
			"where a person reads the whole message and approves or rejects it, and nothing appears " +
			"in the mail screen. The draft has to be complete (a recipient, a subject, some text or " +
			"an attachment) or the request is refused at once. If the draft is edited after you ask, " +
			"the approval is refused and you have to ask again. Returns pending. This is the one way to " +
			"send: a plain draft and a styled one are both sent with it.",
		readOnly: false,
		requiresConfirmation: true,
		inputSchema: {
			type: "object",
			properties: { id: { type: "string", description: "A draft's id, from mail.draft or mail.outbox.list." } },
			required: ["id"],
			additionalProperties: false,
		},
		prepare: (args) => outbox.reviewForSend(String(args.id)),
		verify: (args, seal) => outbox.verifyDraftUnchanged(String(args.id), seal),
		handler: async (args) => outbox.requestSend(String(args.id)),
	},
	{
		name: "mail.outbox.update",
		title: "Edit a draft",
		description:
			"Changes a draft that has not been sent: its recipients, subject or body. Only the fields you pass " +
			"change, and a list you pass replaces the whole list. The body of a plain mail is one of body_text " +
			"(plain text) or body_markdown (bold, italic, underline, lists, links; read the current one from " +
			"bodyMarkdown on mail.outbox.get), never both, and it replaces the whole body. It is turned into " +
			"HTML in the house style. The body of a styled mail is its layout: pass layout with the whole " +
			"canvas, read from layout on mail.outbox.get, and never a body with it. A layout on a plain draft " +
			"makes it a styled mail, which a reply cannot become. A draft, a message waiting for approval and one that failed can be changed; " +
			"one waiting for approval becomes a draft again, so ask with mail.send once more. A message that is " +
			"queued, sending or sent is refused. " +
			"Nothing is sent; to send it ask with mail.send. Find the id with mail.outbox.list.",
		readOnly: false,
		requiresConfirmation: true,
		inputSchema: {
			type: "object",
			properties: {
				id: { type: "string", description: "A draft's id, from mail.draft or mail.outbox.list." },
				to: ADDRESS_LIST,
				cc: ADDRESS_LIST,
				bcc: ADDRESS_LIST,
				subject: { type: "string" },
				body_text: { type: "string", description: "Plain text. Not together with body_markdown." },
				body_markdown: {
					type: "string",
					description: "The whole new body as " + MARKDOWN_SUBSET + " Not together with body_text.",
				},
				layout: LAYOUT_SCHEMA,
				client_id: { type: ["string", "null"] },
				project_id: { type: ["string", "null"] },
				document_ids: { type: "array", items: { type: "string" }, description: "Replaces the attached documents." },
			},
			required: ["id"],
			additionalProperties: false,
		},
		handler: async (args) =>
			outbox.updateDraft(String(args.id), {
				...(args.to !== undefined ? { to: addresses(args.to) } : {}),
				...(args.cc !== undefined ? { cc: addresses(args.cc) } : {}),
				...(args.bcc !== undefined ? { bcc: addresses(args.bcc) } : {}),
				...(args.subject !== undefined ? { subject: String(args.subject) } : {}),
				...(args.body_text !== undefined ? { bodyText: String(args.body_text) } : {}),
					...(args.body_markdown !== undefined ? { bodyMarkdown: String(args.body_markdown) } : {}),
				...(args.layout !== undefined ? { layout: args.layout as MailLayout } : {}),
				...(args.client_id !== undefined ? { clientId: args.client_id as string | null } : {}),
				...(args.project_id !== undefined ? { projectId: args.project_id as string | null } : {}),
				...(Array.isArray(args.document_ids) ? { documentIds: args.document_ids.map(String) } : {}),
			}),
	},
	{
		name: "mail.outbox.delete",
		title: "Delete an outbox message",
		description:
			"Deletes a draft, or a message that is waiting or has failed, so it will not be sent. A message " +
			"that is being sent or has been sent stays as a record and is refused. A person approves the " +
			"deletion in the app first.",
		readOnly: false,
		requiresConfirmation: true,
		inputSchema: {
			type: "object",
			properties: { id: { type: "string", description: "A message id, from mail.outbox.list." } },
			required: ["id"],
			additionalProperties: false,
		},
		handler: async (args) => outbox.remove(String(args.id)),
	},
	{
		name: "mail.outbox.delete_many",
		title: "Delete several outbox messages",
		description:
			"Deletes several drafts or waiting or failed messages in one go, as one request listing every id. " +
			"Each is deleted or refused on its own: one being sent or already sent stays as a record and is " +
			"named in refused with the reason. A person approves the deletion in the app first.",
		readOnly: false,
		requiresConfirmation: true,
		inputSchema: {
			type: "object",
			properties: {
				ids: {
					type: "array",
					items: { type: "string" },
					minItems: 1,
					description: "The message ids, from mail.outbox.list.",
				},
			},
			required: ["ids"],
			additionalProperties: false,
		},
		handler: async (args) => outbox.removeMany((args.ids as unknown[]).map(String)),
	},
	{
		name: "mail.outbox.attach_project_file",
		title: "Attach a project's file to a draft",
		description:
			"Copies one of a project's files onto a draft: a drawing, a photo, a price sheet. The draft must " +
			"not have gone yet. Nothing is sent; ask with mail.send. Documents are attached with document_ids " +
			"on mail.draft or mail.outbox.update instead. Find the file with projects.list_assets.",
		readOnly: false,
		requiresConfirmation: true,
		inputSchema: {
			type: "object",
			properties: {
				outbox_id: { type: "string", description: "The draft's id, from mail.draft or mail.outbox.list." },
				asset_id: { type: "string", description: "The project file's id, from projects.list_assets." },
			},
			required: ["outbox_id", "asset_id"],
			additionalProperties: false,
		},
		handler: async (args) => outboxFiles.addFromProject(String(args.outbox_id), String(args.asset_id)),
	},
	{
		name: "mail.outbox.attach_from_mail",
		title: "Attach a received file to a draft",
		description:
			"Copies an attachment of a received mail onto a draft, straight from the message: no need to keep " +
			"it as a document first. Any kind of file, at most 25 MB. The draft must not have gone yet. Nothing " +
			"is sent; ask with mail.send. Find the attachment with mail.messages.get or mail.threads.get. To " +
			"pass a whole message on with its files use mail.forward.",
		readOnly: false,
		requiresConfirmation: true,
		inputSchema: {
			type: "object",
			properties: {
				outbox_id: { type: "string", description: "The draft's id, from mail.draft or mail.outbox.list." },
				attachment_id: { type: "string", description: "The received attachment's id." },
			},
			required: ["outbox_id", "attachment_id"],
			additionalProperties: false,
		},
		handler: async (args) => outboxFiles.addFromReceived(String(args.outbox_id), String(args.attachment_id)),
	},
];
