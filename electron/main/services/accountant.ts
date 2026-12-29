/**
 * Handing files to the accountant. Juno raises no invoice and keeps no books
 * (decision 9): it mails a file to an address and remembers that it did.
 *
 * There is no second way to send. Each file becomes an ordinary draft with that
 * file attached and goes through `requestSend` in ./mail-outbox.ts, so it sits
 * in the outbox and in Sent like any mail. The window calls `send` when a
 * person presses the button; an agent's call parks first, with `review` as what
 * the person reads and `verify` refusing anything that changed since.
 */
import { and, eq, isNull } from "drizzle-orm";
import { existsSync, readFileSync, statSync } from "node:fs";
import { extensionOf } from "../../shared/mime";
import type {
	AccountantQueued,
	AccountantSendResult,
	AccountantSettings,
	AccountantSettingsPatch,
	AccountantSources,
} from "../../shared/types";
import { getDb, type Db } from "../db";
import { documentVersions, mailAttachments, mailMessages } from "../db/schema";
import * as handoffs from "./accountant-handoffs";
import * as versions from "./document-versions";
import { get as getDocument } from "./documents";
import * as accounts from "./mail-accounts";
import * as outbox from "./mail-outbox";
import * as outboxFiles from "./mail-outbox-files";
import { attachmentPath } from "./mail-threads";
import * as settings from "./settings";

export const MAX_HANDOFF_BYTES = 20 * 1024 * 1024;

export type AccountantErrorCode =
	| "invalid-address"
	| "no-address"
	| "no-account"
	| "no-source"
	| "missing-file"
	| "too-large"
	| "changed";

export class AccountantError extends Error {
	constructor(
		readonly code: AccountantErrorCode,
		message: string,
	) {
		super(message);
		this.name = "AccountantError";
	}
}

const ADDRESS = /^[^\s@,;<>]+@[^\s@,;<>]+\.[^\s@,;<>]+$/;

export async function getSettings(): Promise<AccountantSettings> {
	return settings.getAccountant();
}

async function checkedPatch(patch: AccountantSettingsPatch, db: Db): Promise<AccountantSettingsPatch> {
	const out: AccountantSettingsPatch = {};
	if (patch.email !== undefined) {
		const email = String(patch.email).trim().toLowerCase();
		if (email && !ADDRESS.test(email)) {
			throw new AccountantError(
				"invalid-address",
				`"${patch.email}" is not one email address. Give the accountant's inbox address, for example inbox@yourbooks.be.`,
			);
		}
		out.email = email;
	}
	if (patch.label !== undefined) out.label = String(patch.label).trim().slice(0, 60);
	if (patch.accountId !== undefined) {
		const id = patch.accountId ? String(patch.accountId) : null;
		if (id && !(await accounts.get(id, db))) {
			throw new AccountantError("no-account", "That mail account does not exist. Choose one of your accounts.");
		}
		out.accountId = id;
	}
	return out;
}

export async function setSettings(patch: AccountantSettingsPatch, db: Db = getDb()): Promise<AccountantSettings> {
	return settings.setAccountant(await checkedPatch(patch, db));
}

/** What a person reads before approving an agent's change, and the refusal of one that could not be saved. */
export async function reviewSettings(patch: AccountantSettingsPatch, db: Db = getDb()): Promise<{ preview: string }> {
	const next = { ...(await settings.getAccountant()), ...(await checkedPatch(patch, db)) };
	const account = next.accountId ? await accounts.get(next.accountId, db) : null;
	return {
		preview: [
			"Where files for the accountant are sent from now on.",
			`Address: ${next.email || "(none)"}`,
			`Name: ${next.label || "(none)"}`,
			`Sent from: ${account ? account.email : "the first mail account"}`,
		].join("\n"),
	};
}

interface HandoffFile {
	fileName: string;
	path: string;
	size: number;
	documentId: string | null;
	versionId: string | null;
	attachmentId: string | null;
}

function sizeOf(path: string, fileName: string): number {
	if (!existsSync(path)) {
		throw new AccountantError("missing-file", `"${fileName}" is no longer on this machine. Add the file again, then send it.`);
	}
	const size = statSync(path).size;
	if (size > MAX_HANDOFF_BYTES) {
		throw new AccountantError(
			"too-large",
			`"${fileName}" is larger than 20 MB, which the accountant's inbox will not take. Make it smaller or share it another way.`,
		);
	}
	return size;
}

/** The document's title with the file's own extension: what the person knows it as. */
function nameFor(title: string, path: string): string {
	const base =
		[...title]
			.map((character) => (character.charCodeAt(0) < 32 || '\\/:*?"<>|'.includes(character) ? "_" : character))
			.join("")
			.trim() || "document";
	const extension = extensionOf(path);
	return !extension || base.toLowerCase().endsWith(`.${extension.toLowerCase()}`) ? base : `${base}.${extension}`;
}

async function versionFile(file: versions.VersionFile, db: Db): Promise<HandoffFile> {
	const document = await getDocument(file.documentId, db);
	if (!document) throw new AccountantError("missing-file", "That document no longer exists.");
	const fileName = nameFor(document.title, file.path);
	return {
		fileName,
		path: file.path,
		size: sizeOf(file.path, fileName),
		documentId: file.documentId,
		versionId: file.versionId,
		attachmentId: null,
	};
}

function attachmentFile(attachmentId: string, db: Db): HandoffFile {
	const live = db
		.select({ id: mailAttachments.id })
		.from(mailAttachments)
		.innerJoin(mailMessages, eq(mailAttachments.messageId, mailMessages.id))
		.where(and(eq(mailAttachments.id, attachmentId), isNull(mailAttachments.deletedAt), isNull(mailMessages.deletedAt)))
		.get();
	if (!live) throw new AccountantError("missing-file", "That attachment does not exist.");
	const { path, filename } = attachmentPath(attachmentId, db);
	// Already kept as a document: the hand-off counts for that document too.
	const kept = db
		.select({ id: documentVersions.id, documentId: documentVersions.documentId })
		.from(documentVersions)
		.where(and(eq(documentVersions.mailAttachmentId, attachmentId), isNull(documentVersions.deletedAt)))
		.get();
	return {
		fileName: filename,
		path,
		size: sizeOf(path, filename),
		documentId: kept?.documentId ?? null,
		versionId: kept?.id ?? null,
		attachmentId,
	};
}

function idList(value: unknown): string[] {
	return Array.isArray(value) ? value.map(String).filter(Boolean) : [];
}

/** Every source as a file that can go, each once. Refuses the whole lot when one cannot. */
async function filesOf(input: AccountantSources, db: Db): Promise<HandoffFile[]> {
	const files: HandoffFile[] = [];
	for (const id of idList(input.documentIds)) {
		if (!(await getDocument(id, db))) throw new AccountantError("missing-file", "That document no longer exists.");
		files.push(await versionFile(versions.latestFileOf(id, db), db));
	}
	for (const id of idList(input.versionIds)) files.push(await versionFile(versions.fileOf(id, db), db));
	for (const id of idList(input.attachmentIds)) files.push(attachmentFile(id, db));

	const unique = [...new Map(files.map((file) => [file.attachmentId ?? file.versionId!, file])).values()];
	if (unique.length === 0) throw new AccountantError("no-source", "Choose at least one file to send to the accountant.");
	return unique;
}

async function prepare(input: AccountantSources, db: Db) {
	const stored = await settings.getAccountant();
	if (!stored.email) {
		throw new AccountantError("no-address", "No accountant address is set. Add it under Settings > Accounting.");
	}
	const account = stored.accountId ? await accounts.get(stored.accountId, db) : ((await accounts.list(db))[0] ?? null);
	if (!account) {
		throw new AccountantError(
			"no-account",
			stored.accountId
				? "The account chosen for the accountant no longer exists. Choose another under Settings > Accounting."
				: "There is no mail account to send from. Add one in settings.",
		);
	}
	if (!account.smtpHost) {
		throw new AccountantError("no-account", `${account.email} has no outgoing server. Add one in account settings.`);
	}
	return { address: stored.email, label: stored.label, account, files: await filesOf(input, db) };
}

async function queueOne(
	file: HandoffFile,
	accountId: string,
	address: string,
	db: Db,
): Promise<AccountantQueued> {
	const draft = await outbox.createDraft(
		{ accountId, to: [{ name: null, address }], subject: file.fileName, bodyText: `In bijlage: ${file.fileName}.` },
		db,
	);
	try {
		await outboxFiles.add(draft.id, { fileName: file.fileName, data: new Uint8Array(readFileSync(file.path)) }, db);
		// Written before the message is queued, so the sender cannot get there first.
		const handoff = handoffs.record(
			{
				documentId: file.documentId,
				versionId: file.versionId,
				mailAttachmentId: file.attachmentId,
				fileName: file.fileName,
				address,
				outboxMessageId: draft.id,
			},
			db,
		);
		await outbox.requestSend(draft.id, db);
		return {
			fileName: file.fileName,
			outboxMessageId: draft.id,
			handoffId: handoff.id,
			documentId: file.documentId,
			versionId: file.versionId,
			attachmentId: file.attachmentId,
		};
	} catch (cause) {
		handoffs.forget(draft.id, db);
		await outbox.remove(draft.id, db).catch(() => undefined);
		throw cause;
	}
}

/**
 * Queues one mail per file to the accountant. A person's press in the window,
 * or a person's approval of an agent's request. Everything is checked before
 * the first message is made.
 */
export async function send(input: AccountantSources, db: Db = getDb()): Promise<AccountantSendResult> {
	const { address, label, account, files } = await prepare(input, db);
	const queued: AccountantQueued[] = [];
	for (const file of files) queued.push(await queueOne(file, account.id, address, db));
	return { address, label, queued };
}

function sealOf(ready: Awaited<ReturnType<typeof prepare>>): string {
	return JSON.stringify([
		ready.address,
		ready.account.id,
		ready.files.map((file) => [file.attachmentId ?? file.versionId, file.fileName, file.size]),
	]);
}

/** What a person reads before approving an agent's request, and the refusal of one that could not go. */
export async function review(
	input: AccountantSources,
	db: Db = getDb(),
): Promise<{ summary: string; preview: string; seal: string }> {
	const ready = await prepare(input, db);
	const count = ready.files.length === 1 ? "1 file" : `${ready.files.length} files`;
	return {
		summary: `Send ${count} to the accountant (${ready.address})`,
		preview: [
			`From: ${ready.account.email}`,
			`To: ${ready.address}${ready.label ? ` (${ready.label})` : ""}`,
			ready.files.length === 1 ? "One mail:" : `${ready.files.length} mails, one for each file:`,
			...ready.files.map((file) => `- ${file.fileName} (${Math.max(1, Math.round(file.size / 1024))} KB)`),
			"",
			"Subject: the file name. Text: In bijlage: <file name>.",
		].join("\n"),
		seal: sealOf(ready),
	};
}

export async function verify(input: AccountantSources, seal: string | null, db: Db = getDb()): Promise<void> {
	if (seal === null || sealOf(await prepare(input, db)) !== seal) {
		throw new AccountantError(
			"changed",
			"The address or a file changed after this was asked for, so what was approved is not what would go. Ask again.",
		);
	}
}
