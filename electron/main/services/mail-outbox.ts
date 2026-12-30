/**
 * The outbox: drafts, the way a message is queued, and the queue the sender
 * reads.
 *
 * There is one way to send: a draft, through `requestSend`. A person reaches
 * it by pressing Send in the editor, and an agent by asking with `mail.send`,
 * which parks under Agent until a person approves it (.claude/rules/mcp.md
 * section 4). The sender in ./mail-send.ts reads `queued` and nothing else.
 * `pending` is a state older versions wrote for a message an agent had asked
 * to send; nothing writes it any more, and such a row opens in the editor like
 * a draft.
 *
 * A draft is plain or styled (decision 85). A styled one carries the canvas it
 * is laid out on in `layout_json`, and its HTML is compiled from that on every
 * write, so nothing below this file learns a canvas exists. A styled mail is
 * never a reply or a forward.
 *
 * Decision 9 still holds here: an invoice nudge carries a title and an amount
 * typed by the owner, and Juno never numbers or issues one.
 */
import { and, asc, desc, eq, inArray, isNotNull, isNull, lte, or, sql } from "drizzle-orm";
import type {
	MailAddress,
	MailDraftInput,
	MailDraftPatch,
	MailOutboxAttachment,
	MailOutboxCounts,
	MailOutboxManyResult,
	MailFileKeep,
	MailOutboxFile,
	MailMessageClient,
	MailOutboxListQuery,
	MailOutboxListRow,
	MailOutboxMessage,
	MailOutboxState,
	MailThreadOutgoing,
	MailReplyInput,
	MailReplyMode,
	MailReplySeed,
	MailLayout,
} from "../../shared/types";
import { getDb, type Db } from "../db";
import { now, uuidv7 } from "../db/columns";
import {
	clients,
	documents,
	mailAccounts,
	mailMessages,
	mailOutbox,
	mailOutboxAttachments,
	mailOutboxClients,
	mailOutboxFiles,
	mailThreads,
} from "../db/schema";
import { isPdfName } from "../../shared/mime";
import { formatDateTime } from "./document-context";
import { EMPTY_LINE } from "../../shared/mail-lines";
import { signBody } from "../../shared/signature";
import { originalFilesOf } from "./mail-original-files";
import { htmlToText, quoteForReply, quoteHtmlForReply, textToHtml } from "./mail-html";
import * as accountantHandoffs from "./accountant-handoffs";
import { announceAll, closeForSentDraft } from "./agent-actions";
import { fillVariables, chipsToTokens, missingMessage, variablesUsed } from "../../shared/mail-variables";
import { valuesFor } from "./mail-blocks";
import { clientsFor } from "./mail-recipients";
import { htmlToMarkdown, markdownToHtml } from "./mail-markdown";
import { utcMoment } from "./mail-snooze";
import * as watches from "./mail-watches";
import { formatMoment } from "../../shared/mail-times";
import { canvasDocument, compileLayout, normaliseLayout, parseLayout, serialiseLayout } from "./mail-layout";
import { VARIABLE_NAMES } from "../../shared/mail-variables";

export type Actor = "user" | "agent";

export interface CalendarPart {
	method: "REQUEST" | "CANCEL";
	content: string;
}

/** Written for a person and for an agent, so both adapters can show `message` as it is. */
export class MailBodyError extends Error {
	readonly code = "invalid-body";
	constructor(message: string) {
		super(message);
		this.name = "MailBodyError";
	}
}

/** Refused for the window and for an agent alike: a styled mail starts a conversation, it never answers one. */
export class MailStyledReplyError extends Error {
	readonly code = "styled-reply";
	constructor() {
		super(
			"A styled mail cannot be a reply or a forward. Write the answer as a plain mail, or start a new styled mail to the same people.",
		);
		this.name = "MailStyledReplyError";
	}
}

const ONE_BODY =
	"Pass body_text for plain text or body_markdown for bold, italic, underline, lists and links, not both.";

const LAYOUT_ALONE =
	"A styled mail's body is its layout. Pass layout alone, without body_text, body_markdown or HTML.";

const PLAIN_STAYS_PLAIN =
	"A plain mail cannot be given a layout afterwards. Delete it and start a new styled mail instead.";

const STYLED_BODY =
	"This is a styled mail, so its body is its layout. Pass layout to change it, with mail.outbox.get to read the current one.";

/**
 * A message body is written one way: as plain text, as the Markdown subset, as
 * HTML from the window, or as a canvas.
 */
function assertOneBody(input: {
	bodyText?: string | null;
	bodyHtml?: string | null;
	bodyMarkdown?: string;
	layout?: MailLayout | null;
}): void {
	const plain = input.bodyText !== undefined || Boolean(input.bodyHtml) || input.bodyMarkdown !== undefined;
	if (input.layout && plain) throw new MailBodyError(LAYOUT_ALONE);
	if (input.bodyMarkdown === undefined) return;
	if (input.bodyText !== undefined || input.bodyHtml) throw new MailBodyError(ONE_BODY);
}

/**
 * What a canvas is stored as: the canvas itself, the whole message it compiles
 * to, and the text twin of that. A variable typed on the canvas stays a
 * {{name}} token in all three and takes its value when the message is sent.
 */
function styledBody(layout: MailLayout): { layoutJson: string; bodyHtml: string; bodyText: string } {
	const normalised = normaliseLayout(layout);
	const layoutJson = normalised ? serialiseLayout(normalised) : null;
	if (!normalised || !layoutJson) throw new MailBodyError("That layout could not be read. Nothing was saved.");
	return {
		layoutJson,
		bodyHtml: canvasDocument(normalised),
		bodyText: htmlToText(chipsToTokens(compileLayout(normalised))),
	};
}

/**
 * Fired whenever a message reaches the queue, so the sender can run at once
 * rather than on its next tick. The sender subscribes; nothing here knows it.
 */
const queuedListeners = new Set<() => void>();

export function onQueued(listener: () => void): () => void {
	queuedListeners.add(listener);
	return () => queuedListeners.delete(listener);
}

function notifyQueued(): void {
	for (const listener of queuedListeners) listener();
}

/**
 * Fired whenever a row changes outside the sender's own lifecycle: a draft
 * saved or edited, a message returned to a draft, retried, approved or removed. The
 * sender publishes `sending`, `sent`, `failed` and the Sent-folder append
 * itself in ./mail-send.ts; this covers everything else `mail.outboxChanged`
 * also needs to reach the window for, which used to be nothing, so a draft
 * autosaved in the background never showed up in an open outbox list.
 */
const changeListeners = new Set<(message: MailOutboxMessage) => void>();

export function onChange(listener: (message: MailOutboxMessage) => void): () => void {
	changeListeners.add(listener);
	return () => changeListeners.delete(listener);
}

function notifyChanged(message: MailOutboxMessage): void {
	for (const listener of changeListeners) listener(message);
}

/**
 * Fired when an agent has written a draft, so the window can open it in the
 * editor the way it would open one a person started. Nothing here sends it.
 */
const agentDraftListeners = new Set<(message: MailOutboxMessage) => void>();

export function onAgentDraft(listener: (message: MailOutboxMessage) => void): () => void {
	agentDraftListeners.add(listener);
	return () => agentDraftListeners.delete(listener);
}

type Row = typeof mailOutbox.$inferSelect;

const STATES: MailOutboxState[] = ["draft", "pending", "queued", "sending", "sent", "failed"];

function parseAddresses(json: string): MailAddress[] {
	try {
		const value: unknown = JSON.parse(json);
		return Array.isArray(value)
			? value.filter(
					(v): v is MailAddress =>
						typeof v === "object" && v !== null && typeof (v as MailAddress).address === "string",
				)
			: [];
	} catch {
		return [];
	}
}

function parseReferences(json: string): string[] {
	try {
		const value: unknown = JSON.parse(json);
		return Array.isArray(value) ? value.filter((v): v is string => typeof v === "string") : [];
	} catch {
		return [];
	}
}

function cleanAddresses(list: MailAddress[] | undefined, label: string): MailAddress[] {
	const out: MailAddress[] = [];
	for (const entry of list ?? []) {
		const address = entry.address.trim().toLowerCase();
		if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(address)) {
			throw new Error(`"${entry.address}" in ${label} is not an email address.`);
		}
		if (out.some((a) => a.address === address)) continue;
		out.push({ name: entry.name?.trim() || null, address });
	}
	return out;
}

function attachmentsFor(db: Db, outboxIds: string[]): Map<string, MailOutboxAttachment[]> {
	const out = new Map<string, MailOutboxAttachment[]>();
	if (outboxIds.length === 0) return out;
	const rows = db
		.select()
		.from(mailOutboxAttachments)
		.where(and(inArray(mailOutboxAttachments.outboxId, outboxIds), isNull(mailOutboxAttachments.deletedAt)))
		.orderBy(asc(mailOutboxAttachments.createdAt))
		.all();
	for (const row of rows) {
		const list = out.get(row.outboxId) ?? [];
		list.push({ id: row.id, documentId: row.documentId, filename: row.filename });
		out.set(row.outboxId, list);
	}
	return out;
}

/**
 * Where a file on a message would be kept once sent. Documents is the PDF
 * paperwork (decision 49), so a PDF becomes a document; anything else becomes
 * a file of the message's project, and with no project there is nowhere for it
 * to go. A file that came from a project's files is one already.
 */
export function keepsAs(file: {
	fileName: string;
	sourceAssetId: string | null;
	projectId: string | null;
}): MailFileKeep | null {
	if (file.sourceAssetId) return null;
	if (isPdfName(file.fileName)) return "document";
	return file.projectId ? "project-file" : null;
}

/**
 * Files attached from this machine, by message id. Read here rather than in
 * mail-outbox-files.ts, which writes them and needs this module in turn.
 */
function filesFor(db: Db, outboxIds: string[]): Map<string, MailOutboxFile[]> {
	const out = new Map<string, MailOutboxFile[]>();
	if (outboxIds.length === 0) return out;
	const rows = db
		.select({ file: mailOutboxFiles, projectId: mailOutbox.projectId })
		.from(mailOutboxFiles)
		.innerJoin(mailOutbox, eq(mailOutboxFiles.outboxId, mailOutbox.id))
		.where(and(inArray(mailOutboxFiles.outboxId, outboxIds), isNull(mailOutboxFiles.deletedAt)))
		.orderBy(asc(mailOutboxFiles.createdAt), asc(mailOutboxFiles.id))
		.all();
	for (const { file: row, projectId } of rows) {
		const list = out.get(row.outboxId) ?? [];
		list.push({
			id: row.id,
			fileName: row.fileName,
			mimeType: row.mimeType,
			byteSize: row.byteSize,
			keep: row.keep,
			keepsAs: keepsAs({ fileName: row.fileName, sourceAssetId: row.sourceAssetId, projectId }),
			sourceAssetId: row.sourceAssetId,
			documentId: row.documentId,
			keptAssetId: row.keptAssetId,
			keepError: row.keepError,
		});
		out.set(row.outboxId, list);
	}
	return out;
}

/** Every client each message concerns, by message id. */
function clientsOf(db: Db, outboxIds: string[]): Map<string, MailMessageClient[]> {
	const out = new Map<string, MailMessageClient[]>();
	if (outboxIds.length === 0) return out;
	const rows = db
		.select({
			outboxId: mailOutboxClients.outboxId,
			clientId: mailOutboxClients.clientId,
			clientName: clients.name,
			matchedAddress: mailOutboxClients.matchedAddress,
		})
		.from(mailOutboxClients)
		.innerJoin(clients, eq(clients.id, mailOutboxClients.clientId))
		.where(and(inArray(mailOutboxClients.outboxId, outboxIds), isNull(mailOutboxClients.deletedAt)))
		.orderBy(asc(mailOutboxClients.createdAt))
		.all();
	for (const row of rows) {
		const list = out.get(row.outboxId) ?? [];
		list.push({
			clientId: row.clientId,
			clientName: row.clientName,
			matchedAddress: row.matchedAddress,
		});
		out.set(row.outboxId, list);
	}
	return out;
}

/**
 * Rewrites which clients a message concerns from its addresses, and returns
 * them. Rows that no longer match are soft-deleted rather than removed, like
 * everything else here, so a link that was there is still visible in the file.
 */
async function relinkClients(db: Db, outboxId: string, addresses: string[]): Promise<MailMessageClient[]> {
	const resolved = await clientsFor(addresses, db);
	const stamp = now();
	const existing = db
		.select()
		.from(mailOutboxClients)
		.where(eq(mailOutboxClients.outboxId, outboxId))
		.all();
	db.transaction(() => {
		for (const row of existing) {
			const keep = resolved.find((entry) => entry.clientId === row.clientId);
			if (keep && row.deletedAt === null) continue;
			if (keep) {
				db.update(mailOutboxClients)
					.set({ deletedAt: null, matchedAddress: keep.matchedAddress, updatedAt: stamp })
					.where(eq(mailOutboxClients.id, row.id))
					.run();
			} else if (row.deletedAt === null) {
				db.update(mailOutboxClients)
					.set({ deletedAt: stamp, updatedAt: stamp })
					.where(eq(mailOutboxClients.id, row.id))
					.run();
			}
		}
		for (const entry of resolved) {
			if (existing.some((row) => row.clientId === entry.clientId)) continue;
			db.insert(mailOutboxClients)
				.values({
					outboxId,
					clientId: entry.clientId,
					matchedAddress: entry.matchedAddress,
					createdAt: stamp,
					updatedAt: stamp,
				})
				.run();
		}
	});
	return resolved.map((entry) => ({
		clientId: entry.clientId,
		clientName: entry.clientName,
		matchedAddress: entry.matchedAddress,
	}));
}

function toRecord(
	row: Row,
	clientName: string | null,
	attachments: MailOutboxAttachment[],
	messageClients: MailMessageClient[],
	files: MailOutboxFile[] = [],
): MailOutboxMessage {
	return {
		id: row.id,
		ownerId: row.ownerId,
		createdAt: row.createdAt,
		updatedAt: row.updatedAt,
		deletedAt: row.deletedAt,
		accountId: row.accountId,
		state: row.state as MailOutboxState,
		to: parseAddresses(row.toJson),
		cc: parseAddresses(row.ccJson),
		bcc: parseAddresses(row.bccJson),
		subject: row.subject,
		bodyText: row.bodyText,
		bodyHtml: row.bodyHtml,
		messageId: row.messageId,
		inReplyTo: row.inReplyTo,
		replyToMessageId: row.replyToMessageId,
		threadId: row.threadId,
		clientId: row.clientId,
		clientName,
		clients: messageClients,
		projectId: row.projectId,
		styled: row.layoutJson !== null,
		requestedBy: row.requestedBy as Actor,
		approvedAt: row.approvedAt,
		queuedAt: row.queuedAt,
		sendAfter: row.sendAfter,
		replyWatchDays: row.replyWatchDays,
		replyWatchUntil: row.replyWatchUntil,
		attempts: row.attempts,
		lastError: row.lastError,
		sentAt: row.sentAt,
		appendedToSentAt: row.appendedToSentAt,
		appendError: row.appendError,
		attachments,
		files,
	};
}

function requireRow(id: string, db: Db): Row {
	const row = db
		.select()
		.from(mailOutbox)
		.where(and(eq(mailOutbox.id, id), isNull(mailOutbox.deletedAt)))
		.get();
	if (!row) throw new Error("That message does not exist.");
	return row;
}

/** The stored body as the Markdown subset, so an agent can read its formatting and write it back. */
function markdownOf(row: { bodyText: string; bodyHtml: string | null }): string {
	return htmlToMarkdown(row.bodyHtml || textToHtml(row.bodyText));
}

export async function get(id: string, db: Db = getDb()): Promise<MailOutboxMessage | null> {
	const row = db
		.select({ outbox: mailOutbox, clientName: clients.name })
		.from(mailOutbox)
		.leftJoin(clients, eq(mailOutbox.clientId, clients.id))
		.where(and(eq(mailOutbox.id, id), isNull(mailOutbox.deletedAt)))
		.get();
	if (!row) return null;
	return {
		...toRecord(
			row.outbox,
			row.clientName,
			attachmentsFor(db, [id]).get(id) ?? [],
			clientsOf(db, [id]).get(id) ?? [],
			filesFor(db, [id]).get(id) ?? [],
		),
		...(row.outbox.layoutJson === null
			? { bodyMarkdown: markdownOf(row.outbox) }
			: { layout: parseLayout(row.outbox.layoutJson) }),
	};
}

/**
 * The row of a message that can still be changed: a draft, a failed send, or
 * one an agent asked to send that a person has not approved. Anything else
 * has gone or is going, and changing it now would change nothing that is sent.
 */
export function requireEditable(id: string, db: Db = getDb()): Row {
	const row = requireRow(id, db);
	if (row.state !== "draft" && row.state !== "failed" && row.state !== "pending") {
		throw new Error(`A ${row.state} message cannot be changed.`);
	}
	return row;
}

/**
 * Marks a message changed after something attached to it changed. The same
 * as editing it: an agent's pending request becomes the person's draft, and
 * the seal moves, so an approval of what was there before is refused.
 */
export function touchDraft(id: string, db: Db = getDb()): void {
	const row = requireEditable(id, db);
	db.update(mailOutbox)
		.set({
			updatedAt: now(),
			...(row.state === "pending" ? { state: "draft", requestedBy: "user" } : {}),
		})
		.where(eq(mailOutbox.id, id))
		.run();
	void get(id, db).then((message) => {
		if (message) notifyChanged(message);
	});
}

async function requireRecord(id: string, db: Db): Promise<MailOutboxMessage> {
	const record = await get(id, db);
	if (!record) throw new Error("That message does not exist.");
	return record;
}

function toListRow(message: MailOutboxMessage): MailOutboxListRow {
	const row: MailOutboxListRow & { bodyText?: string; bodyHtml?: string | null } = {
		...message,
		snippet: message.bodyText.replace(/\s+/g, " ").trim().slice(0, 200),
	};
	delete row.bodyText;
	delete row.bodyHtml;
	return row;
}

export async function list(query: MailOutboxListQuery & { withBody: false }, db?: Db): Promise<MailOutboxListRow[]>;
export async function list(query?: MailOutboxListQuery, db?: Db): Promise<MailOutboxMessage[]>;
export async function list(
	query: MailOutboxListQuery = {},
	db: Db = getDb(),
): Promise<MailOutboxMessage[] | MailOutboxListRow[]> {
	const limit = Math.min(Math.max(query.limit ?? 100, 1), 500);
	const conditions = [isNull(mailOutbox.deletedAt)];
	if (query.accountId) conditions.push(eq(mailOutbox.accountId, query.accountId));
	if (query.clientId) conditions.push(eq(mailOutbox.clientId, query.clientId));
	if (query.states && query.states.length > 0) {
		for (const state of query.states) {
			if (!STATES.includes(state)) throw new Error(`"${state}" is not an outbox state.`);
		}
		conditions.push(inArray(mailOutbox.state, query.states));
	}
	const rows = db
		.select({ outbox: mailOutbox, clientName: clients.name })
		.from(mailOutbox)
		.leftJoin(clients, eq(mailOutbox.clientId, clients.id))
		.where(and(...conditions))
		.orderBy(desc(mailOutbox.updatedAt))
		.limit(limit)
		.all();
	const ids = rows.map((r) => r.outbox.id);
	const attachments = attachmentsFor(db, ids);
	const linked = clientsOf(db, ids);
	const files = filesFor(db, ids);
	const records = rows.map((r) =>
		toRecord(
			r.outbox,
			r.clientName,
			attachments.get(r.outbox.id) ?? [],
			linked.get(r.outbox.id) ?? [],
			files.get(r.outbox.id) ?? [],
		),
	);
	return query.withBody === false ? records.map(toListRow) : records;
}

/** What the sidebar shows next to the outbox: what is waiting on whom. */
export async function counts(accountId?: string, db: Db = getDb()): Promise<MailOutboxCounts> {
	const conditions = [isNull(mailOutbox.deletedAt)];
	if (accountId) conditions.push(eq(mailOutbox.accountId, accountId));
	const rows = db
		.select({ state: mailOutbox.state, n: sql<number>`count(*)` })
		.from(mailOutbox)
		.where(and(...conditions))
		.groupBy(mailOutbox.state)
		.all();
	const by = Object.fromEntries(rows.map((r) => [r.state, r.n]));
	return {
		pending: by.pending ?? 0,
		queued: (by.queued ?? 0) + (by.sending ?? 0),
		failed: by.failed ?? 0,
		drafts: by.draft ?? 0,
	};
}

/**
 * What was sent from Juno into a thread and has not arrived in it as a synced
 * message yet, oldest first. The Sent folder only reaches the reader on the
 * next sync, and until then the outbox is the only record of the reply.
 *
 * A row belongs to the thread when it was created as a reply to one of its
 * messages (`thread_id`), or when its In-Reply-To or References point at one of
 * them, which covers a row whose thread link was lost with the message it
 * answered. Once a live message in the thread carries the row's Message-ID the
 * synced copy is the record and the row steps aside, so nothing shows twice.
 * Drafts, rows waiting for approval and failed sends are listed, marked by
 * their state, so the overview shows the whole conversation. A deleted row is never in it.
 */
export function outgoingForThread(threadId: string, db: Db = getDb()): MailThreadOutgoing[] {
	const synced = db
		.select({ messageId: mailMessages.messageId })
		.from(mailMessages)
		.where(and(eq(mailMessages.threadId, threadId), isNull(mailMessages.deletedAt)))
		.all();
	const messageIds = [...new Set(synced.map((m) => m.messageId).filter((v): v is string => Boolean(v)))];

	const belongs = [eq(mailOutbox.threadId, threadId)];
	if (messageIds.length > 0) {
		belongs.push(inArray(mailOutbox.inReplyTo, messageIds));
		belongs.push(
			sql`exists (select 1 from json_each(${mailOutbox.referencesJson}) where json_each.value in (${sql.join(
				messageIds.map((id) => sql`${id}`),
				sql`, `,
			)}))`,
		);
	}
	const rows = db
		.select({ outbox: mailOutbox, fromName: mailAccounts.fromName, fromAddress: mailAccounts.email })
		.from(mailOutbox)
		.innerJoin(mailAccounts, eq(mailOutbox.accountId, mailAccounts.id))
		.where(
			and(
				isNull(mailOutbox.deletedAt),
				inArray(mailOutbox.state, ["draft", "pending", "queued", "sending", "sent", "failed"]),
				or(...belongs),
			),
		)
		.all()
		.filter((r) => !messageIds.includes(r.outbox.messageId));
	if (rows.length === 0) return [];

	const attachments = attachmentsFor(
		db,
		rows.map((r) => r.outbox.id),
	);
	return rows
		.map((r): MailThreadOutgoing => {
			const row = r.outbox;
			return {
				id: row.id,
				accountId: row.accountId,
				state: row.state as MailThreadOutgoing["state"],
				from: { name: r.fromName, address: r.fromAddress },
				to: parseAddresses(row.toJson),
				cc: parseAddresses(row.ccJson),
				subject: row.subject,
				bodyText: row.bodyText,
				bodyHtml: row.bodyHtml,
				messageId: row.messageId,
				inReplyTo: row.inReplyTo,
				date: row.sentAt ?? row.queuedAt ?? row.createdAt,
				attachments: attachments.get(row.id) ?? [],
			};
		})
		.sort((a, b) => (a.date === b.date ? (a.id < b.id ? -1 : 1) : a.date < b.date ? -1 : 1));
}

/**
 * Turns a plain body into the stored pair: the text as typed, and the text as
 * the composer's lines of HTML. A body that arrived as HTML from the window's
 * editor keeps its HTML and gets a text twin.
 */
async function bodies(input: { bodyText: string; bodyHtml?: string | null }): Promise<{ bodyText: string; bodyHtml: string }> {
	if (input.bodyHtml) {
		return {
			bodyText: input.bodyText.trim() || htmlToText(chipsToTokens(input.bodyHtml)),
			bodyHtml: input.bodyHtml,
		};
	}
	return {
		bodyText: input.bodyText,
		// The composer's own lines, the same as what the editor produces for a mail
		// somebody types: a plain mail from an agent must not look different from one
		// written by hand.
		bodyHtml: textToHtml(input.bodyText),
	};
}

function messageIdFor(fromAddress: string): string {
	const domain = fromAddress.split("@")[1] || "juno.local";
	return `<${uuidv7()}@${domain}>`;
}

async function attachDocuments(db: Db, outboxId: string, documentIds: string[]): Promise<void> {
	const stamp = now();
	for (const documentId of [...new Set(documentIds)]) {
		const document = db
			.select({ id: documents.id, title: documents.title })
			.from(documents)
			.where(and(eq(documents.id, documentId), isNull(documents.deletedAt)))
			.get();
		if (!document) throw new Error("One of the documents to attach does not exist.");
		db.insert(mailOutboxAttachments)
			.values({
				outboxId,
				documentId,
				filename: `${document.title.replace(/[\\/:*?"<>|]/g, "_").trim() || "document"}.pdf`,
				createdAt: stamp,
				updatedAt: stamp,
			})
			.run();
	}
}

/**
 * The threading headers and thread of the message being answered, so a reply
 * lands in the same conversation on both ends.
 */
function replyHeaders(db: Db, replyToMessageId: string | null | undefined): {
	inReplyTo: string | null;
	references: string[];
	threadId: string | null;
	clientId: string | null;
	projectId: string | null;
} {
	if (!replyToMessageId) return { inReplyTo: null, references: [], threadId: null, clientId: null, projectId: null };
	const original = db
		.select({
			messageId: mailMessages.messageId,
			referencesJson: mailMessages.referencesJson,
			threadId: mailMessages.threadId,
			clientId: mailThreads.clientId,
			projectId: mailThreads.projectId,
		})
		.from(mailMessages)
		.leftJoin(mailThreads, eq(mailMessages.threadId, mailThreads.id))
		.where(and(eq(mailMessages.id, replyToMessageId), isNull(mailMessages.deletedAt)))
		.get();
	if (!original) throw new Error("The message being answered no longer exists.");
	const references = parseReferences(original.referencesJson);
	if (original.messageId && !references.includes(original.messageId)) references.push(original.messageId);
	return {
		inReplyTo: original.messageId,
		references,
		threadId: original.threadId,
		clientId: original.clientId ?? null,
		projectId: original.projectId ?? null,
	};
}

/**
 * A draft: plain, from text, Markdown or the window's HTML, or styled, from a
 * canvas. A styled one is never a reply, for the window and for an agent alike.
 */
export async function createDraft(input: MailDraftInput, db: Db = getDb()): Promise<MailOutboxMessage> {
	assertOneBody(input);
	if (input.layout) {
		if (input.replyToMessageId) throw new MailStyledReplyError();
		return insertDraft(input, db);
	}
	if (input.bodyText === undefined && !input.bodyHtml && input.bodyMarkdown === undefined) {
		throw new MailBodyError(ONE_BODY);
	}
	if (input.bodyMarkdown !== undefined) {
		const { bodyMarkdown, ...rest } = input;
		return insertDraft(await signedForAgent({ ...rest, bodyText: "", bodyHtml: markdownToHtml(bodyMarkdown) }, db), db);
	}
	return insertDraft(await signedForAgent(input, db), db);
}

/** The account's signature, or null when the account has none or is not there. */
function signatureOf(accountId: string, db: Db): string | null {
	return (
		db
			.select({ signature: mailAccounts.signature })
			.from(mailAccounts)
			.where(and(eq(mailAccounts.id, accountId), isNull(mailAccounts.deletedAt)))
			.get()?.signature ?? null
	);
}

/**
 * An agent's new message with the account's signature under it (decision 114).
 * The window puts its own in as the message is written, and every other caller
 * (the accountant's mail, an invitation) sends what it wrote and no more.
 */
async function signedForAgent(input: MailDraftInput, db: Db): Promise<MailDraftInput> {
	if (input.actor !== "agent" || input.signature === false) return input;
	const signature = signatureOf(input.accountId, db);
	if (!signature) return input;
	const body = await bodies({ bodyText: input.bodyText ?? "", bodyHtml: input.bodyHtml });
	const signed = signBody({ text: body.bodyText, html: body.bodyHtml }, signature);
	return { ...input, bodyText: signed.text, bodyHtml: signed.html };
}

/** "Remind me if no reply" as it is stored: a number of days or a moment, never both. */
function watchChoice(input: { replyWatchDays?: number | null; replyWatchUntil?: string | null }): {
	replyWatchDays: number | null;
	replyWatchUntil: string | null;
} {
	const days = input.replyWatchDays ?? null;
	const until = input.replyWatchUntil ?? null;
	if (days !== null && until !== null) throw new Error("Choose a number of days or a date to be reminded on, not both.");
	if (days !== null && !(Number.isInteger(days) && days >= 1 && days <= 365)) {
		throw new Error("A reminder for no reply takes 1 to 365 days.");
	}
	return { replyWatchDays: days, replyWatchUntil: until === null ? null : utcMoment(until, "The reminder") };
}

async function insertDraft(input: MailDraftInput, db: Db): Promise<MailOutboxMessage> {
	const account = db
		.select()
		.from(mailAccounts)
		.where(and(eq(mailAccounts.id, input.accountId), isNull(mailAccounts.deletedAt)))
		.get();
	if (!account) throw new Error("That mail account does not exist.");

	const to = cleanAddresses(input.to, "To");
	const cc = cleanAddresses(input.cc, "Cc");
	const bcc = cleanAddresses(input.bcc, "Bcc");
	const reply = replyHeaders(db, input.replyToMessageId);
	const watch = watchChoice(input);
	const body = input.layout
		? styledBody(input.layout)
		: { layoutJson: null, ...(await bodies({ bodyText: input.bodyText ?? "", bodyHtml: input.bodyHtml })) };
	const stamp = now();
	const id = uuidv7();

	db.transaction(() => {
		db.insert(mailOutbox)
			.values({
				id,
				accountId: account.id,
				state: "draft",
				toJson: JSON.stringify(to),
				ccJson: JSON.stringify(cc),
				bccJson: JSON.stringify(bcc),
				subject: input.subject?.trim() ?? "",
				bodyText: body.bodyText,
				bodyHtml: body.bodyHtml,
				layoutJson: body.layoutJson,
				messageId: messageIdFor(account.email),
				inReplyTo: reply.inReplyTo,
				referencesJson: JSON.stringify(reply.references),
				replyToMessageId: input.replyToMessageId ?? null,
				threadId: reply.threadId,
				clientId: input.clientId ?? reply.clientId,
				// A reply carries on the job its conversation is filed under.
				projectId: input.projectId ?? reply.projectId,
				...watch,
				requestedBy: input.actor ?? "user",
				createdAt: stamp,
				updatedAt: stamp,
			})
			.run();
	});
	await attachDocuments(db, id, input.documentIds ?? []);
	await relinkClients(db, id, [...to, ...cc, ...bcc].map((a) => a.address));
	// Filed under the client the recipients point at, unless the caller said
	// which, or this is a reply and the thread already belongs to one.
	if (!input.clientId && !reply.clientId) {
		const [first] = clientsOf(db, [id]).get(id) ?? [];
		if (first) {
			db.update(mailOutbox)
				.set({ clientId: first.clientId, updatedAt: now() })
				.where(eq(mailOutbox.id, id))
				.run();
		}
	}
	const record = await requireRecord(id, db);
	notifyChanged(record);
	if (input.actor === "agent") for (const listener of agentDraftListeners) listener(record);
	return record;
}

/**
 * Answers or forwards a received message from the new text alone. It does what
 * the window does on Reply (replySeed, then a draft with the quote under the
 * typed text) so an agent and a person end up with the same message. It stays a
 * draft: sending it is a separate, confirmed step.
 */
export async function createReply(input: MailReplyInput, db: Db = getDb()): Promise<MailOutboxMessage> {
	// The type has no layout, and a caller that passes one anyway is told why not.
	if ((input as { layout?: unknown }).layout) throw new MailStyledReplyError();
	assertOneBody(input);
	// What the person wrote, as HTML and as the plain twin, before the quote goes under it.
	const written =
		input.bodyMarkdown !== undefined
			? markdownToHtml(input.bodyMarkdown)
			: textToHtml((input.bodyText ?? "").trim());
	const text =
		input.bodyMarkdown !== undefined
			? htmlToText(chipsToTokens(written))
			: (input.bodyText ?? "").trim();
	if (!text) {
		throw new Error(
			"A reply needs some text. Pass body_text or body_markdown with what you want to say above the quoted message.",
		);
	}
	const mode = input.mode ?? "reply";
	const seed = await replySeed(input.messageId, { mode }, db);
	const to = input.to ?? seed.to;
	if (to.length === 0) {
		throw new Error(
			mode === "forward"
				? "A forward needs a recipient. Pass to with the address it goes to."
				: "This message has no address to answer. Pass to with the address it goes to.",
		);
	}
	const quote = input.includeQuote !== false;
	// The signature goes under what was written, above the quote, as the window puts it.
	const answer = signBody(
		{ text, html: written },
		input.actor === "agent" && input.signature !== false ? signatureOf(seed.accountId, db) : null,
	);
	return insertDraft(
		{
			accountId: seed.accountId,
			to,
			cc: input.cc ?? seed.cc,
			...(input.bcc ? { bcc: input.bcc } : {}),
			subject: seed.subject,
			bodyText: quote ? `${answer.text}\n\n${seed.quotedText}` : answer.text,
			// One empty line between what was written and the quote, as the window leaves.
			bodyHtml: `${answer.html}${quote ? `${EMPTY_LINE}${seed.quotedHtml}` : ""}`,
			replyToMessageId: seed.replyToMessageId,
			clientId: seed.clientId,
			documentIds: input.documentIds ?? [],
			...(input.actor ? { actor: input.actor } : {}),
			...(input.replyWatchDays ? { replyWatchDays: input.replyWatchDays } : {}),
		},
		db,
	);
}

export async function updateDraft(id: string, patch: MailDraftPatch, db: Db = getDb()): Promise<MailOutboxMessage> {
	const row = requireRow(id, db);
	if (row.state !== "draft" && row.state !== "failed" && row.state !== "pending") {
		throw new Error("Only a draft, a pending or a failed message can be edited.");
	}
	const values: Partial<typeof mailOutbox.$inferInsert> = { updatedAt: now() };
	// The From of a draft not yet sent can change. It takes a new message id, which names the account's domain.
	if (patch.accountId !== undefined && patch.accountId !== row.accountId) {
		const account = db
			.select({ id: mailAccounts.id, email: mailAccounts.email })
			.from(mailAccounts)
			.where(and(eq(mailAccounts.id, patch.accountId), isNull(mailAccounts.deletedAt)))
			.get();
		if (!account) throw new Error("That mail account does not exist.");
		values.accountId = account.id;
		values.messageId = messageIdFor(account.email);
	}
	if (patch.to !== undefined) values.toJson = JSON.stringify(cleanAddresses(patch.to, "To"));
	if (patch.cc !== undefined) values.ccJson = JSON.stringify(cleanAddresses(patch.cc, "Cc"));
	if (patch.bcc !== undefined) values.bccJson = JSON.stringify(cleanAddresses(patch.bcc, "Bcc"));
	if (patch.subject !== undefined) values.subject = patch.subject.trim();
	assertOneBody(patch);
	const styled = row.layoutJson !== null;
	if (patch.layout) {
		if (row.replyToMessageId || patch.replyToMessageId) throw new MailStyledReplyError();
		// A mail is styled from the start or never. A forward carries no mark of
		// what it passes on, so a plain draft that could take a canvas later would
		// let one become a styled mail after all.
		if (!styled) throw new MailBodyError(PLAIN_STAYS_PLAIN);
		Object.assign(values, styledBody(patch.layout));
	} else if (styled && patch.layout === null) {
		throw new MailBodyError(
			"A styled mail stays styled: its layout cannot be taken away. Delete it and write a plain mail instead.",
		);
	} else if (styled && (patch.bodyText !== undefined || patch.bodyHtml !== undefined || patch.bodyMarkdown !== undefined)) {
		throw new MailBodyError(STYLED_BODY);
	} else if (patch.bodyMarkdown !== undefined) {
		const body = await bodies({ bodyText: "", bodyHtml: markdownToHtml(patch.bodyMarkdown) });
		values.bodyText = body.bodyText;
		values.bodyHtml = body.bodyHtml;
	} else if (patch.bodyText !== undefined || patch.bodyHtml !== undefined) {
		const body = await bodies({
			bodyText: patch.bodyText ?? (patch.bodyHtml ? "" : row.bodyText),
			bodyHtml: patch.bodyHtml === undefined ? (patch.bodyText !== undefined ? null : row.bodyHtml) : patch.bodyHtml,
		});
		values.bodyText = body.bodyText;
		values.bodyHtml = body.bodyHtml;
	}
	if (patch.clientId !== undefined) values.clientId = patch.clientId;
	if (patch.projectId !== undefined) values.projectId = patch.projectId;
	// The two are one choice, so setting either replaces both.
	if (patch.replyWatchDays !== undefined || patch.replyWatchUntil !== undefined) Object.assign(values, watchChoice(patch));
	if (patch.replyToMessageId !== undefined) {
		if (patch.replyToMessageId && styled) throw new MailStyledReplyError();
		const reply = replyHeaders(db, patch.replyToMessageId);
		values.replyToMessageId = patch.replyToMessageId;
		values.inReplyTo = reply.inReplyTo;
		values.referencesJson = JSON.stringify(reply.references);
		values.threadId = reply.threadId;
	}
	// An edited pending message is no longer what the agent asked to send; it
	// becomes the person's draft.
	if (row.state === "pending") {
		values.state = "draft";
		values.requestedBy = "user";
	}

	db.transaction(() => {
		db.update(mailOutbox).set(values).where(eq(mailOutbox.id, id)).run();
		if (patch.documentIds !== undefined) {
			db.delete(mailOutboxAttachments).where(eq(mailOutboxAttachments.outboxId, id)).run();
		}
	});
	if (patch.documentIds !== undefined) await attachDocuments(db, id, patch.documentIds);
	if (patch.to !== undefined || patch.cc !== undefined || patch.bcc !== undefined) {
		const current = requireRow(id, db);
		await relinkClients(db, id, [
			...parseAddresses(current.toJson),
			...parseAddresses(current.ccJson),
			...parseAddresses(current.bccJson),
		].map((a) => a.address));
	}
	const record = await requireRecord(id, db);
	notifyChanged(record);
	return record;
}

/**
 * The body of a draft with its variables filled in for this message. A draft
 * keeps them as chips so they follow the recipient; the values go in when the
 * message is handed to the server or its preview is drawn, and a variable with
 * no value stops it, because a client must never receive an empty hole where a
 * name should be. Only a message that did go out is stored filled: one that
 * comes back from the queue may be addressed to somebody else.
 */
async function filledBody(row: Row, db: Db): Promise<{ bodyText: string; bodyHtml: string | null }> {
	if (variablesUsed(row.bodyText, row.bodyHtml).length === 0) return { bodyText: row.bodyText, bodyHtml: row.bodyHtml };
	const values = await valuesFor(
		{
			to: parseAddresses(row.toJson),
			clientId: row.clientId,
			projectId: row.projectId,
			reply: row.replyToMessageId !== null,
		},
		db,
	);
	const filled = fillVariables({ text: row.bodyText, html: row.bodyHtml }, values);
	if (filled.missing.length > 0) throw new Error(missingMessage(filled.missing));
	return { bodyText: filled.text, bodyHtml: filled.html };
}

/** The marker the template renderer left where a value was missing, in a message an older version filled. */
const MISSING_MARKER = /\[ontbreekt: ([\w.]+)\]/g;

/**
 * Curly braces left on a canvas that are not one of the variables a message
 * fills in: a placeholder of a saved design that was never written over, or a
 * condition around a line. Nothing fills those in any more, so the reader
 * would get the braces.
 */
const LEFTOVER_PLACEHOLDER = new RegExp(`\\{\\{(?!(?:${VARIABLE_NAMES.join("|")})\\}\\})[^{}]*\\}\\}`, "g");

/** Documents and files attached to a message that has not gone out. */
function attachmentCount(db: Db, outboxId: string): number {
	const documentCount = db
		.select({ id: mailOutboxAttachments.id })
		.from(mailOutboxAttachments)
		.where(and(eq(mailOutboxAttachments.outboxId, outboxId), isNull(mailOutboxAttachments.deletedAt)))
		.all().length;
	return documentCount + (filesFor(db, [outboxId]).get(outboxId)?.length ?? 0);
}

function validateSendable(row: Row, account: typeof mailAccounts.$inferSelect, attachments: number): void {
	if (parseAddresses(row.toJson).length === 0) throw new Error("The message has nobody in To.");
	if (!row.subject.trim()) throw new Error("The message has no subject.");
	// A document sent on its own is a message: the body may be empty when there is
	// something attached to carry it.
	if (!row.bodyText.trim() && !row.bodyHtml && attachments === 0) throw new Error("The message is empty.");
	// A template gap must never reach a client. The marker is visible in the
	// composer for exactly this reason, and the gate is where it is enforced.
	const gaps = new Set<string>();
	for (const text of [row.subject, row.bodyText, row.bodyHtml ?? ""]) {
		for (const match of text.matchAll(MISSING_MARKER)) gaps.add(match[1]!);
	}
	if (gaps.size > 0) {
		throw new Error(
			`The message still has a placeholder without a value: ${[...gaps].join(", ")}. Write the text it stands for in its place.`,
		);
	}
	if (row.layoutJson !== null) {
		const left = new Set<string>();
		for (const text of [row.subject, row.bodyText]) {
			for (const match of text.matchAll(LEFTOVER_PLACEHOLDER)) left.add(match[0]);
		}
		if (left.size > 0) {
			throw new Error(
				`The message still has ${[...left].join(", ")} in it, which nothing fills in. Write the text it stands for in its place.`,
			);
		}
	}
	if (!account.smtpHost) {
		throw new Error(`${account.email} has no outgoing server. Add one in account settings.`);
	}
}

/** What an agent's request to send is shown as, in the Agent tab: the message as it would go out. */
export interface SendReview {
	summary: string;
	preview: string;
	/** What the preview was built from, checked again when a person approves. */
	seal: string;
}

const PREVIEW_BODY_MAX = 6000;

function describeAddresses(list: MailAddress[]): string {
	return list.map((a) => (a.name ? `${a.name} <${a.address}>` : a.address)).join(", ");
}

function messagePreview(parts: {
	from: string;
	to: MailAddress[];
	cc: MailAddress[];
	bcc: MailAddress[];
	subject: string;
	attachments: string[];
	bodyText: string;
}): string {
	const lines = [`From: ${parts.from}`, `To: ${describeAddresses(parts.to)}`];
	if (parts.cc.length > 0) lines.push(`Cc: ${describeAddresses(parts.cc)}`);
	if (parts.bcc.length > 0) lines.push(`Bcc: ${describeAddresses(parts.bcc)}`);
	lines.push(`Subject: ${parts.subject}`);
	if (parts.attachments.length > 0) lines.push(`Attached: ${parts.attachments.join(", ")}`);
	const body = parts.bodyText.trim();
	lines.push("", body.length > PREVIEW_BODY_MAX ? `${body.slice(0, PREVIEW_BODY_MAX)}\n[cut here, the message is longer]` : body);
	return lines.join("\n");
}

function summaryOf(subject: string, to: MailAddress[]): string {
	const first = to[0];
	const who = first ? (first.name ?? first.address) : "nobody";
	return `Send "${subject}" to ${who}${to.length > 1 ? ` and ${to.length - 1} more` : ""}`;
}

/**
 * What a person reads before approving an agent's request to send this draft,
 * and the refusal when it could not be sent anyway. The seal is the draft's
 * last change: if it moves before they approve, the request is refused,
 * because the text they read is not the text that would go.
 */
export async function reviewForSend(
	id: string,
	db: Db = getDb(),
	sendAfter: string | null = null,
	at: string = now(),
): Promise<SendReview> {
	const row = requireRow(id, db);
	if (row.state !== "draft" && row.state !== "failed" && row.state !== "pending") {
		throw new Error(`A ${row.state} message cannot be sent again.`);
	}
	const account = db.select().from(mailAccounts).where(eq(mailAccounts.id, row.accountId)).get();
	if (!account || account.deletedAt) throw new Error("The account this message belongs to no longer exists.");
	validateSendable(row, account, attachmentCount(db, row.id));
	const filled = await filledBody(row, db);
	const record = await requireRecord(id, db);
	const later = sendAfter === null ? null : utcMoment(sendAfter, "send_after");
	if (later !== null && later <= at) throw new Error("send_after has already passed. Pick a later time, or leave it out.");
	const goes = later === null ? "" : `Goes: ${formatMoment(later)}, if Juno is open then, or the next time it is\n`;
	const waits =
		row.replyWatchDays !== null
			? `Reminds you: if nobody answers within ${row.replyWatchDays} ${row.replyWatchDays === 1 ? "day" : "days"}\n`
			: row.replyWatchUntil !== null
				? `Reminds you: if nobody answers by ${formatMoment(row.replyWatchUntil)}\n`
				: "";
	return {
		summary: later === null ? summaryOf(record.subject, record.to) : `${summaryOf(record.subject, record.to)}, ${formatMoment(later)}`,
		preview: goes + waits + messagePreview({
			from: account.fromName ? `${account.fromName} <${account.email}>` : account.email,
			to: record.to,
			cc: record.cc,
			bcc: record.bcc,
			subject: record.subject,
			attachments: [
				...record.attachments.map((a) => a.filename),
				...record.files.map((f) => f.fileName),
				...(row.calendarContent ? ["invite.ics"] : []),
			],
			bodyText: filled.bodyText,
		}),
		seal: row.updatedAt,
	};
}

/** Refuses an approval of a draft that has been edited since it was asked for. */
export async function verifyDraftUnchanged(id: string, seal: string | null, db: Db = getDb()): Promise<void> {
	const row = requireRow(id, db);
	if (seal === null || row.updatedAt !== seal) {
		throw new Error("The draft was changed after it was asked for, so what was approved is not what would go. Ask again.");
	}
}


/**
 * Queues a message for sending. The window calls this when a person presses
 * Send, and the Agent tab when a person approves an agent's `mail.send`.
 * Either way a person decided, with the whole message in front of them.
 */
export async function requestSend(
	id: string,
	db: Db = getDb(),
	sendAfter: string | null = null,
	at: string = now(),
): Promise<MailOutboxMessage> {
	// A time that has passed, say one approved late, means now.
	const later = sendAfter === null ? null : utcMoment(sendAfter, "Sending later");
	const row = requireRow(id, db);
	if (row.state !== "draft" && row.state !== "failed" && row.state !== "pending") {
		throw new Error(`A ${row.state} message cannot be sent again.`);
	}
	const account = db.select().from(mailAccounts).where(eq(mailAccounts.id, row.accountId)).get();
	if (!account || account.deletedAt) throw new Error("The account this message belongs to no longer exists.");
	validateSendable(row, account, attachmentCount(db, row.id));
	// Only to refuse a gap while the person is still here to fill it.
	await filledBody(row, db);

	const stamp = at;
	// The request an agent made for this draft closes in the same transaction,
	// so a message is never queued with its request still open to approve.
	const closed = db.transaction((tx) => {
		tx.update(mailOutbox)
			.set({
				state: "queued",
				requestedBy: "user",
				approvedAt: stamp,
				queuedAt: stamp,
				sendAfter: later !== null && later > at ? later : null,
				lastError: null,
				updatedAt: stamp,
			})
			.where(and(eq(mailOutbox.id, id), inArray(mailOutbox.state, ["draft", "failed", "pending"])))
			.run();
		return closeForSentDraft(id, tx);
	});
	announceAll(closed);
	notifyQueued();
	const record = await requireRecord(id, db);
	notifyChanged(record);
	return record;
}

/**
 * Takes a message that has not gone out back to a draft, so it can be edited.
 * A message waiting for approval, in the queue or failed goes back; a draft
 * stays as it is. One the sender holds or has sent cannot be taken back. The
 * update is conditional on the state, so a message the sender picks up between
 * the read and the write is left alone. `updatedAt` moves, which is the seal
 * of an agent's request to send it: an approval of what it said before is
 * refused.
 */
export async function returnToDraft(id: string, db: Db = getDb()): Promise<MailOutboxMessage> {
	const row = requireRow(id, db);
	if (row.state === "draft") return requireRecord(id, db);
	if (row.state === "sending") {
		throw new Error("This message is being sent right now. Wait for it to finish, then check Sent.");
	}
	if (row.state === "sent") throw new Error("This message has already been sent and cannot be edited.");
	const [updated] = db
		.update(mailOutbox)
		.set({
			state: "draft",
			requestedBy: "user",
			approvedAt: null,
			queuedAt: null,
			lastError: null,
			updatedAt: now(),
		})
		.where(and(eq(mailOutbox.id, id), inArray(mailOutbox.state, ["pending", "queued", "failed"])))
		.returning({ id: mailOutbox.id })
		.all();
	if (!updated) {
		throw new Error("This message was picked up for sending just now. Wait for it to finish, then check Sent.");
	}
	const record = await requireRecord(id, db);
	notifyChanged(record);
	return record;
}

/** Puts a failed message back in the queue, under the same Message-ID. */
export async function retry(id: string, db: Db = getDb()): Promise<MailOutboxMessage> {
	const row = requireRow(id, db);
	if (row.state !== "failed") throw new Error("Only a failed message can be retried.");
	const stamp = now();
	db.update(mailOutbox)
		.set({ state: "queued", queuedAt: stamp, sendAfter: null, updatedAt: stamp })
		.where(eq(mailOutbox.id, id))
		.run();
	notifyQueued();
	const record = await requireRecord(id, db);
	notifyChanged(record);
	return record;
}

/**
 * Lets a message that was waiting for its time go now. The person's press, and
 * only on a message they already let go: it changes when, never whether.
 */
export async function sendNow(id: string, db: Db = getDb()): Promise<MailOutboxMessage> {
	const stamp = now();
	const [updated] = db
		.update(mailOutbox)
		.set({ sendAfter: null, queuedAt: stamp, updatedAt: stamp })
		.where(and(eq(mailOutbox.id, id), eq(mailOutbox.state, "queued"), isNull(mailOutbox.deletedAt)))
		.returning({ id: mailOutbox.id })
		.all();
	if (!updated) throw new Error("This message is not waiting to be sent.");
	notifyQueued();
	const record = await requireRecord(id, db);
	notifyChanged(record);
	return record;
}

/**
 * Soft-deletes a message that has not gone out. One being sent or already sent
 * stays as history. The update is conditional on the state, so a message the
 * sender picks up meanwhile is not removed from under it.
 */
export async function remove(id: string, db: Db = getDb()): Promise<MailOutboxMessage> {
	const row = requireRow(id, db);
	if (row.state === "sending") {
		throw new Error("This message is being sent right now. Wait for it to finish, then check Sent.");
	}
	if (row.state === "sent") throw new Error("A sent message stays in the outbox as a record.");
	const stamp = now();
	const [updated] = db
		.update(mailOutbox)
		.set({ deletedAt: stamp, updatedAt: stamp })
		.where(and(eq(mailOutbox.id, id), inArray(mailOutbox.state, ["draft", "pending", "queued", "failed"])))
		.returning({ id: mailOutbox.id })
		.all();
	if (!updated) {
		throw new Error("This message was picked up for sending just now. Wait for it to finish, then check Sent.");
	}
	const record = toRecord({ ...row, deletedAt: stamp }, null, [], []);
	notifyChanged(record);
	return record;
}

/** Runs `one` on each id in turn, and keeps what each one did or why it could not. */
async function eachOf(
	ids: string[],
	one: (id: string) => Promise<MailOutboxMessage>,
	db: Db,
): Promise<MailOutboxManyResult> {
	if (!Array.isArray(ids) || ids.length === 0) throw new Error("Select at least one message first.");
	const result: MailOutboxManyResult = { done: [], refused: [] };
	for (const id of [...new Set(ids)]) {
		try {
			result.done.push(await one(id));
		} catch (cause) {
			const row = db.select({ subject: mailOutbox.subject }).from(mailOutbox).where(eq(mailOutbox.id, id)).get();
			result.refused.push({
				id,
				subject: row?.subject || "(no subject)",
				reason: cause instanceof Error ? cause.message : String(cause),
			});
		}
	}
	return result;
}

/**
 * Queues several drafts at once, from a selection in Drafts. Each goes
 * through `requestSend` on its own, with the same checks, so a draft with no
 * recipient is refused and named while the others go. Like `requestSend` it
 * is the window's alone: the press is the confirmation.
 */
export async function requestSendMany(ids: string[], db: Db = getDb()): Promise<MailOutboxManyResult> {
	return eachOf(ids, (id) => requestSend(id, db), db);
}

/** Deletes several messages that have not gone out, each through `remove`. */
export async function removeMany(ids: string[], db: Db = getDb()): Promise<MailOutboxManyResult> {
	return eachOf(ids, (id) => remove(id, db), db);
}

/**
 * What an answer starts from.
 *
 * A plain reply goes to the sender, or to Reply-To when the sender asked for
 * that. Reply-all keeps everyone on the original except the account itself. A
 * forward keeps the text and nothing else: it has no recipients, because the
 * person forwarding it chooses those, and it carries no threading headers,
 * because it is a new conversation rather than a turn in this one.
 */
export async function replySeed(
	messageId: string,
	options: { mode: MailReplyMode },
	db: Db = getDb(),
): Promise<MailReplySeed> {
	const row = db
		.select({ message: mailMessages, clientId: mailThreads.clientId, projectId: mailThreads.projectId })
		.from(mailMessages)
		.leftJoin(mailThreads, eq(mailMessages.threadId, mailThreads.id))
		.where(and(eq(mailMessages.id, messageId), isNull(mailMessages.deletedAt)))
		.get();
	if (!row) throw new Error("That message does not exist.");
	const message = row.message;
	const account = db.select().from(mailAccounts).where(eq(mailAccounts.id, message.accountId)).get();
	if (!account) throw new Error("The account this message belongs to no longer exists.");

	const own = new Set([account.email.toLowerCase(), account.username.toLowerCase()]);
	const replyTo = parseAddresses(message.replyToJson);
	const sender = message.fromAddress ? [{ name: message.fromName, address: message.fromAddress }] : [];
	const to: MailAddress[] = [];
	const cc: MailAddress[] = [];
	const seen = new Set<string>();
	const push = (list: MailAddress[], entries: MailAddress[]) => {
		for (const entry of entries) {
			const address = entry.address.toLowerCase();
			if (own.has(address) || seen.has(address)) continue;
			seen.add(address);
			list.push({ name: entry.name ?? null, address });
		}
	};
	if (options.mode !== "forward") {
		push(to, replyTo.length > 0 ? replyTo : sender);
		if (options.mode === "reply_all") {
			push(to, parseAddresses(message.toJson));
			push(cc, parseAddresses(message.ccJson));
		}
		// Answering your own sent message: reply to whoever it was sent to.
		if (to.length === 0) {
			push(to, parseAddresses(message.toJson).filter((a) => !own.has(a.address.toLowerCase())));
		}
	}

	const forwarding = options.mode === "forward";
	const prefix = forwarding ? /^\s*(fw|fwd|doorst)\s*:/i : /^\s*(re|antw|aw)\s*:/i;
	const subject = prefix.test(message.subject)
		? message.subject
		: `${forwarding ? "Fw" : "Re"}: ${message.subject}`;
	const fromLine = message.fromName ? `${message.fromName} <${message.fromAddress ?? ""}>` : (message.fromAddress ?? "");
	return {
		accountId: message.accountId,
		to,
		cc,
		subject,
		quotedText: quoteForReply({
			fromLine,
			sentAt: formatDateTime(message.sentAt ?? message.internalDate),
			text: message.bodyText ?? message.snippet,
		}),
		quotedHtml: quoteHtmlForReply({
			fromLine,
			sentAt: formatDateTime(message.sentAt ?? message.internalDate),
			text: message.bodyText ?? message.snippet,
		}),
		replyToMessageId: forwarding ? null : message.id,
		clientId: row.clientId ?? null,
		// A forward is a new conversation and still about the same job: passing
		// the client's photos on to a supplier is part of the kitchen.
		projectId: row.projectId ?? null,
		// An answer carries no files. A forward offers the original's, which the
		// composer attaches with mail.outbox.files.addOriginals once it has a draft.
		originalId: forwarding ? message.id : null,
		originalFiles: forwarding ? originalFilesOf(message.id, db) : [],
		documentIds: [],
	};
}

/**
 * The same seed for answering or forwarding something Juno sent that has not
 * come back from the Sent folder yet, so it is an outbox row and not a mail
 * message. An answer goes to whoever it was sent to, since answering yourself
 * means carrying on with them, and it threads under the message the sent one
 * answered, because that is the only synced message it has.
 */
export async function replySeedForOutgoing(
	outboxId: string,
	options: { mode: MailReplyMode },
	db: Db = getDb(),
): Promise<MailReplySeed> {
	const row = db
		.select()
		.from(mailOutbox)
		.where(and(eq(mailOutbox.id, outboxId), isNull(mailOutbox.deletedAt)))
		.get();
	if (!row) throw new Error("That message does not exist.");
	if (row.state !== "queued" && row.state !== "sending" && row.state !== "sent") {
		throw new Error("Only a message that has been sent can be answered or forwarded. Open a draft to edit it.");
	}
	const account = db.select().from(mailAccounts).where(eq(mailAccounts.id, row.accountId)).get();
	if (!account) throw new Error("The account this message belongs to no longer exists.");

	const own = new Set([account.email.toLowerCase(), account.username.toLowerCase()]);
	const forwarding = options.mode === "forward";
	const to: MailAddress[] = [];
	const cc: MailAddress[] = [];
	if (!forwarding) {
		const seen = new Set<string>();
		const push = (list: MailAddress[], entries: MailAddress[]) => {
			for (const entry of entries) {
				const address = entry.address.toLowerCase();
				if (own.has(address) || seen.has(address)) continue;
				seen.add(address);
				list.push({ name: entry.name ?? null, address });
			}
		};
		push(to, parseAddresses(row.toJson));
		if (options.mode === "reply_all") push(cc, parseAddresses(row.ccJson));
	}

	// One still on its way holds its variables, and the quote must not.
	const body = row.state === "sent" ? row : await filledBody(row, db).catch(() => row);
	const prefix = forwarding ? /^\s*(fw|fwd|doorst)\s*:/i : /^\s*(re|antw|aw)\s*:/i;
	const subject = prefix.test(row.subject) ? row.subject : `${forwarding ? "Fw" : "Re"}: ${row.subject}`;
	return {
		accountId: row.accountId,
		to,
		cc,
		subject,
		quotedText: quoteForReply({
			fromLine: account.fromName ? `${account.fromName} <${account.email}>` : account.email,
			sentAt: formatDateTime(row.sentAt ?? row.queuedAt ?? row.createdAt),
			text: body.bodyText,
		}),
		quotedHtml: quoteHtmlForReply({
			fromLine: account.fromName ? `${account.fromName} <${account.email}>` : account.email,
			sentAt: formatDateTime(row.sentAt ?? row.queuedAt ?? row.createdAt),
			text: body.bodyText,
		}),
		replyToMessageId: forwarding ? null : row.replyToMessageId,
		clientId: row.clientId ?? null,
		projectId: row.projectId ?? null,
		// What went with it: the documents are attached again by id, and the
		// files from this computer are offered where the draft still holds a copy
		// (a copy is gone once the message has been sent and tidied up).
		originalId: forwarding ? row.id : null,
		originalFiles: forwarding
			? db
					.select()
					.from(mailOutboxFiles)
					.where(
						and(
							eq(mailOutboxFiles.outboxId, row.id),
							isNull(mailOutboxFiles.deletedAt),
							isNotNull(mailOutboxFiles.relativePath),
						),
					)
					.orderBy(asc(mailOutboxFiles.createdAt), asc(mailOutboxFiles.id))
					.all()
					.map((file) => ({ id: file.id, name: file.fileName, mimeType: file.mimeType, size: file.byteSize }))
			: [],
		documentIds: forwarding
			? db
					.select({ documentId: mailOutboxAttachments.documentId })
					.from(mailOutboxAttachments)
					.where(and(eq(mailOutboxAttachments.outboxId, row.id), isNull(mailOutboxAttachments.deletedAt)))
					.orderBy(asc(mailOutboxAttachments.createdAt), asc(mailOutboxAttachments.id))
					.all()
					.map((attachment) => attachment.documentId)
			: [],
	};
}

/* ------------------------------------------------- what the sender needs */

export interface QueuedMessage extends MailOutboxMessage {
	references: string[];
	/** The invitation or cancellation the message carries, when it is one. */
	calendar: CalendarPart | null;
}

/**
 * Gives a draft the calendar part it goes out with (decision 112). No adapter
 * reaches this: services/calendar-invitations.ts is the one caller, and the
 * message still leaves only through `requestSend`.
 */
export function attachCalendar(id: string, part: CalendarPart, db: Db = getDb()): void {
	requireEditable(id, db);
	db.update(mailOutbox)
		.set({ calendarMethod: part.method, calendarContent: part.content, updatedAt: now() })
		.where(eq(mailOutbox.id, id))
		.run();
}

/** The oldest queued messages, for the sender. Nothing else reads the queue. */
export async function nextQueued(limit: number, db: Db = getDb(), at: string = now()): Promise<QueuedMessage[]> {
	const rows = db
		.select({ outbox: mailOutbox, clientName: clients.name })
		.from(mailOutbox)
		.leftJoin(clients, eq(mailOutbox.clientId, clients.id))
		.where(
			and(
				eq(mailOutbox.state, "queued"),
				isNull(mailOutbox.deletedAt),
				or(isNull(mailOutbox.sendAfter), lte(mailOutbox.sendAfter, at)),
			),
		)
		.orderBy(asc(mailOutbox.queuedAt))
		.limit(limit)
		.all();
	const ids = rows.map((r) => r.outbox.id);
	const attachments = attachmentsFor(db, ids);
	const linked = clientsOf(db, ids);
	const files = filesFor(db, ids);
	return rows.map((r) => ({
		...toRecord(
			r.outbox,
			r.clientName,
			attachments.get(r.outbox.id) ?? [],
			linked.get(r.outbox.id) ?? [],
			files.get(r.outbox.id) ?? [],
		),
		references: parseReferences(r.outbox.referencesJson),
		calendar:
			r.outbox.calendarContent && r.outbox.calendarMethod
				? { method: r.outbox.calendarMethod as CalendarPart["method"], content: r.outbox.calendarContent }
				: null,
	}));
}

/** Claims a queued message for one attempt. False if something else got there first. */
export function markSending(id: string, db: Db = getDb()): boolean {
	const result = db
		.update(mailOutbox)
		.set({ state: "sending", attempts: sql`${mailOutbox.attempts} + 1`, updatedAt: now() })
		.where(and(eq(mailOutbox.id, id), eq(mailOutbox.state, "queued")))
		.run();
	return Number((result as { changes: number | bigint }).changes) === 1;
}

/** What goes on the wire for a queued message: its body with the variables filled in now. */
export async function bodyToSend(id: string, db: Db = getDb()): Promise<{ bodyText: string; bodyHtml: string | null }> {
	return filledBody(requireRow(id, db), db);
}

/**
 * `body` is what was actually sent, which becomes the record. `note` is what
 * a person should still know about a message that did go out.
 */
export function markSent(
	id: string,
	body: { bodyText: string; bodyHtml: string | null },
	note: string | null,
	db: Db = getDb(),
): void {
	const stamp = now();
	db.update(mailOutbox)
		.set({
			state: "sent",
			sentAt: stamp,
			lastError: note?.slice(0, 1000) ?? null,
			bodyText: body.bodyText,
			bodyHtml: body.bodyHtml,
			updatedAt: stamp,
		})
		.where(eq(mailOutbox.id, id))
		.run();
	const sent = db.select().from(mailOutbox).where(eq(mailOutbox.id, id)).get();
	if (!sent) return;
	const recipients = [sent.toJson, sent.ccJson, sent.bccJson].flatMap(parseAddresses).map((a) => a.address);
	accountantHandoffs.markSent(id, recipients, stamp, db);
	watches.startForSent(id, db);
}

export function markFailed(id: string, error: string, requeue: boolean, db: Db = getDb()): void {
	const stamp = now();
	db.update(mailOutbox)
		.set({ state: requeue ? "queued" : "failed", lastError: error.slice(0, 1000), updatedAt: stamp })
		.where(eq(mailOutbox.id, id))
		.run();
}

const INTERRUPTED = "Juno closed while this was being sent. Check Sent before trying again.";

/**
 * For startup, before anything sends: a row still `sending` belongs to a run
 * that ended mid-send. The server may or may not have taken it, so it waits
 * for a person and is never queued again here. Returns how many there were.
 */
export function failInterrupted(db: Db = getDb()): number {
	const result = db
		.update(mailOutbox)
		.set({ state: "failed", lastError: INTERRUPTED, updatedAt: now() })
		.where(and(eq(mailOutbox.state, "sending"), isNull(mailOutbox.deletedAt)))
		.run();
	return Number((result as { changes: number | bigint }).changes);
}

export function markAppended(id: string, error: string | null, db: Db = getDb()): void {
	const stamp = now();
	db.update(mailOutbox)
		.set({
			appendedToSentAt: error ? null : stamp,
			appendError: error ? error.slice(0, 500) : null,
			updatedAt: stamp,
		})
		.where(eq(mailOutbox.id, id))
		.run();
}
