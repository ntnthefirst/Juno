/**
 * Handing files to the accountant: one ordinary mail per file, a record of
 * when it went, the filter on what has not gone yet, and the files of a period.
 */
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { eq } from "drizzle-orm";
import JSZip from "jszip";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createDrizzle, type Db } from "../db";
import { runMigrations } from "../db/migrate";
import { openDatabase } from "../db/node-sqlite-shim";
import { documents as documentsTable, mailAttachments, mailFolders, mailMessages, mailThreads } from "../db/schema";
import * as accountant from "./accountant";
import * as exporter from "./accountant-export";
import { listForDocument } from "./accountant-handoffs";
import * as clients from "./clients";
import { addVersion, importFile } from "./document-import";
import * as documents from "./documents";
import * as accounts from "./mail-accounts";
import { configureCredentialStore, MemoryCredentialStore } from "./mail-credentials";
import * as outbox from "./mail-outbox";
import * as outboxFiles from "./mail-outbox-files";
import * as pages from "./pages";
import * as sender from "./mail-send";
import { configureMailThreads } from "./mail-threads";
import { configureMailTransport, type OutgoingMessage } from "./mail-transport";
import { configureSettings } from "./settings";

const MIGRATIONS = resolve(process.cwd(), "electron/main/db/migrations");

let db: Db;
let dir: string;
let accountId: string;
let sent: OutgoingMessage[];

beforeEach(async () => {
	const connection = openDatabase(":memory:");
	runMigrations(connection, MIGRATIONS);
	db = createDrizzle(connection);
	dir = mkdtempSync(join(tmpdir(), "juno-accountant-"));
	configureSettings(dir);
	configureCredentialStore(new MemoryCredentialStore());
	documents.configureDocumentStorage(join(dir, "documents"));
	outboxFiles.configureOutboxFiles(join(dir, "outbox"));
	mkdirSync(join(dir, "mail"));
	configureMailThreads(join(dir, "mail"));
	sent = [];
	configureMailTransport(
		{
			async verify() {
				return;
			},
			async send(_connection, message) {
				sent.push({
					...message,
					attachments: message.attachments.map((a) => ({ ...a, path: readFileSync(a.path, "latin1") })),
				});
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
});

afterEach(() => {
	rmSync(dir, { recursive: true, force: true });
});

const bytes = (text: string) => new Uint8Array(Buffer.from(text, "latin1"));

async function document(title: string, content = "%PDF-1.4 test", clientId: string | null = null) {
	return importFile({ source: { kind: "bytes", fileName: `${title}.pdf`, data: bytes(content) }, title, clientId }, db);
}

async function accountantSet() {
	await accountant.setSettings({ email: "Inbox@Yuki.be", label: "Yuki" }, db);
}

function receivedAttachment(filename: string, content: string): string {
	const folderId = db.insert(mailFolders).values({ accountId, path: "INBOX", name: "INBOX" }).returning().get().id;
	const threadId = db
		.insert(mailThreads)
		.values({ accountId, subject: "Factuur", subjectNorm: "factuur", firstMessageAt: "2026-11-04T09:00:00.000Z", lastMessageAt: "2026-11-04T09:00:00.000Z" })
		.returning()
		.get().id;
	const messageId = db
		.insert(mailMessages)
		.values({
			accountId,
			folderId,
			threadId,
			uid: 1,
			subject: "Factuur",
			internalDate: "2026-11-04T09:00:00.000Z",
			messageId: "<a@b>",
		})
		.returning()
		.get().id;
	writeFileSync(join(dir, "mail", "file.bin"), content);
	return db
		.insert(mailAttachments)
		.values({ messageId, filename, mimeType: "application/pdf", size: content.length, filePath: "file.bin" })
		.returning()
		.get().id;
}

describe("the settings", () => {
	it("starts empty, keeps one lower-cased address and clears it", async () => {
		expect(await accountant.getSettings()).toEqual({ email: "", label: "", accountId: null });
		await accountantSet();
		expect(await accountant.getSettings()).toEqual({ email: "inbox@yuki.be", label: "Yuki", accountId: null });
		await accountant.setSettings({ email: "" }, db);
		expect((await accountant.getSettings()).email).toBe("");
	});

	it("refuses two addresses, a bad one and an account that is not there", async () => {
		await expect(accountant.setSettings({ email: "a@b.be, c@d.be" }, db)).rejects.toMatchObject({ code: "invalid-address" });
		await expect(accountant.setSettings({ email: "yuki" }, db)).rejects.toThrow(/one email address/);
		await expect(accountant.setSettings({ accountId: "nope" }, db)).rejects.toMatchObject({ code: "no-account" });
		await expect(accountant.reviewSettings({ email: "nope" }, db)).rejects.toThrow();
		expect((await accountant.getSettings()).email).toBe("");
	});
});

describe("sending", () => {
	it("refuses with nothing set and makes no draft", async () => {
		const doc = await document("Factuur 1");
		await expect(accountant.send({ documentIds: [doc.id] }, db)).rejects.toMatchObject({ code: "no-address" });
		expect(await outbox.list({}, db)).toEqual([]);
	});

	it("queues one mail per file and records when each went", async () => {
		await accountantSet();
		const one = await document("Factuur 1", "%PDF-1.4 one");
		const two = await document("Factuur 2", "%PDF-1.4 two");
		const result = await accountant.send({ documentIds: [one.id, two.id, one.id] }, db);

		expect(result.address).toBe("inbox@yuki.be");
		expect(result.queued.map((q) => q.fileName)).toEqual(["Factuur 1.pdf", "Factuur 2.pdf"]);
		const queued = await outbox.list({ states: ["queued"] }, db);
		expect(queued).toHaveLength(2);
		expect(listForDocument(one.id, db)).toMatchObject([{ address: "inbox@yuki.be", sentAt: null }]);

		await sender.processQueue(db);
		expect(sent.map((m) => m.subject).sort()).toEqual(["Factuur 1.pdf", "Factuur 2.pdf"]);
		const first = sent.find((m) => m.subject === "Factuur 1.pdf")!;
		expect(first.text).toContain("In bijlage: Factuur 1.pdf.");
		expect(first.to).toEqual([{ name: null, address: "inbox@yuki.be" }]);
		expect(first.attachments).toMatchObject([{ filename: "Factuur 1.pdf", path: "%PDF-1.4 one" }]);
		expect(listForDocument(one.id, db)[0]!.sentAt).not.toBeNull();
	});

	it("sends the version asked for, not the newest", async () => {
		await accountantSet();
		const doc = await document("Contract", "%PDF-1.4 old");
		const old = doc.latestVersion!.id;
		await addVersion({ documentId: doc.id, source: { kind: "bytes", fileName: "c.pdf", data: bytes("%PDF-1.4 new") } }, db);
		await accountant.send({ versionIds: [old] }, db);
		await sender.processQueue(db);
		expect(sent[0]!.attachments[0]!.path).toBe("%PDF-1.4 old");
		expect(listForDocument(doc.id, db)[0]!.versionId).toBe(old);
	});

	it("sends a received attachment without it being a document", async () => {
		await accountantSet();
		const id = receivedAttachment("bon.pdf", "%PDF-1.4 bon");
		const result = await accountant.send({ attachmentIds: [id] }, db);
		expect(result.queued).toMatchObject([{ fileName: "bon.pdf", documentId: null, attachmentId: id }]);
		await sender.processQueue(db);
		expect(sent[0]!.attachments[0]!.path).toBe("%PDF-1.4 bon");
	});

	it("refuses the whole lot when one file is over 20 MB", async () => {
		await accountantSet();
		const small = await document("Klein");
		const big = await document("Groot", "%PDF-1.4".padEnd(accountant.MAX_HANDOFF_BYTES + 1, "x"));
		await expect(accountant.send({ documentIds: [small.id, big.id] }, db)).rejects.toMatchObject({ code: "too-large" });
		expect(await outbox.list({}, db)).toEqual([]);
		await expect(accountant.send({}, db)).rejects.toMatchObject({ code: "no-source" });
	});

	it("refuses an account with no outgoing server", async () => {
		await accountantSet();
		const bare = await accounts.create({ email: "x@juno.test", imapHost: "imap.juno.test", password: "x" }, db);
		await accountant.setSettings({ accountId: bare.id }, db);
		const doc = await document("Factuur");
		await expect(accountant.send({ documentIds: [doc.id] }, db)).rejects.toMatchObject({ code: "no-account" });
	});

	it("does not count a mail taken back and addressed to somebody else", async () => {
		await accountantSet();
		const doc = await document("Factuur");
		const [queued] = (await accountant.send({ documentIds: [doc.id] }, db)).queued;
		await outbox.returnToDraft(queued!.outboxMessageId, db);
		await outbox.updateDraft(queued!.outboxMessageId, { to: [{ name: null, address: "other@obet.be" }] }, db);
		await outbox.requestSend(queued!.outboxMessageId, db);
		await sender.processQueue(db);
		expect(listForDocument(doc.id, db)[0]!.sentAt).toBeNull();
	});

	it("leaves out a hand-off whose mail was deleted before it went", async () => {
		await accountantSet();
		const doc = await document("Factuur");
		const [queued] = (await accountant.send({ documentIds: [doc.id] }, db)).queued;
		await outbox.remove(queued!.outboxMessageId, db);
		expect(listForDocument(doc.id, db)).toEqual([]);
	});

	it("keeps the record when the mail account is removed for good", async () => {
		await accountantSet();
		const doc = await document("Factuur");
		await accountant.send({ documentIds: [doc.id] }, db);
		await sender.processQueue(db);
		const { remove } = await import("./mail-accounts");
		await remove(accountId, db);
		expect(listForDocument(doc.id, db)).toHaveLength(1);
	});
});

describe("what has not been sent", () => {
	it("filters the documents of a period, leaving out what went and what is on its way", async () => {
		await accountantSet();
		const gone = await document("Gone");
		const waiting = await document("Waiting");
		const never = await document("Never");
		const early = await document("Early");
		db.update(documentsTable).set({ createdAt: "2025-12-31T22:00:00.000Z" }).where(eq(documentsTable.id, early.id)).run();
		// 23:30 UTC on 31 December is already 1 January in Belgium.
		db.update(documentsTable).set({ createdAt: "2025-12-31T23:30:00.000Z" }).where(eq(documentsTable.id, never.id)).run();
		for (const id of [gone.id, waiting.id]) {
			db.update(documentsTable).set({ createdAt: "2026-02-01T10:00:00.000Z" }).where(eq(documentsTable.id, id)).run();
		}
		await accountant.send({ documentIds: [gone.id] }, db);
		await sender.processQueue(db);
		await accountant.send({ documentIds: [waiting.id] }, db);
		// A page has no file to send, so it is not owed to anybody.
		const page = await pages.create({ title: "Notes" }, db);
		db.update(documentsTable).set({ createdAt: "2026-02-01T10:00:00.000Z" }).where(eq(documentsTable.id, page.document.id)).run();

		const rows = await documents.list({ notSentToAccountant: { from: "2026-01-01", to: "2026-03-31" }, withBody: false }, db);
		// "Waiting" is in the outbox, so it is on its way and not asked for again.
		expect(rows.map((row) => row.title)).toEqual(["Never"]);
		await expect(documents.list({ notSentToAccountant: { from: "2026", to: "" } }, db)).rejects.toThrow(/YYYY-MM-DD/);
	});
});

describe("the files of a period", () => {
	it("zips the newest file of each with an index", async () => {
		await accountantSet();
		const client = await clients.create({ name: "Obet; bvba" }, db);
		const one = await document("Factuur", "%PDF-1.4 v1", client.id);
		await addVersion({ documentId: one.id, source: { kind: "bytes", fileName: "f.pdf", data: bytes("%PDF-1.4 v2") } }, db);
		await document("Factuur", "%PDF-1.4 other");
		await document("=cmd", "%PDF-1.4 formula");
		await accountant.send({ documentIds: [one.id] }, db);
		await sender.processQueue(db);

		const day = new Date().toISOString().slice(0, 10);
		const period = { from: "2000-01-01", to: "2999-12-31" };
		const built = await exporter.buildZip(period, db);
		expect(built).toMatchObject({ files: 3, missing: [] });
		const zip = await JSZip.loadAsync(built.bytes);
		expect(Object.keys(zip.files).sort()).toEqual(["=cmd.pdf", "Factuur (2).pdf", "Factuur.pdf", "index.csv"]);
		expect(await zip.file("Factuur.pdf")!.async("string")).toBe("%PDF-1.4 v2");
		const index = await zip.file("index.csv")!.async("string");
		expect(index.startsWith("\uFEFFname;file;client;project;type;status;created;sent to accountant\r\n")).toBe(true);
		expect(index).toContain('Factuur;Factuur.pdf;"Obet; bvba";;PDF;');
		expect(index).toContain(";'=cmd.pdf;");
		expect(index).toContain(day.slice(0, 4));

		const only = await exporter.buildZip({ ...period, clientId: client.id }, db);
		expect(only.files).toBe(1);

		const written = await exporter.writeZip(dir, period, db);
		const again = await exporter.writeZip(dir, period, db);
		expect(again.path).not.toBe(written.path);
		expect(readdirSync(dir).filter((name) => name.endsWith(".zip"))).toHaveLength(2);
		await expect(exporter.buildZip({ from: "1990-01-01", to: "1990-12-31" }, db)).rejects.toThrow(/No document/);
		await expect(exporter.buildZip({ from: "2026-02-01", to: "2026-01-01" }, db)).rejects.toThrow(/ends before/);
	});
});
