/**
 * Mail and projects: a conversation filed under the job it is about, the
 * attachments that go into that job's files, and the files that go out with a
 * message about it.
 */
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createDrizzle, type Db } from "../db";
import { runMigrations } from "../db/migrate";
import { openDatabase } from "../db/node-sqlite-shim";
import * as clientsService from "./clients";
import { importFile } from "./document-import";
import * as documents from "./documents";
import * as accounts from "./mail-accounts";
import { configureCredentialStore, MemoryCredentialStore } from "./mail-credentials";
import * as outbox from "./mail-outbox";
import * as files from "./mail-outbox-files";
import * as sender from "./mail-send";
import { resolveThread } from "./mail-store";
import * as threads from "./mail-threads";
import { configureMailTransport } from "./mail-transport";
import * as assets from "./project-assets";
import { configureProjectStorage } from "./project-storage";
import * as projectsService from "./projects";
import { configureSettings } from "./settings";

const MIGRATIONS = resolve(process.cwd(), "electron/main/db/migrations");

let db: Db;
let run: (statement: string, ...values: unknown[]) => void;
let dir: string;
let accountId: string;

beforeEach(async () => {
	const connection = openDatabase(":memory:");
	runMigrations(connection, MIGRATIONS);
	db = createDrizzle(connection);
	run = (statement, ...values) => {
		connection.prepare(statement).run(...(values as never[]));
	};
	dir = mkdtempSync(join(tmpdir(), "juno-mail-projects-"));
	configureSettings(dir);
	configureCredentialStore(new MemoryCredentialStore());
	documents.configureDocumentStorage(join(dir, "documents"));
	files.configureOutboxFiles(join(dir, "outbox"));
	mkdirSync(join(dir, "mail"), { recursive: true });
	threads.configureMailThreads(join(dir, "mail"));
	configureProjectStorage(join(dir, "projects"));
	configureMailTransport(
		{
			async verify() {
				return;
			},
			async send(_connection, message) {
				return { raw: Buffer.from("raw"), accepted: message.to.map((a) => a.address), rejected: [] };
			},
		},
		async () => undefined,
	);
	sender.resetForTests();
	const account = await accounts.create(
		{ email: "hallo@juno.test", imapHost: "imap.juno.test", smtpHost: "smtp.juno.test", password: "secret" },
		db,
	);
	accountId = account.id;
	const stamp = "2026-10-01T09:00:00.000Z";
	run(
		"INSERT INTO mail_folders (id, owner_id, created_at, updated_at, account_id, path, name) VALUES (?, ?, ?, ?, ?, ?, ?)",
		"inbox", "owner", stamp, stamp, accountId, "INBOX", "Inbox",
	);
});

afterEach(() => {
	rmSync(dir, { recursive: true, force: true });
});

/** A received conversation of one message, optionally with a client and an attachment. */
function received(id: string, input: { clientId?: string | null; attachment?: { name: string; body: string } } = {}) {
	const stamp = "2026-10-02T09:00:00.000Z";
	run(
		"INSERT INTO mail_threads (id, owner_id, created_at, updated_at, account_id, subject, subject_norm, client_id, first_message_at, last_message_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
		id, "owner", stamp, stamp, accountId, "Keuken", "keuken", input.clientId ?? null, stamp, stamp,
	);
	run(
		"INSERT INTO mail_messages (id, owner_id, created_at, updated_at, account_id, folder_id, thread_id, uid, message_id, from_address, internal_date) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
		`${id}-msg`, "owner", stamp, stamp, accountId, "inbox", id, Math.floor(Math.random() * 1e6), `<${id}@client.test>`, "laura@obet.be", stamp,
	);
	if (input.attachment) {
		writeFileSync(join(dir, "mail", `${id}-att`), input.attachment.body);
		run(
			"INSERT INTO mail_attachments (id, owner_id, created_at, updated_at, message_id, filename, mime_type, size, file_path) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
			`${id}-att`, "owner", stamp, stamp, `${id}-msg`, input.attachment.name, "image/jpeg", input.attachment.body.length, `${id}-att`,
		);
	}
}

/** Another attachment on the message `received` made. */
function alsoAttached(thread: string, id: string, input: { name: string; body: string; inline?: boolean; type?: string }) {
	const stamp = "2026-10-02T09:00:00.000Z";
	writeFileSync(join(dir, "mail", id), input.body);
	run(
		"INSERT INTO mail_attachments (id, owner_id, created_at, updated_at, message_id, filename, mime_type, size, file_path, is_inline, content_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
		id, "owner", stamp, stamp, `${thread}-msg`, input.name, input.type ?? "application/pdf", input.body.length, id, input.inline ? 1 : 0, input.inline ? "logo" : null,
	);
}

describe("paging a thread list", () => {
	it("reads every conversation of a project across pages, with no repeat and no gap", async () => {
		const kitchen = await projectsService.create({ name: "Keuken Peeters" }, db);
		for (const id of ["t1", "t2", "t3", "t4", "t5"]) {
			received(id);
			await threads.linkProject(id, kitchen.id, db);
		}
		const seen: string[] = [];
		for (let offset = 0; ; offset += 2) {
			const page = await threads.listThreads({ projectId: kitchen.id, limit: 2, offset }, db);
			seen.push(...page.map((t) => t.id));
			if (page.length < 2) break;
		}
		expect([...seen].sort()).toEqual(["t1", "t2", "t3", "t4", "t5"]);
	});
});

describe("a conversation filed under a project", () => {
	it("is listed on the project, named on the thread, and leaves the thread's client alone", async () => {
		const peeters = await clientsService.create({ name: "Peeters" }, db);
		const kitchen = await projectsService.create({ name: "Keuken Peeters", clientId: peeters.id }, db);
		received("thr", { clientId: peeters.id });

		const filed = await threads.linkProject("thr", kitchen.id, db);
		expect(filed).toMatchObject({ projectId: kitchen.id, projectName: "Keuken Peeters", clientId: peeters.id });
		expect((await threads.listThreads({ projectId: kitchen.id }, db)).map((t) => t.id)).toEqual(["thr"]);

		const unfiled = await threads.linkProject("thr", null, db);
		expect(unfiled).toMatchObject({ projectId: null, clientId: peeters.id });
		expect(await threads.listThreads({ projectId: kitchen.id }, db)).toEqual([]);
	});

	it("files a supplier's conversation, which has no client, under a client's job without making it the client's", async () => {
		const peeters = await clientsService.create({ name: "Peeters" }, db);
		const kitchen = await projectsService.create({ name: "Keuken Peeters", clientId: peeters.id }, db);
		received("supplier");
		const filed = await threads.linkProject("supplier", kitchen.id, db);
		expect(filed).toMatchObject({ projectId: kitchen.id, clientId: null });
	});

	it("refuses another client's job, and takes a project of the owner's own", async () => {
		const peeters = await clientsService.create({ name: "Peeters" }, db);
		const janssens = await clientsService.create({ name: "Janssens" }, db);
		const theirs = await projectsService.create({ name: "Trap Janssens", clientId: janssens.id }, db);
		const own = await projectsService.create({ name: "Werkplaats" }, db);
		received("thr", { clientId: peeters.id });
		await expect(threads.linkProject("thr", theirs.id, db)).rejects.toThrow(/belongs to another client/);
		await expect(threads.linkProject("thr", own.id, db)).resolves.toMatchObject({ projectId: own.id });
	});

	it("gives a reply the project of the conversation it answers, and a forward too", async () => {
		const kitchen = await projectsService.create({ name: "Keuken" }, db);
		received("thr");
		await threads.linkProject("thr", kitchen.id, db);
		expect((await outbox.replySeed("thr-msg", { mode: "reply" }, db)).projectId).toBe(kitchen.id);
		expect((await outbox.replySeed("thr-msg", { mode: "forward" }, db)).projectId).toBe(kitchen.id);
		const reply = await outbox.createDraft(
			{ accountId, to: [{ name: null, address: "laura@obet.be" }], subject: "Re: Keuken", bodyText: "Ok.", replyToMessageId: "thr-msg" },
			db,
		);
		expect(reply.projectId).toBe(kitchen.id);
	});

	it("files the conversation a message sent from a project starts, when its Sent copy syncs", async () => {
		const kitchen = await projectsService.create({ name: "Keuken" }, db);
		const draft = await outbox.createDraft(
			{ accountId, to: [{ name: null, address: "laura@obet.be" }], subject: "Offerte", bodyText: "Hallo.", projectId: kitchen.id },
			db,
		);
		const threadId = resolveThread(db, accountId, {
			messageId: draft.messageId,
			inReplyTo: null,
			references: [],
			subject: "Offerte",
			date: "2026-10-03T09:00:00.000Z",
		});
		expect((await threads.getThread(threadId, db))?.summary.projectId).toBe(kitchen.id);
	});
});

describe("attachments and a project's files", () => {
	it("copies a received attachment into the project's files, under its own name", async () => {
		const kitchen = await projectsService.create({ name: "Keuken" }, db);
		received("thr", { attachment: { name: "muur.jpg", body: "photo" } });
		const asset = await assets.addFromMailAttachment(kitchen.id, "thr-att", db);
		expect(asset).toMatchObject({ projectId: kitchen.id, fileName: "muur.jpg", storage: "managed", kind: "image" });
		expect(asset.absolutePath.endsWith("muur.jpg")).toBe(true);
		expect(readFileSync(asset.absolutePath, "utf8")).toBe("photo");
	});

	it("keeps a file from this computer as a project file once sent, when the message has a project", async () => {
		const kitchen = await projectsService.create({ name: "Keuken" }, db);
		const draft = await outbox.createDraft(
			{ accountId, to: [{ name: null, address: "laura@obet.be" }], subject: "Plan", bodyText: "Zie bijlage.", projectId: kitchen.id },
			db,
		);
		const added = await files.add(draft.id, { fileName: "plan.dxf", data: new Uint8Array(Buffer.from("drawing")) }, db);
		expect(added.files[0]!.keepsAs).toBe("project-file");
		await files.setKeep(added.files[0]!.id, true, db);
		await outbox.requestSend(draft.id, db);
		await sender.processQueue(db);

		const kept = await assets.listForProject(kitchen.id, db);
		expect(kept.map((asset) => asset.fileName)).toEqual(["plan.dxf"]);
		expect(readFileSync(kept[0]!.absolutePath, "utf8")).toBe("drawing");
		expect((await outbox.get(draft.id, db))!.files[0]!.keptAssetId).toBe(kept[0]!.id);
		expect(await documents.list({}, db)).toEqual([]);
	});

	it("sends nothing it cannot keep: another kind on a message with no project is sent only", async () => {
		const draft = await outbox.createDraft(
			{ accountId, to: [{ name: null, address: "laura@obet.be" }], subject: "Plan", bodyText: "x" },
			db,
		);
		const added = await files.add(draft.id, { fileName: "plan.dxf", data: new Uint8Array(Buffer.from("drawing")) }, db);
		expect(added.files[0]!.keepsAs).toBeNull();
		await expect(files.setKeep(added.files[0]!.id, true, db)).rejects.toThrow(/has no project/);
	});

	it("attaches a project's file as a copy that is never kept again", async () => {
		const kitchen = await projectsService.create({ name: "Keuken" }, db);
		received("thr", { attachment: { name: "muur.jpg", body: "photo" } });
		const asset = await assets.addFromMailAttachment(kitchen.id, "thr-att", db);
		const draft = await outbox.createDraft(
			{ accountId, to: [{ name: null, address: "laura@obet.be" }], subject: "Foto", bodyText: "x", projectId: kitchen.id },
			db,
		);
		const attached = await files.addFromProject(draft.id, asset.id, db);
		expect(attached.files[0]).toMatchObject({ fileName: "muur.jpg", sourceAssetId: asset.id, keepsAs: null });
		await expect(files.setKeep(attached.files[0]!.id, true, db)).rejects.toThrow(/project file already/);

		// Moving the original after attaching does not change what is sent.
		rmSync(asset.absolutePath);
		expect(existsSync(asset.absolutePath)).toBe(false);
		expect(files.toSend(draft.id, db)[0]!.filename).toBe("muur.jpg");
	});
});

describe("a received file on its way out again", () => {
	async function draft() {
		return outbox.createDraft(
			{ accountId, to: [{ name: null, address: "schrijnwerk@example.be" }], subject: "Ter info", bodyText: "x" },
			db,
		);
	}

	it("attaches a received attachment to a draft as its own copy, by id", async () => {
		received("thr", { attachment: { name: "muur.jpg", body: "photo" } });
		const made = await draft();
		const attached = await files.addFromReceived(made.id, "thr-att", db);
		expect(attached.files).toMatchObject([{ fileName: "muur.jpg", byteSize: 5, sourceAssetId: null }]);

		// The copy is the draft's own: the mail folder can lose the original and the draft still sends.
		rmSync(join(dir, "mail", "thr-att"));
		const [sent] = files.toSend(made.id, db);
		expect(sent!.filename).toBe("muur.jpg");
		expect(readFileSync(sent!.path, "utf8")).toBe("photo");
		expect(resolve(sent!.path).startsWith(resolve(join(dir, "outbox")))).toBe(true);
	});

	it("refuses an attachment nobody has, one of a deleted message, one not downloaded, and a message that has gone", async () => {
		received("thr", { attachment: { name: "muur.jpg", body: "photo" } });
		const made = await draft();
		await expect(files.addFromReceived(made.id, "missing", db)).rejects.toThrow(/does not exist/);

		rmSync(join(dir, "mail", "thr-att"));
		await expect(files.addFromReceived(made.id, "thr-att", db)).rejects.toThrow(/not been downloaded/);
		writeFileSync(join(dir, "mail", "thr-att"), "photo");

		run("UPDATE mail_outbox SET state = 'sent' WHERE id = ?", made.id);
		await expect(files.addFromReceived(made.id, "thr-att", db)).rejects.toThrow(/cannot be changed/);
		run("UPDATE mail_outbox SET state = 'draft' WHERE id = ?", made.id);

		run("UPDATE mail_messages SET deleted_at = ? WHERE id = ?", "2026-10-03T09:00:00.000Z", "thr-msg");
		await expect(files.addFromReceived(made.id, "thr-att", db)).rejects.toThrow(/does not exist/);
		expect((await outbox.get(made.id, db))!.files).toEqual([]);
	});

	it("forwards a message as a draft with its attachments, and leaves an inline picture out", async () => {
		received("thr", { attachment: { name: "muur.jpg", body: "photo" } });
		alsoAttached("thr", "thr-pdf", { name: "Offerte.pdf", body: "%PDF-1.7 offerte" });
		alsoAttached("thr", "thr-logo", { name: "logo.png", body: "png", inline: true, type: "image/png" });

		const forwarded = await files.forward(
			{ messageId: "thr-msg", to: [{ name: null, address: "schrijnwerk@example.be" }], bodyText: "Kan je dit bekijken?", actor: "agent" },
			db,
		);
		expect(forwarded).toMatchObject({ state: "draft", replyToMessageId: null });
		expect(forwarded.subject.startsWith("Fw:")).toBe(true);
		expect(forwarded.to).toEqual([{ name: null, address: "schrijnwerk@example.be" }]);
		expect(forwarded.bodyText).toContain("Kan je dit bekijken?");
		expect(forwarded.files.map((file) => file.fileName).sort()).toEqual(["Offerte.pdf", "muur.jpg"]);
		// Nothing was sent, and nothing is waiting to be.
		expect((await outbox.list({ states: ["queued", "pending", "sending", "sent"] }, db)).length).toBe(0);
	});

	it("forwards only the attachments named, or none, and refuses one that is not the message's", async () => {
		received("thr", { attachment: { name: "muur.jpg", body: "photo" } });
		alsoAttached("thr", "thr-pdf", { name: "Offerte.pdf", body: "%PDF-1.7 offerte" });
		received("other", { attachment: { name: "anders.jpg", body: "other" } });
		const to = [{ name: null, address: "schrijnwerk@example.be" }];

		const some = await files.forward({ messageId: "thr-msg", to, bodyText: "Zie bijlage", attachmentIds: ["thr-pdf"] }, db);
		expect(some.files.map((file) => file.fileName)).toEqual(["Offerte.pdf"]);

		const none = await files.forward({ messageId: "thr-msg", to, bodyText: "Zonder bijlagen", includeAttachments: false }, db);
		expect(none.files).toEqual([]);

		const before = (await outbox.list({}, db)).length;
		await expect(
			files.forward({ messageId: "thr-msg", to, bodyText: "x", attachmentIds: ["other-att"] }, db),
		).rejects.toThrow(/not one of this message's/);
		expect((await outbox.list({}, db)).length).toBe(before);
	});

	it("makes no draft when a file is missing, and is never a styled mail", async () => {
		received("thr", { attachment: { name: "muur.jpg", body: "photo" } });
		rmSync(join(dir, "mail", "thr-att"));
		const to = [{ name: null, address: "schrijnwerk@example.be" }];
		await expect(files.forward({ messageId: "thr-msg", to, bodyText: "x" }, db)).rejects.toThrow(/not been downloaded/);
		expect(await outbox.list({}, db)).toEqual([]);

		await expect(files.forward({ messageId: "thr-msg", to: [], bodyText: "x", includeAttachments: false }, db)).rejects.toThrow(
			/needs a recipient/,
		);
		await expect(
			files.forward({ messageId: "thr-msg", to, bodyText: "x", layout: { version: 2 } } as never, db),
		).rejects.toBeInstanceOf(outbox.MailStyledReplyError);
		await expect(files.forward({ messageId: "missing", to, bodyText: "x" }, db)).rejects.toThrow(/does not exist/);
		expect(await outbox.list({}, db)).toEqual([]);
	});
});

describe("a forward's files", () => {
	const to = [{ name: null, address: "schrijnwerk@example.be" }];

	async function forwardDraft() {
		return outbox.createDraft({ accountId, to, subject: "Fw: Keuken", bodyText: "Zie bijlage" }, db);
	}

	/** A conversation with a photo, a PDF and a logo that sits inside the text. */
	function threeFiles() {
		received("thr", { attachment: { name: "muur.jpg", body: "photo" } });
		alsoAttached("thr", "thr-pdf", { name: "Offerte.pdf", body: "%PDF-1.7 offerte" });
		alsoAttached("thr", "thr-logo", { name: "logo.png", body: "png", inline: true, type: "image/png" });
	}

	it("lists what a forward would carry in the seed, and nothing for an answer", async () => {
		threeFiles();
		const seed = await outbox.replySeed("thr-msg", { mode: "forward" }, db);
		expect(seed.originalId).toBe("thr-msg");
		expect(seed.originalFiles).toEqual([
			{ id: "thr-att", name: "muur.jpg", mimeType: "image/jpeg", size: 5 },
			{ id: "thr-pdf", name: "Offerte.pdf", mimeType: "application/pdf", size: 16 },
		]);
		expect(seed.documentIds).toEqual([]);

		const answer = await outbox.replySeed("thr-msg", { mode: "reply" }, db);
		expect(answer).toMatchObject({ originalId: null, originalFiles: [], documentIds: [] });
	});

	it("puts the original's files on a draft, the same ones the agent's forward carries", async () => {
		threeFiles();
		const made = await forwardDraft();
		const after = await files.addOriginals(made.id, "thr-msg", db);
		expect(after.files.map((file) => file.fileName)).toEqual(["muur.jpg", "Offerte.pdf"]);
		expect(readFileSync(files.toSend(made.id, db)[1]!.path, "utf8")).toBe("%PDF-1.7 offerte");

		const byAgent = await files.forward({ messageId: "thr-msg", to, bodyText: "Zie bijlage" }, db);
		expect(byAgent.files.map((file) => file.fileName)).toEqual(after.files.map((file) => file.fileName));
	});

	it("leaves a draft as it is when the message has no files", async () => {
		received("plain");
		const made = await forwardDraft();
		const after = await files.addOriginals(made.id, "plain-msg", db);
		expect(after.files).toEqual([]);
		expect(after.id).toBe(made.id);
	});

	it("puts on all of them or none, and says which one was missing", async () => {
		threeFiles();
		const made = await forwardDraft();
		rmSync(join(dir, "mail", "thr-pdf"));
		await expect(files.addOriginals(made.id, "thr-msg", db)).rejects.toThrow(/"Offerte.pdf" has not been downloaded/);
		expect((await outbox.get(made.id, db))!.files).toEqual([]);
	});

	it("refuses files that are too large together, counting what the draft already holds", async () => {
		received("big", { attachment: { name: "a.bin", body: "x".repeat(14 * 1024 * 1024) } });
		alsoAttached("big", "big-b", { name: "b.bin", body: "y".repeat(14 * 1024 * 1024), type: "application/octet-stream" });
		const made = await forwardDraft();
		await expect(files.addOriginals(made.id, "big-msg", db)).rejects.toThrow(/larger than 25 MB together/);
		expect((await outbox.get(made.id, db))!.files).toEqual([]);

		threeFiles();
		await files.add(made.id, { fileName: "groot.bin", data: new Uint8Array(Buffer.alloc(25 * 1024 * 1024)) }, db);
		await expect(files.addOriginals(made.id, "thr-msg", db)).rejects.toThrow(/larger than 25 MB together/);
		expect((await outbox.get(made.id, db))!.files.map((file) => file.fileName)).toEqual(["groot.bin"]);
	});

	it("refuses a draft that has gone and a message nobody has", async () => {
		threeFiles();
		const made = await forwardDraft();
		await expect(files.addOriginals(made.id, "missing", db)).rejects.toThrow(/does not exist/);
		run("UPDATE mail_outbox SET state = 'sent' WHERE id = ?", made.id);
		await expect(files.addOriginals(made.id, "thr-msg", db)).rejects.toThrow(/cannot be changed/);
	});

	it("carries the documents and the files of something Juno sent that has not synced back", async () => {
		const record = await importFile(
			{ source: { kind: "bytes", fileName: "Offerte.pdf", data: new Uint8Array(Buffer.from("%PDF-1.4\n%%EOF", "latin1")), fileDate: "2026-01-01T00:00:00.000Z" } },
			db,
		);
		const original = await outbox.createDraft(
			{ accountId, to, subject: "Offerte", bodyText: "Hallo", documentIds: [record.id] },
			db,
		);
		await files.add(original.id, { fileName: "muur.jpg", data: new Uint8Array(Buffer.from("photo")) }, db);
		run("UPDATE mail_outbox SET state = 'queued' WHERE id = ?", original.id);

		const seed = await outbox.replySeedForOutgoing(original.id, { mode: "forward" }, db);
		expect(seed.documentIds).toEqual([record.id]);
		expect(seed.originalId).toBe(original.id);
		expect(seed.originalFiles).toMatchObject([{ name: "muur.jpg", mimeType: "image/jpeg", size: 5 }]);
		const answer = await outbox.replySeedForOutgoing(original.id, { mode: "reply" }, db);
		expect(answer).toMatchObject({ originalId: null, originalFiles: [], documentIds: [] });

		const made = await forwardDraft();
		const after = await files.addOriginals(made.id, original.id, db);
		expect(after.files.map((file) => file.fileName)).toEqual(["muur.jpg"]);
		expect(readFileSync(files.toSend(made.id, db)[0]!.path, "utf8")).toBe("photo");
		// A copy of its own: the first message still has its file.
		expect((await outbox.get(original.id, db))!.files).toHaveLength(1);

		// Once the copy is gone there is nothing left to pass on.
		run("UPDATE mail_outbox SET state = 'sent' WHERE id = ?", original.id);
		files.prune(db);
		expect((await outbox.replySeedForOutgoing(original.id, { mode: "forward" }, db)).originalFiles).toEqual([]);
		const another = await forwardDraft();
		expect((await files.addOriginals(another.id, original.id, db)).files).toEqual([]);
	});
});
