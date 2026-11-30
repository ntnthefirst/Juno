/**
 * Styled mail: a mail laid out on the canvas, and what a new one starts from.
 *
 * A styled mail is an ordinary draft in the outbox whose body is compiled from
 * a canvas (decision 85, ./mail-outbox.ts). There is no template that is
 * filled and sent in one step any more. A new styled mail is a copy of an
 * earlier one, a draft or one that was sent, or of a saved design, which is
 * what a row of `mail_templates` is now, or it starts empty. Then it is edited
 * and sent like any draft.
 *
 * A saved design may declare inputs, written `{{document.<key>}}`. Nothing
 * asks for those any more, so a copy has each written out as the input's
 * starting value, or its label when it has none, for the person to write over
 * in place. The five variables a message fills in when it is sent
 * (shared/mail-variables.ts) are left as they are.
 */
import { and, asc, desc, eq, inArray, isNotNull, isNull, sql } from "drizzle-orm";
import type {
	MailAddress,
	MailBlock,
	MailLayout,
	MailOutboxMessage,
	MailTemplate,
	StyledDraftInput,
	StyledSource,
	StyledSourceDetail,
	StyledSourceKind,
	StyledSourcePage,
	StyledSourcePreview,
	StyledSourceQuery,
	TemplateInput,
} from "../../shared/types";
import { getDb, type Db } from "../db";
import { LOCAL_OWNER_ID } from "../db/columns";
import { mailOutbox, mailTemplates } from "../db/schema";
import { formatDate } from "./document-context";
import { htmlToText } from "./mail-html";
import {
	canvasDocument,
	compileLayout,
	defaultText,
	emptyBox,
	emptyLayout,
	layoutFromHtml,
	normaliseLayout,
	parseLayout,
} from "./mail-layout";
import * as outbox from "./mail-outbox";
import * as templates from "./mail-templates";
import { chipsToTokens } from "../../shared/mail-variables";
import { escapeHtml } from "./template-render";

/** Written for a person and for an agent, so both adapters can show `message` as it is. */
export class StyledSourceError extends Error {
	readonly code = "styled-source";
	constructor(message: string) {
		super(message);
		this.name = "StyledSourceError";
	}
}

const KINDS: StyledSourceKind[] = ["draft", "sent", "design"];

/** The states a styled mail is offered in: one still being written, and one that went. */
const DRAFT_STATES = ["draft", "pending", "failed"];
const SOURCE_STATES = [...DRAFT_STATES, "sent"];

const DEFAULT_PAGE = 24;
const MAX_PAGE = 100;

function firstAddress(json: string): MailAddress | null {
	try {
		const value: unknown = JSON.parse(json);
		if (!Array.isArray(value)) return null;
		const first = value.find(
			(entry): entry is MailAddress =>
				typeof entry === "object" && entry !== null && typeof (entry as MailAddress).address === "string",
		);
		return first ? { name: first.name ?? null, address: first.address } : null;
	} catch {
		return null;
	}
}

function styledRows() {
	return and(
		eq(mailOutbox.ownerId, LOCAL_OWNER_ID),
		isNull(mailOutbox.deletedAt),
		isNotNull(mailOutbox.layoutJson),
		inArray(mailOutbox.state, SOURCE_STATES),
	);
}

function designRows() {
	return and(
		eq(mailTemplates.ownerId, LOCAL_OWNER_ID),
		isNull(mailTemplates.deletedAt),
		isNull(mailTemplates.hiddenAt),
	);
}

/**
 * The Start from list: styled mails, newest first, and after them the saved
 * designs in the order they always had. One bounded page at a time; the
 * cursor is how far into that one list the page before got.
 */
export async function styledSources(query: StyledSourceQuery = {}, db: Db = getDb()): Promise<StyledSourcePage> {
	const limit = Math.min(Math.max(Math.trunc(query.limit ?? DEFAULT_PAGE), 1), MAX_PAGE);
	const offset = query.cursor ? Number.parseInt(query.cursor, 10) : 0;
	if (!Number.isInteger(offset) || offset < 0) {
		throw new StyledSourceError("That cursor is not one this list gave out. Leave it out to start from the top.");
	}

	const mails = db.select({ n: sql<number>`count(*)` }).from(mailOutbox).where(styledRows()).get()?.n ?? 0;
	const designs = db.select({ n: sql<number>`count(*)` }).from(mailTemplates).where(designRows()).get()?.n ?? 0;

	const items: StyledSource[] = [];
	if (offset < mails) {
		// What it was last: the moment it went, or the last edit of one still being written.
		const when = sql`coalesce(${mailOutbox.sentAt}, ${mailOutbox.updatedAt})`;
		const rows = db
			.select({
				id: mailOutbox.id,
				state: mailOutbox.state,
				subject: mailOutbox.subject,
				toJson: mailOutbox.toJson,
				sentAt: mailOutbox.sentAt,
				updatedAt: mailOutbox.updatedAt,
			})
			.from(mailOutbox)
			.where(styledRows())
			.orderBy(desc(when), desc(mailOutbox.id))
			.limit(limit)
			.offset(offset)
			.all();
		for (const row of rows) {
			items.push({
				kind: row.state === "sent" ? "sent" : "draft",
				id: row.id,
				name: row.subject,
				firstRecipient: firstAddress(row.toJson),
				sentAt: row.state === "sent" ? row.sentAt : null,
				updatedAt: row.updatedAt,
			});
		}
	}
	if (items.length < limit) {
		const rows = db
			.select({ id: mailTemplates.id, name: mailTemplates.name, updatedAt: mailTemplates.updatedAt })
			.from(mailTemplates)
			.where(designRows())
			.orderBy(asc(mailTemplates.sortOrder), asc(mailTemplates.name), asc(mailTemplates.id))
			.limit(limit - items.length)
			.offset(Math.max(offset - mails, 0))
			.all();
		for (const row of rows) {
			items.push({ kind: "design", id: row.id, name: row.name, firstRecipient: null, sentAt: null, updatedAt: row.updatedAt });
		}
	}

	const next = offset + items.length;
	return { items, nextCursor: next < mails + designs ? String(next) : null };
}

/* --------------------------------------------- a saved design, written out */

/** What stands where an input was: its starting value, or its label to write over. */
function standIn(input: TemplateInput): string {
	const value = (input.defaultValue ?? "").trim();
	if (!value) return input.label.trim() || input.key;
	return input.kind === "date" ? formatDate(value) : value;
}

/** A picture input's starting address, or nothing, which is the editor's empty picture. */
function pictureOf(input: TemplateInput): string {
	const value = (input.defaultValue ?? "").trim();
	return /^https:\/\//i.test(value) || /^data:image\//i.test(value) ? value : "";
}

function escapeRegExp(value: string): string {
	return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/**
 * A text with every one of the design's inputs written out. A line that was
 * kept only while an input had a value is kept, since every input now has
 * something standing in it, and a line kept only while one was empty goes.
 */
function writeOut(text: string, inputs: TemplateInput[], encode: (value: string) => string): string {
	let out = text;
	for (const input of inputs) {
		const path = `document\\.${escapeRegExp(input.key)}`;
		const value = input.kind === "image" ? pictureOf(input) : standIn(input);
		out = out
			.replace(new RegExp(`\\{\\{#unless\\s+${path}\\s*\\}\\}[\\s\\S]*?\\{\\{/unless\\}\\}`, "g"), "")
			.replace(new RegExp(`\\{\\{#if\\s+${path}\\s*\\}\\}([\\s\\S]*?)\\{\\{/if\\}\\}`, "g"), "$1")
			.replace(new RegExp(`\\{\\{&?\\s*${path}\\s*\\}\\}`, "g"), () => encode(value));
	}
	return out;
}

function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** An input block as what it showed: a picture for a picture input, a paragraph for anything else. */
function fieldAsBlock(block: Extract<MailBlock, { kind: "field" }>, inputs: TemplateInput[]): MailBlock {
	const input = inputs.find((entry) => entry.key === block.inputKey);
	const common = { id: block.id, grow: block.grow, alignSelf: block.alignSelf, hidden: block.hidden, actions: block.actions };
	if (input?.kind === "image") {
		return { ...common, kind: "image", src: pictureOf(input), alt: input.label, width: null, align: block.text.align, box: block.box };
	}
	return {
		...common,
		kind: "text",
		tag: "p",
		html: escapeHtml(input ? standIn(input) : block.inputKey),
		text: block.text,
		box: block.box,
	};
}

/**
 * Walks a canvas as the plain tree it is stored as. An input block becomes an
 * ordinary block, and every string has the inputs written out: escaped where
 * the string is markup (`html`), as typed everywhere else, because a heading,
 * a label and an address are escaped by the compiler on their way out.
 */
function writeOutTree(value: unknown, inputs: TemplateInput[], key = ""): unknown {
	if (typeof value === "string") return writeOut(value, inputs, key === "html" ? escapeHtml : (text) => text);
	if (Array.isArray(value)) return value.map((entry) => writeOutTree(entry, inputs, key));
	if (!isRecord(value)) return value;
	if (value.kind === "field" && typeof value.inputKey === "string") {
		const block = value as unknown as Extract<MailBlock, { kind: "field" }>;
		return fieldAsBlock({ ...block, text: block.text ?? defaultText(), box: block.box ?? emptyBox() }, inputs);
	}
	return Object.fromEntries(Object.entries(value).map(([name, entry]) => [name, writeOutTree(entry, inputs, name)]));
}

/**
 * The canvas a copy of a saved design gets. One written as HTML before the
 * canvas existed is read into a canvas here, the way the code view reads it.
 */
function designLayout(design: MailTemplate): MailLayout {
	const source = design.layout
		? writeOutTree(design.layout, design.inputs)
		: layoutFromHtml(writeOut(design.bodyHtml, design.inputs, escapeHtml));
	const layout = normaliseLayout(source);
	if (!layout) throw new StyledSourceError(`"${design.name}" has a layout that cannot be read, so it cannot be copied.`);
	return layout;
}

/* ------------------------------------------------------- one source, read */

function requireKind(kind: string): StyledSourceKind {
	if (!KINDS.includes(kind as StyledSourceKind)) {
		throw new StyledSourceError(`"${kind}" is not something a styled mail starts from. Use draft, sent or design.`);
	}
	return kind as StyledSourceKind;
}

function styledRow(kind: "draft" | "sent", id: string, db: Db) {
	const row = db
		.select()
		.from(mailOutbox)
		.where(and(eq(mailOutbox.id, id), styledRows()))
		.get();
	const matches = row && (kind === "sent" ? row.state === "sent" : DRAFT_STATES.includes(row.state));
	if (!row || !matches) {
		throw new StyledSourceError(
			kind === "sent"
				? "That is not a styled mail that was sent. Find one with the Start from list."
				: "That is not a styled draft. Find one with the Start from list.",
		);
	}
	return row;
}

async function requireDesign(id: string, db: Db): Promise<MailTemplate> {
	const design = await templates.get(id, db);
	if (!design) throw new StyledSourceError("That saved design does not exist.");
	return design;
}

/** One source in full: its subject and the canvas a copy of it starts with. */
export async function styledSource(
	kind: StyledSourceKind,
	id: string,
	db: Db = getDb(),
): Promise<StyledSourceDetail> {
	if (requireKind(kind) === "design") {
		const design = await requireDesign(id, db);
		return {
			kind,
			id,
			subject: writeOut(design.subject, design.inputs, (text) => text).trim(),
			layout: designLayout(design),
		};
	}
	const row = styledRow(kind as "draft" | "sent", id, db);
	const layout = parseLayout(row.layoutJson);
	if (!layout) throw new StyledSourceError("That mail has a layout that cannot be read, so it cannot be copied.");
	return { kind, id, subject: row.subject, layout };
}

/**
 * A source as the message it is, for the card in the Start from list. A mail
 * shows what was written or sent; a design shows what a copy of it would be.
 */
export async function styledPreview(
	kind: StyledSourceKind,
	id: string,
	db: Db = getDb(),
): Promise<StyledSourcePreview> {
	if (requireKind(kind) === "design") {
		const layout = designLayout(await requireDesign(id, db));
		return { bodyHtml: canvasDocument(layout), bodyText: htmlToText(chipsToTokens(compileLayout(layout))) };
	}
	const row = styledRow(kind as "draft" | "sent", id, db);
	return { bodyHtml: row.bodyHtml ?? "", bodyText: row.bodyText };
}

/**
 * A new styled mail: a draft with a copy of the source's canvas and subject,
 * or an empty canvas. The recipients are never copied, because who an earlier
 * mail went to says nothing about who this one is for. It is a draft like any
 * other afterwards, and never a reply.
 */
export async function createStyledDraft(input: StyledDraftInput, db: Db = getDb()): Promise<MailOutboxMessage> {
	const source = input.from ? await styledSource(input.from.kind, input.from.id, db) : null;
	return outbox.createDraft(
		{
			accountId: input.accountId,
			to: input.to ?? [],
			...(input.cc ? { cc: input.cc } : {}),
			...(input.bcc ? { bcc: input.bcc } : {}),
			subject: input.subject ?? source?.subject ?? "",
			// A deep copy, so the new mail shares nothing with what it was made from.
			layout: source ? structuredClone(source.layout) : emptyLayout(),
			clientId: input.clientId ?? null,
			projectId: input.projectId ?? null,
			...(input.actor ? { actor: input.actor } : {}),
		},
		db,
	);
}

/** Takes a saved design out of the Start from list. Nothing is deleted. */
export async function hideDesign(id: string, db: Db = getDb()): Promise<MailTemplate> {
	return templates.hide(id, db);
}
