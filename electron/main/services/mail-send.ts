/**
 * The sender: takes what the outbox has queued, sends it, and copies it into
 * the Sent folder. Reads `queued` and nothing else, so the gate in
 * ./mail-outbox.ts is the only way a message reaches it.
 *
 * One attempt claims the row (`queued` to `sending`) before anything touches
 * the network, so two ticks can never send the same message twice. A failure
 * to reach the server is retried a few times on later ticks; a refusal by the
 * server is final until a person presses retry. So is a connection lost at a
 * point where the server may already have the message.
 */
import { and, eq, isNull } from "drizzle-orm";
import { existsSync } from "node:fs";
import { extensionOf, mimeTypeOf } from "../../shared/mime";
import { ownerDisplayName } from "../../shared/owner";
import type { MailAddress, MailOutboxMessage } from "../../shared/types";
import { getDb, type Db } from "../db";
import { documents, mailFolders } from "../db/schema";
import * as accounts from "./mail-accounts";
import * as outbox from "./mail-outbox";
import * as outboxFiles from "./mail-outbox-files";
import { describeMailError } from "./mail-source";
import { appendToSent, sendMessage, type OutgoingAttachment } from "./mail-transport";
import * as settings from "./settings";

const BATCH = 5;
const MAX_AUTOMATIC_ATTEMPTS = 3;
const TICK_MS = 30 * 1000;

type Listener = (message: MailOutboxMessage) => void;

interface SendConfig {
	isPaused?: () => boolean;
	/**
	 * Renders a document's PDF and returns its path. Injected because the real
	 * renderer needs an Electron window, and this module has to run in a test.
	 */
	renderDocumentPdf?: (documentId: string) => Promise<string | null>;
	/**
	 * Called once a message is actually sent, so the account's folders can be
	 * pulled again straight away rather than waiting for the sync scheduler's
	 * own interval. Injected the same way as renderDocumentPdf: production
	 * wires it to a real sync, a test does not have to.
	 */
	onSent?: (accountId: string) => void;
}

let config: SendConfig = {};
let timer: NodeJS.Timeout | null = null;
let running = false;
const listeners = new Set<Listener>();

export function configureMailSend(next: SendConfig): void {
	config = next;
}

export function onChange(listener: Listener): () => void {
	listeners.add(listener);
	return () => listeners.delete(listener);
}

async function publish(id: string, db: Db): Promise<void> {
	const record = await outbox.get(id, db);
	if (record) for (const listener of listeners) listener(record);
}

/** A connection-level failure is worth another go; a server saying no is not. */
function isTransient(error: unknown): boolean {
	const code = (error as { code?: string; responseCode?: number }).code;
	const response = (error as { responseCode?: number }).responseCode;
	if (response !== undefined) return response >= 400 && response < 500;
	return ["ECONNRESET", "ECONNREFUSED", "ETIMEDOUT", "ETIMEOUT", "EAI_AGAIN", "ENOTFOUND", "ESOCKET", "ECONNECTION"].includes(code ?? "");
}

/** The SMTP steps that all come before the first byte of the message. */
const BEFORE_BODY = /^(API|EHLO|HELO|LHLO|STARTTLS|AUTH|MAIL FROM|RCPT TO|RSET)/;

/**
 * Whether a failed hand-over could still have delivered the message, in which
 * case sending it again could deliver it twice. An answer from the server is a
 * plain no. Without one, a connection that broke is only harmless when it
 * provably never got as far as the message: nodemailer reports a timeout or a
 * close during the body the same way as one before it.
 */
function mayHaveArrived(error: unknown): boolean {
	const { code, responseCode, command, syscall, message } = error as {
		code?: string;
		responseCode?: number;
		command?: string;
		syscall?: string;
		message?: string;
	};
	if (responseCode !== undefined) return false;
	if (command === "DATA") return true;
	if (command && BEFORE_BODY.test(command)) return false;
	if (syscall === "connect" || syscall === "getaddrinfo") return false;
	if (message === "Connection timeout" || message === "Greeting never received") return false;
	if (message === "Unexpected socket close") return true;
	return ["ECONNRESET", "ETIMEDOUT", "ESOCKET", "ECONNECTION", "EPIPE"].includes(code ?? "");
}

/**
 * The file for a document attachment: the document's newest version, which is
 * what sending it means (decision 39), rendered now if it has none. A signed
 * copy is a version, so a signed document goes out signed, and a copy the
 * client countersigned and sent back afterwards goes out as that copy rather
 * than the older one Juno signed.
 */
async function resolveAttachment(
	db: Db,
	attachment: { documentId: string; filename: string },
): Promise<OutgoingAttachment> {
	const document = db
		.select({ pdfPath: documents.pdfPath })
		.from(documents)
		.where(and(eq(documents.id, attachment.documentId), isNull(documents.deletedAt)))
		.get();
	if (!document) throw new Error(`The attached document "${attachment.filename}" no longer exists.`);
	let path = document.pdfPath;
	if (!path || !existsSync(path)) {
		if (!config.renderDocumentPdf) {
			throw new Error(`"${attachment.filename}" has no PDF yet. Open the document and render it first.`);
		}
		path = await config.renderDocumentPdf(attachment.documentId);
	}
	if (!path || !existsSync(path)) {
		throw new Error(`The PDF for "${attachment.filename}" could not be found or rendered.`);
	}
	// The newest version can be any file (decision 75). It goes out as what it
	// is, so a Word version is named and typed as Word, not as a PDF.
	const extension = extensionOf(path);
	if (extension && extension !== "pdf") {
		return {
			filename: attachment.filename.replace(/\.pdf$/i, "") + `.${extension}`,
			path,
			contentType: mimeTypeOf(path),
		};
	}
	return { filename: attachment.filename, path, contentType: "application/pdf" };
}

async function sendOne(message: outbox.QueuedMessage, db: Db): Promise<void> {
	if (!outbox.markSending(message.id, db)) return;
	await publish(message.id, db);

	let connection: { host: string; username: string } = { host: "", username: "" };
	// Until the transport has the message, no failure can have delivered it.
	let handedOver = false;
	try {
		const smtp = await accounts.smtpConnectionFor(message.accountId, db);
		connection = smtp;
		const owner = await settings.getOwner();
		const from: MailAddress = {
			name: smtp.fromName || ownerDisplayName(owner) || null,
			address: smtp.fromAddress,
		};
		const attachments: OutgoingAttachment[] = [];
		for (const attachment of message.attachments) {
			attachments.push(await resolveAttachment(db, attachment));
		}
		attachments.push(...outboxFiles.toSend(message.id, db));
		const body = await outbox.bodyToSend(message.id, db);

		handedOver = true;
		const result = await sendMessage(smtp, {
			messageId: message.messageId,
			from,
			to: message.to,
			cc: message.cc,
			bcc: message.bcc,
			subject: message.subject,
			text: body.bodyText,
			html: body.bodyHtml,
			inReplyTo: message.inReplyTo,
			references: message.references,
			attachments,
			calendar: message.calendar,
		});
		if (result.rejected.length > 0 && result.accepted.length === 0) {
			throw Object.assign(new Error(`The server refused every recipient: ${result.rejected.join(", ")}.`), {
				responseCode: 550,
			});
		}
		const refused =
			result.rejected.length > 0 ? `Sent, but the server refused: ${result.rejected.join(", ")}.` : null;
		outbox.markSent(message.id, body, refused, db);
		await publish(message.id, db);

		// Files from this machine are kept now, if they were marked to be, and
		// their copies go. Never fails the send: the message has already left.
		try {
			await outboxFiles.afterSent(message, db);
			await publish(message.id, db);
		} catch {
			// Each file records its own failure; anything left is tidied at startup.
		}

		// The copy in Sent is a courtesy to the phone, not part of sending. Its
		// failure is recorded on the row and never turns a sent message into a
		// failed one.
		try {
			const sent = db
				.select({ path: mailFolders.path })
				.from(mailFolders)
				.where(
					and(
						eq(mailFolders.accountId, message.accountId),
						eq(mailFolders.specialUse, "sent"),
						isNull(mailFolders.deletedAt),
					),
				)
				.get();
			if (!sent) {
				outbox.markAppended(message.id, "No Sent folder is known for this account yet. Sync it once.", db);
			} else {
				const imap = await accounts.connectionFor(message.accountId, db);
				await appendToSent(imap, sent.path, result.raw, new Date().toISOString());
				outbox.markAppended(message.id, null, db);
			}
		} catch (error) {
			outbox.markAppended(message.id, describeMailError(error, connection), db);
		}
		// The message reached the server; the local copy of Sent (and anything
		// else that changed while sending, such as a reply already back in the
		// Inbox) is worth pulling now rather than on the next scheduled tick.
		config.onSent?.(message.accountId);
	} catch (error) {
		const attempts = message.attempts + 1;
		const unsure = handedOver && mayHaveArrived(error);
		const requeue = !unsure && isTransient(error) && attempts < MAX_AUTOMATIC_ATTEMPTS;
		const text =
			error instanceof Error && !(error as { code?: string }).code && !(error as { responseCode?: number }).responseCode
				? error.message
				: describeMailError(error, connection);
		const after = unsure
			? " The message may have been delivered. Check Sent before sending it again."
			: requeue
				? " Trying again shortly."
				: "";
		outbox.markFailed(message.id, `${text}${after}`, requeue, db);
	}
	await publish(message.id, db);
}

/** One pass over the queue. Safe to call from anywhere; a second call waits its turn. */
export async function processQueue(db: Db = getDb()): Promise<number> {
	if (running || config.isPaused?.()) return 0;
	running = true;
	let sent = 0;
	try {
		const queued = await outbox.nextQueued(BATCH, db);
		for (const message of queued) {
			if (config.isPaused?.()) break;
			await sendOne(message, db);
			sent += 1;
		}
	} finally {
		running = false;
	}
	return sent;
}

let unsubscribe: (() => void) | null = null;

/** A tick every half minute, and a run the moment something is queued. */
export function startScheduler(db: Db = getDb()): void {
	if (timer) return;
	// Nothing of this run is sending yet, so a `sending` row was left behind.
	if (!running) outbox.failInterrupted(db);
	timer = setInterval(() => void processQueue().catch(() => undefined), TICK_MS);
	timer.unref();
	unsubscribe = outbox.onQueued(() => {
		// Deferred a tick so the row is committed and the caller has its answer
		// before the network is touched.
		setTimeout(() => void processQueue().catch(() => undefined), 50);
	});
}

export function stopScheduler(): void {
	if (timer) clearInterval(timer);
	timer = null;
	unsubscribe?.();
	unsubscribe = null;
}

/** Test seam. Never called by application code. */
export function resetForTests(): void {
	stopScheduler();
	running = false;
	listeners.clear();
	config = {};
}
