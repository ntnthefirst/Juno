/**
 * Files attached to an outgoing message from this machine, rather than from
 * Documents: chosen in the composer's picker or dropped on it.
 *
 * Any kind of file can be attached, the way any mail client allows. Such a
 * file is sent and forgotten. A PDF becomes a document only when the person
 * ticks "Add to documents" for it, and then only once the message has actually
 * gone, so a draft that is thrown away leaves nothing behind in Documents.
 * Documents keeps the PDF paperwork and nothing else, so another kind is
 * never kept.
 *
 * Until it is sent the draft holds a copy, under the outbox folder at a path
 * built from ids, never from the name the file arrived with. The original can
 * be moved or deleted and the draft still has its file. The copy is removed
 * once the message is sent or the draft is gone; the row stays, so the outbox
 * can still say what went with it.
 *
 * No agent tool adds a file from this computer: an agent would have to name a
 * path, which no tool may take (.claude/rules/mcp.md section 7). An agent
 * attaches what Juno already keeps, by id: a document, a project's file
 * (`addFromProject`), or a file that came in with a received mail
 * (`addFromReceived`, and `forward`, which passes a message on with its files).
 *
 * No Electron import, so every rule here is covered by a test. The picker is in
 * mail-outbox-picker.ts.
 */
import { and, asc, eq, inArray, isNotNull, isNull, or } from "drizzle-orm";
import { existsSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { basename, join } from "node:path";
import { mimeTypeOf } from "../../shared/mime";
import type { MailForwardInput, MailOutboxMessage } from "../../shared/types";
import { getDb, type Db } from "../db";
import { now, uuidv7 } from "../db/columns";
import { mailAttachments, mailMessages, mailOutbox, mailOutboxFiles } from "../db/schema";
import { keepSentFile } from "./document-import";
import * as outbox from "./mail-outbox";
import { attachmentsOf, forwardedAttachments } from "./mail-original-files";
import { attachmentPath } from "./mail-threads";
import * as projectAssets from "./project-assets";
import type { OutgoingAttachment } from "./mail-transport";

/**
 * Largest file that can be attached from this machine. Most mail servers
 * refuse a message much past 25 MB, and saying so here is kinder than a
 * refusal from the server after the upload.
 */
export const MAX_OUTBOX_FILE_BYTES = 25 * 1024 * 1024;

type Row = typeof mailOutboxFiles.$inferSelect;

let directory = "";

/** Injected once at startup, like every other folder, so this stays testable in plain Node. */
export function configureOutboxFiles(dir: string): void {
	directory = dir;
}

function storageDir(): string {
	if (!directory) throw new Error("configureOutboxFiles() was not called before a file was attached.");
	if (!existsSync(directory)) mkdirSync(directory, { recursive: true });
	return directory;
}

/** Both parts are UUIDs this module made, so the path cannot leave the folder. */
function absolute(relativePath: string): string {
	return join(storageDir(), relativePath);
}

/** The name a recipient sees: no folders, no control characters, never empty. */
function cleanName(fileName: string): string {
	// Backslashes become slashes first, so a Windows path loses its folders too.
	const base = basename(String(fileName ?? "").replace(/\\/g, "/"));
	const printable = [...base].filter((character) => {
		const code = character.charCodeAt(0);
		return code >= 32 && code !== 127;
	});
	return printable.join("").trim() || "attachment";
}

function requireFile(id: string, db: Db): Row {
	const row = db
		.select()
		.from(mailOutboxFiles)
		.where(and(eq(mailOutboxFiles.id, id), isNull(mailOutboxFiles.deletedAt)))
		.get();
	if (!row) throw new Error("That attachment is no longer on the message.");
	return row;
}

async function messageOf(outboxId: string, db: Db): Promise<MailOutboxMessage> {
	const message = await outbox.get(outboxId, db);
	if (!message) throw new Error("That message does not exist.");
	return message;
}

/**
 * Attaches a file the window read from a drop. The bytes, never a path: the
 * window has none to give (.claude/rules/security.md section 2).
 */
export async function add(
	outboxId: string,
	input: { fileName: string; data: Uint8Array; fileDate?: string },
	db: Db = getDb(),
): Promise<MailOutboxMessage> {
	return stage(outboxId, { ...input, sourceAssetId: null }, db);
}

async function stage(
	outboxId: string,
	input: { fileName: string; data: Uint8Array; fileDate?: string; sourceAssetId: string | null },
	db: Db,
): Promise<MailOutboxMessage> {
	const name = cleanName(input.fileName);
	const bytes = Buffer.from(input.data);
	if (bytes.length === 0) throw new Error(`"${name}" is empty. Choose the file again.`);
	if (bytes.length > MAX_OUTBOX_FILE_BYTES) {
		throw new Error(`"${name}" is larger than 25 MB, which most mail servers refuse. Share it another way.`);
	}
	// Checked before anything is written, and touched after, so a message that
	// is no longer a draft gains no file and an agent's pending request to send
	// it is no longer the message that was approved.
	outbox.requireEditable(outboxId, db);

	const id = uuidv7();
	const relativePath = join(outboxId, id);
	mkdirSync(join(storageDir(), outboxId), { recursive: true });
	writeFileSync(absolute(relativePath), bytes);

	const date = input.fileDate && !Number.isNaN(new Date(input.fileDate).getTime()) ? input.fileDate : now();
	db.insert(mailOutboxFiles)
		.values({
			id,
			outboxId,
			fileName: name,
			mimeType: mimeTypeOf(name),
			byteSize: bytes.length,
			fileDate: new Date(date).toISOString(),
			relativePath,
			sourceAssetId: input.sourceAssetId,
		})
		.run();
	outbox.touchDraft(outboxId, db);
	return messageOf(outboxId, db);
}

/**
 * Attaches a file the main process's own picker returned. Never reached from
 * the window with a path of its choosing: the picker calls it and nothing else.
 */
export async function addFromPath(outboxId: string, path: string, db: Db = getDb()): Promise<MailOutboxMessage> {
	const name = basename(path);
	const size = statSync(path).size;
	if (size > MAX_OUTBOX_FILE_BYTES) {
		throw new Error(`"${name}" is larger than 25 MB, which most mail servers refuse. Share it another way.`);
	}
	return add(
		outboxId,
		{ fileName: name, data: new Uint8Array(readFileSync(path)), fileDate: statSync(path).mtime.toISOString() },
		db,
	);
}

/**
 * Attaches a file of a project: the photo of the wall, the drawing, the price
 * sheet. Named by its id, so an agent can do it as well as the window, and
 * copied like any other file, so moving the original after attaching does not
 * change what is sent. It is a project file already, so it is never kept again.
 */
export async function addFromProject(outboxId: string, assetId: string, db: Db = getDb()): Promise<MailOutboxMessage> {
	const asset = await projectAssets.get(assetId, db);
	if (!asset) throw new Error("That file is no longer in its project.");
	const { path } = projectAssets.pathOf(assetId, db);
	if (statSync(path).size > MAX_OUTBOX_FILE_BYTES) {
		throw new Error(`"${asset.fileName}" is larger than 25 MB, which most mail servers refuse. Share it another way.`);
	}
	return stage(
		outboxId,
		{
			fileName: asset.fileName,
			data: new Uint8Array(readFileSync(path)),
			fileDate: statSync(path).mtime.toISOString(),
			sourceAssetId: asset.id,
		},
		db,
	);
}

type Received = { id: string; filename: string; path: string; size: number; date: string };

/**
 * Attachments of received mail, by id, each with its file: the bytes Juno
 * pulled, under the mail folder. One whose message was deleted is not offered,
 * and one whose file is gone, or is too large to send, says so by name.
 */
function receivedFiles(attachmentIds: string[], db: Db): Received[] {
	if (attachmentIds.length === 0) return [];
	const rows = db
		.select({ id: mailAttachments.id, sentAt: mailMessages.sentAt, internalDate: mailMessages.internalDate })
		.from(mailAttachments)
		.innerJoin(mailMessages, eq(mailAttachments.messageId, mailMessages.id))
		.where(and(inArray(mailAttachments.id, attachmentIds), isNull(mailAttachments.deletedAt), isNull(mailMessages.deletedAt)))
		.all();
	const dates = new Map(rows.map((row) => [row.id, row.sentAt ?? row.internalDate]));
	return attachmentIds.map((id) => {
		if (!dates.has(id)) throw new Error("That attachment does not exist.");
		const { path, filename } = attachmentPath(id, db);
		if (!existsSync(path)) {
			throw new Error(`"${filename}" has not been downloaded to this machine yet. Open the message once, then try again.`);
		}
		const size = statSync(path).size;
		if (size > MAX_OUTBOX_FILE_BYTES) {
			throw new Error(`"${filename}" is larger than 25 MB, which most mail servers refuse. Share it another way.`);
		}
		return { id, filename, path, size, date: dates.get(id) ?? now() };
	});
}

async function stageReceived(outboxId: string, file: Received, db: Db): Promise<MailOutboxMessage> {
	return stage(
		outboxId,
		{ fileName: file.filename, data: new Uint8Array(readFileSync(file.path)), fileDate: file.date, sourceAssetId: null },
		db,
	);
}

/**
 * Attaches a file that came in with a received mail to a draft, straight from
 * the message, without keeping it as a document first. Named by its id and
 * copied like any other file, so the draft keeps its own copy.
 */
export async function addFromReceived(outboxId: string, attachmentId: string, db: Db = getDb()): Promise<MailOutboxMessage> {
	const [file] = receivedFiles([String(attachmentId)], db);
	return stageReceived(outboxId, file!, db);
}

/** Refuses a set of files that no mail server would take in one message, counting what the draft already holds. */
function assertTogether(files: { size: number }[], alreadyOn: number, ending = ""): void {
	const total = files.reduce((sum, file) => sum + file.size, 0) + alreadyOn;
	if (total > MAX_OUTBOX_FILE_BYTES) {
		throw new Error(`The attachments are larger than 25 MB together, which most mail servers refuse.${ending}`);
	}
}

/**
 * Puts files on a draft all or none: a file that fails takes the ones put on
 * before it off again, so the draft never holds half of what was asked for.
 */
async function attachAll(outboxId: string, files: Received[], db: Db): Promise<MailOutboxMessage> {
	const before = new Set(liveRows(outboxId, db).map((row) => row.id));
	try {
		for (const file of files) await stageReceived(outboxId, file, db);
	} catch (cause) {
		for (const row of liveRows(outboxId, db)) {
			if (!before.has(row.id)) await remove(row.id, db).catch(() => undefined);
		}
		throw cause;
	}
	return messageOf(outboxId, db);
}

/**
 * The files of the message being passed on, ready to copy: for a received
 * message every attachment but its inline pictures (the choice a forward makes
 * when nobody names any), and for something Juno sent that has not come back
 * from the Sent folder the files it still holds a copy of.
 */
function originalFiles(originalId: string, db: Db): Received[] {
	const received = db
		.select({ id: mailMessages.id })
		.from(mailMessages)
		.where(and(eq(mailMessages.id, originalId), isNull(mailMessages.deletedAt)))
		.get();
	if (received) return receivedFiles(forwardedAttachments(originalId, db).map((row) => row.id), db);

	const sent = db
		.select({ id: mailOutbox.id, state: mailOutbox.state })
		.from(mailOutbox)
		.where(and(eq(mailOutbox.id, originalId), isNull(mailOutbox.deletedAt)))
		.get();
	if (!sent) throw new Error("That message does not exist.");
	if (sent.state !== "queued" && sent.state !== "sending" && sent.state !== "sent") {
		throw new Error("Only a message that has been sent can be forwarded. Open a draft to edit it.");
	}
	return liveRows(sent.id, db)
		.filter((row) => row.relativePath)
		.map((row) => {
			const path = absolute(row.relativePath!);
			if (!existsSync(path)) {
				throw new Error(`"${row.fileName}" is no longer on this machine, so it cannot be passed on.`);
			}
			const size = statSync(path).size;
			if (size > MAX_OUTBOX_FILE_BYTES) {
				throw new Error(`"${row.fileName}" is larger than 25 MB, which most mail servers refuse. Share it another way.`);
			}
			return { id: row.id, filename: row.fileName, path, size, date: row.fileDate };
		});
}

/**
 * Puts the original's files on a forward the window has made a draft of, all
 * or none. The window's counterpart of what `forward` does in one call for an
 * agent: the same files, chosen by the same rule, and the same limit, counting
 * what the draft already holds. A message with no files leaves the draft as it
 * is. The draft must still be editable.
 */
export async function addOriginals(outboxId: string, originalId: string, db: Db = getDb()): Promise<MailOutboxMessage> {
	outbox.requireEditable(outboxId, db);
	const files = originalFiles(String(originalId ?? ""), db);
	if (files.length === 0) return messageOf(outboxId, db);
	assertTogether(
		files,
		liveRows(outboxId, db).reduce((sum, row) => sum + row.byteSize, 0),
	);
	return attachAll(outboxId, files, db);
}

/**
 * Passes a received message on to somebody else, as a draft, with the files it
 * came with: what `createReply` writes for a forward, plus a copy of each
 * attachment. Inline pictures are left out unless they are named, because the
 * quote is text and has no place for them.
 *
 * Every file is checked before the draft is made, and a draft that could not
 * take all of them is taken away again, so a forward is whole or absent.
 * Plain only: a styled mail is never a forward (`MailStyledReplyError`).
 */
export async function forward(input: MailForwardInput, db: Db = getDb()): Promise<MailOutboxMessage> {
	if ((input as { layout?: unknown }).layout) throw new outbox.MailStyledReplyError();
	const messageId = String(input.messageId ?? "");
	const message = db
		.select({ id: mailMessages.id })
		.from(mailMessages)
		.where(and(eq(mailMessages.id, messageId), isNull(mailMessages.deletedAt)))
		.get();
	if (!message) throw new Error("That message does not exist.");

	const own = attachmentsOf(messageId, db);
	let chosen: string[];
	if (input.attachmentIds !== undefined) {
		if (!Array.isArray(input.attachmentIds)) throw new Error("Pass the attachments as a list of ids.");
		const ownIds = new Set(own.map((row) => row.id));
		chosen = [...new Set(input.attachmentIds.map(String))];
		const stranger = chosen.find((id) => !ownIds.has(id));
		if (stranger !== undefined) {
			throw new Error(`The attachment "${stranger}" is not one of this message's. Read them with mail.messages.get.`);
		}
	} else if (input.includeAttachments === false) {
		chosen = [];
	} else {
		chosen = forwardedAttachments(messageId, db).map((row) => row.id);
	}
	const files = receivedFiles(chosen, db);
	assertTogether(files, 0, " Pass attachment_ids with the ones to send.");

	const draft = await outbox.createReply(
		{
			messageId,
			mode: "forward",
			to: input.to,
			...(input.cc ? { cc: input.cc } : {}),
			...(input.bcc ? { bcc: input.bcc } : {}),
			...(input.bodyText !== undefined ? { bodyText: input.bodyText } : {}),
			...(input.bodyMarkdown !== undefined ? { bodyMarkdown: input.bodyMarkdown } : {}),
			...(input.actor ? { actor: input.actor } : {}),
			...(input.signature !== undefined ? { signature: input.signature } : {}),
		},
		db,
	);
	try {
		return await attachAll(draft.id, files, db);
	} catch (cause) {
		await outbox.remove(draft.id, db).catch(() => undefined);
		throw cause;
	}
}

function removeCopy(row: Pick<Row, "relativePath">): void {
	if (!row.relativePath) return;
	rmSync(absolute(row.relativePath), { force: true });
}

/** Takes a file off a message that has not gone. The copy goes with it. */
export async function remove(id: string, db: Db = getDb()): Promise<MailOutboxMessage> {
	const row = requireFile(id, db);
	outbox.requireEditable(row.outboxId, db);
	const stamp = now();
	db.update(mailOutboxFiles)
		.set({ deletedAt: stamp, updatedAt: stamp, relativePath: null })
		.where(eq(mailOutboxFiles.id, id))
		.run();
	removeCopy(row);
	outbox.touchDraft(row.outboxId, db);
	return messageOf(row.outboxId, db);
}

/**
 * Whether the file is kept once the message is sent: a PDF as a document,
 * anything else as a file of the message's project. Changes nothing about what
 * is sent, so an agent's request to send the draft stays the message that was
 * asked about.
 */
export async function setKeep(id: string, keep: boolean, db: Db = getDb()): Promise<MailOutboxMessage> {
	const row = requireFile(id, db);
	const message = outbox.requireEditable(row.outboxId, db);
	if (keep && !outbox.keepsAs({ ...row, projectId: message.projectId })) {
		throw new Error(
			row.sourceAssetId
				? `"${row.fileName}" is a project file already.`
				: `"${row.fileName}" is not a PDF, so it would be kept as a project file, and this message has no project. It is sent and not kept.`,
		);
	}
	db.update(mailOutboxFiles)
		.set({ keep, updatedAt: now() })
		.where(eq(mailOutboxFiles.id, id))
		.run();
	return messageOf(row.outboxId, db);
}

/** Live files on one message. */
function liveRows(outboxId: string, db: Db): Row[] {
	return db
		.select()
		.from(mailOutboxFiles)
		.where(and(eq(mailOutboxFiles.outboxId, outboxId), isNull(mailOutboxFiles.deletedAt)))
		.orderBy(asc(mailOutboxFiles.createdAt), asc(mailOutboxFiles.id))
		.all();
}

/** What the sender attaches. Refuses rather than sending the message without a file it was written with. */
export function toSend(outboxId: string, db: Db = getDb()): OutgoingAttachment[] {
	return liveRows(outboxId, db).map((row) => {
		const path = row.relativePath ? absolute(row.relativePath) : null;
		if (!path || !existsSync(path)) {
			throw new Error(`"${row.fileName}" is no longer on this machine. Attach it again, then send.`);
		}
		return { filename: row.fileName, path, contentType: row.mimeType };
	});
}

/**
 * After a message has gone: the files marked to keep are kept, a PDF as a
 * document under the message's client and project, anything else as a file of
 * its project, and every copy is removed. A file that cannot be kept says why
 * on its row and does not undo the send.
 */
export async function afterSent(
	message: { id: string; clientId: string | null; projectId: string | null },
	db: Db = getDb(),
): Promise<void> {
	for (const row of liveRows(message.id, db)) {
		const target = outbox.keepsAs({ ...row, projectId: message.projectId });
		if (row.keep && target && row.relativePath && !row.documentId && !row.keptAssetId) {
			try {
				if (target === "document") {
					const document = await keepSentFile(
						{
							data: new Uint8Array(readFileSync(absolute(row.relativePath))),
							fileName: row.fileName,
							fileDate: row.fileDate,
							clientId: message.clientId,
							projectId: message.projectId,
						},
						db,
					);
					db.update(mailOutboxFiles)
						.set({ documentId: document.id, keepError: null, updatedAt: now() })
						.where(eq(mailOutboxFiles.id, row.id))
						.run();
				} else if (message.projectId) {
					const asset = await projectAssets.add(
						{ projectId: message.projectId, sourcePath: absolute(row.relativePath), fileName: row.fileName },
						db,
					);
					db.update(mailOutboxFiles)
						.set({ keptAssetId: asset.id, keepError: null, updatedAt: now() })
						.where(eq(mailOutboxFiles.id, row.id))
						.run();
				}
			} catch (cause) {
				db.update(mailOutboxFiles)
					.set({
						keepError: (cause instanceof Error ? cause.message : "It could not be kept.").slice(0, 500),
						updatedAt: now(),
					})
					.where(eq(mailOutboxFiles.id, row.id))
					.run();
			}
		}
		removeCopy(row);
		db.update(mailOutboxFiles)
			.set({ relativePath: null, updatedAt: now() })
			.where(eq(mailOutboxFiles.id, row.id))
			.run();
	}
}

/**
 * Removes copies nothing will send any more: files taken off, and files of a
 * message that was sent or deleted. Run at startup, so a crash
 * between sending and tidying up leaves nothing behind for long.
 */
export function prune(db: Db = getDb()): number {
	const rows = db
		.select({ id: mailOutboxFiles.id, relativePath: mailOutboxFiles.relativePath })
		.from(mailOutboxFiles)
		.innerJoin(mailOutbox, eq(mailOutboxFiles.outboxId, mailOutbox.id))
		.where(
			and(
				isNotNull(mailOutboxFiles.relativePath),
				or(
					isNotNull(mailOutboxFiles.deletedAt),
					isNotNull(mailOutbox.deletedAt),
					eq(mailOutbox.state, "sent"),
				),
			),
		)
		.all();
	for (const row of rows) {
		removeCopy(row);
		db.update(mailOutboxFiles)
			.set({ relativePath: null, updatedAt: now() })
			.where(eq(mailOutboxFiles.id, row.id))
			.run();
	}
	return rows.length;
}
