/**
 * The outbox and the sender against a fake transport. The gate is the thing
 * under test: an agent's message must wait for a person, and the sender must
 * never see anything that did not pass through the gate.
 */
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createDrizzle, type Db } from "../db";
import { runMigrations } from "../db/migrate";
import { openDatabase } from "../db/node-sqlite-shim";
import { documents, mailFolders, mailMessages, mailOutbox, mailThreads } from "../db/schema";
import * as agentActions from "./agent-actions";
import * as audit from "./agent-audit";
import * as clientsService from "./clients";
import * as accounts from "./mail-accounts";
import { configureCredentialStore, MemoryCredentialStore } from "./mail-credentials";
import { htmlToText, textToHtml } from "./mail-html";
import * as outbox from "./mail-outbox";
import { emptyLayout, newBlock } from "./mail-layout";
import * as sender from "./mail-send";
import * as threads from "./mail-threads";
import {
	configureMailTransport,
	type OutgoingMessage,
	type SmtpConnection,
} from "./mail-transport";
import { configureSettings } from "./settings";
import type { MailLayout, MailOutboxMessage } from "../../shared/types";

const MIGRATIONS = resolve(process.cwd(), "electron/main/db/migrations");

function freshDb(): Db {
	const connection = openDatabase(":memory:");
	runMigrations(connection, MIGRATIONS);
	return createDrizzle(connection);
}

let db: Db;
let dir: string;
let accountId: string;
let sentMessages: { connection: SmtpConnection; message: OutgoingMessage }[];
let appended: { folder: string; raw: Buffer }[];
let failNext: unknown;
let refuse: string[];

beforeEach(async () => {
	db = freshDb();
	dir = mkdtempSync(join(tmpdir(), "juno-outbox-"));
	configureSettings(dir);
	configureCredentialStore(new MemoryCredentialStore());
	sentMessages = [];
	appended = [];
	failNext = null;
	refuse = [];
	configureMailTransport(
		{
			async verify() {
				return;
			},
			async send(connection, message) {
				if (failNext) {
					const error = failNext;
					failNext = null;
					throw error;
				}
				sentMessages.push({ connection, message });
				const accepted = message.to.map((a) => a.address).filter((address) => !refuse.includes(address));
				return { raw: Buffer.from(`raw:${message.messageId}`), accepted, rejected: refuse };
			},
		},
		async (_connection, folder, raw) => {
			appended.push({ folder, raw });
		},
	);
	sender.resetForTests();

	const account = await accounts.create(
		{
			email: "hallo@juno.test",
			imapHost: "imap.juno.test",
			smtpHost: "smtp.juno.test",
			password: "secret",
			fromName: "Nathan",
		},
		db,
	);
	accountId = account.id;
	db.insert(mailFolders)
		.values({ accountId, path: "Sent", name: "Sent", specialUse: "sent", syncEnabled: false })
		.run();
});

afterEach(() => {
	rmSync(dir, { recursive: true, force: true });
});

describe("drafts", () => {
	it("stores a text draft with a plain HTML twin, no template shell, and a stable Message-ID", async () => {
		const draft = await outbox.createDraft(
			{
				accountId,
				to: [{ name: "Laura", address: "Laura@obet.be" }],
				subject: "Offerte",
				bodyText: "Dag Laura,\n\nHierbij de offerte.\n\n> oude regel",
			},
			db,
		);
		expect(draft.state).toBe("draft");
		expect(draft.to).toEqual([{ name: "Laura", address: "laura@obet.be" }]);
		expect(draft.messageId).toMatch(/^<[0-9a-f-]+@juno\.test>$/);
		expect(draft.bodyHtml).toContain("<div>Dag Laura,</div><div><br></div><div>Hierbij de offerte.</div>");
		expect(draft.bodyHtml).not.toContain("<p");
		expect(draft.bodyHtml).toContain("Hierbij de offerte.");
		expect(draft.bodyHtml).toContain("<blockquote");
		expect(draft.bodyHtml).not.toContain("<script");
		expect(draft.bodyHtml).not.toContain("<table");
		expect(draft.bodyHtml).not.toContain("<!doctype");
	});

	it("refuses an address that is not one", async () => {
		await expect(
			outbox.createDraft({ accountId, to: [{ name: null, address: "laura" }], subject: "x", bodyText: "x" }, db),
		).rejects.toThrow(/not an email address/);
	});

	it("escapes typed text on the way into HTML", () => {
		expect(textToHtml("<b>hi</b> & bye")).toContain("&lt;b&gt;hi&lt;/b&gt; &amp; bye");
		expect(htmlToText("<p>Dag <b>Laura</b></p><p>Tot zo.</p>")).toBe("Dag Laura\n\nTot zo.");
	});
});

describe("change notifications", () => {
	it("fires onChange for a draft created, edited and removed", async () => {
		const seen: string[] = [];
		const unsubscribe = outbox.onChange((message) => seen.push(`${message.state}:${message.id}`));
		try {
			const created = await outbox.createDraft(
				{ accountId, to: [{ name: null, address: "laura@obet.be" }], subject: "Offerte", bodyText: "Hallo." },
				db,
			);
			const updated = await outbox.updateDraft(created.id, { subject: "Herziene offerte" }, db);
			const removed = await outbox.remove(updated.id, db);

			expect(seen).toEqual([
				`draft:${created.id}`,
				`draft:${updated.id}`,
				`draft:${removed.id}`,
			]);
		} finally {
			unsubscribe();
		}
	});
});

describe("the gate", () => {
	async function draft(): Promise<string> {
		const made = await outbox.createDraft(
			{ accountId, to: [{ name: null, address: "laura@obet.be" }], subject: "Offerte", bodyText: "Hallo." },
			db,
		);
		return made.id;
	}

	it("queues a person's message and sends it, then copies it to Sent", async () => {
		const id = await draft();
		const queued = await outbox.requestSend(id, db);
		expect(queued.state).toBe("queued");
		expect(queued.approvedAt).not.toBeNull();

		expect(await sender.processQueue(db)).toBe(1);
		const sent = (await outbox.get(id, db))!;
		expect(sent.state).toBe("sent");
		expect(sent.attempts).toBe(1);
		expect(sent.appendedToSentAt).not.toBeNull();
		expect(sentMessages).toHaveLength(1);
		expect(sentMessages[0]!.message.from).toEqual({ name: "Nathan", address: "hallo@juno.test" });
		expect(sentMessages[0]!.connection.host).toBe("smtp.juno.test");
		expect(sentMessages[0]!.connection.password).toBe("secret");
		expect(appended).toHaveLength(1);
		expect(appended[0]!.folder).toBe("Sent");
	});

	describe("a request closed by sending the draft yourself", () => {
		async function askToSend(draftId: string) {
			return agentActions.request(
				{ toolName: "mail.send", args: { id: draftId }, summary: 'Send "Offerte" to laura@obet.be', source: "mcp" },
				db,
			);
		}

		afterEach(() => agentActions.resetForTests());

		it("closes the request in the same step as the send, and the message goes out once", async () => {
			const executed: string[] = [];
			agentActions.configureAgentActions(async (_tool, args) => {
				executed.push(String(args.id));
				return outbox.requestSend(String(args.id), db);
			});
			const id = await draft();
			const request = await askToSend(id);
			expect((await agentActions.requestForDraft(id, db))?.state).toBe("pending");

			const seen: string[] = [];
			const off = agentActions.onChange((action) => seen.push(action.state));
			await outbox.requestSend(id, db);
			off();

			const closed = (await agentActions.get(request.id, db))!;
			expect(closed.state).toBe("closed");
			expect(closed.result).toEqual({ sentBy: "user" });
			expect(seen).toEqual(["closed"]);
			expect((await agentActions.requestForDraft(id, db))?.state).toBe("closed");
			const log = await audit.list({ toolName: "mail.send" }, db);
			expect(log.map((row) => row.result)).toContain("closed");

			// Approving the closed request is refused and sends nothing more.
			await expect(agentActions.approve(request.id, db)).rejects.toThrow(/already closed/);
			expect(executed).toEqual([]);

			expect(await sender.processQueue(db)).toBe(1);
			expect(await sender.processQueue(db)).toBe(0);
			expect(sentMessages).toHaveLength(1);

			// Pressing Send again on the same draft is refused as well.
			await expect(outbox.requestSend(id, db)).rejects.toThrow(/cannot be sent again/);
			expect(await sender.processQueue(db)).toBe(0);
			expect(sentMessages).toHaveLength(1);
		});

		it("leaves a request that is being approved alone, and closes only the request for this draft", async () => {
			agentActions.configureAgentActions(async (_tool, args) => outbox.requestSend(String(args.id), db));
			const first = await draft();
			const second = await draft();
			const approved = await askToSend(first);
			const other = await askToSend(second);

			const done = await agentActions.approve(approved.id, db);
			expect(done.state).toBe("executed");
			expect((await agentActions.get(other.id, db))!.state).toBe("pending");

			expect(await sender.processQueue(db)).toBe(1);
			expect(sentMessages).toHaveLength(1);
		});

		it("does not close a request when the send itself is refused", async () => {
			const made = await outbox.createDraft(
				{ accountId, to: [], subject: "Leeg", bodyText: "Hallo." },
				db,
			);
			const request = await askToSend(made.id);
			await expect(outbox.requestSend(made.id, db)).rejects.toThrow(/nobody in To/);
			expect((await agentActions.get(request.id, db))!.state).toBe("pending");
		});
	});

	it("keeps an agent's message a draft that nothing sends until a person presses Send", async () => {
		const offered: string[] = [];
		const off = outbox.onAgentDraft((message) => offered.push(message.id));
		try {
			const made = await outbox.createDraft(
				{ accountId, to: [{ name: null, address: "laura@obet.be" }], subject: "Offerte", bodyText: "Hallo.", actor: "agent" },
				db,
			);
			expect(made.state).toBe("draft");
			expect(made.requestedBy).toBe("agent");
			// The window is told, so it can open the draft in the editor.
			expect(offered).toEqual([made.id]);

			// The sender does not see it, and there is no route for an agent to the queue.
			expect(await sender.processQueue(db)).toBe(0);
			expect(sentMessages).toHaveLength(0);

			// A person's draft does not announce itself.
			await draft();
			expect(offered).toHaveLength(1);

			// The person presses Send in the editor, and then it goes.
			const queued = await outbox.requestSend(made.id, db);
			expect(queued.state).toBe("queued");
			expect(queued.requestedBy).toBe("user");
			expect(await sender.processQueue(db)).toBe(1);
		} finally {
			off();
		}
	});

	it("shows an agent's request to send the whole message, and refuses it if the draft changed", async () => {
		const id = await draft();
		const review = await outbox.reviewForSend(id, db);
		expect(review.summary).toBe('Send "Offerte" to laura@obet.be');
		expect(review.preview).toContain("From: Nathan <hallo@juno.test>");
		expect(review.preview).toContain("Subject: Offerte");
		expect(review.preview).toContain("Hallo.");
		// Reviewing sends nothing and changes nothing.
		expect((await outbox.get(id, db))!.state).toBe("draft");
		expect(await sender.processQueue(db)).toBe(0);

		await outbox.verifyDraftUnchanged(id, review.seal, db);
		await outbox.updateDraft(id, { bodyText: "Iets heel anders." }, db);
		await expect(outbox.verifyDraftUnchanged(id, review.seal, db)).rejects.toThrow(/changed after it was asked for/);
		await expect(outbox.verifyDraftUnchanged(id, null, db)).rejects.toThrow(/changed after it was asked for/);
	});

	it("refuses to review a draft that could not be sent", async () => {
		const empty = await outbox.createDraft({ accountId, to: [], subject: "x", bodyText: "x" }, db);
		await expect(outbox.reviewForSend(empty.id, db)).rejects.toThrow(/nobody in To/);
		await expect(outbox.reviewForSend("nope", db)).rejects.toThrow(/does not exist/);
	});

	it("turns an edited pending message from an older version back into a draft", async () => {
		const id = await draft();
		db.update(mailOutbox).set({ state: "pending", requestedBy: "agent" }).where(eq(mailOutbox.id, id)).run();
		const edited = await outbox.updateDraft(id, { subject: "Iets anders" }, db);
		expect(edited.state).toBe("draft");
		expect(edited.requestedBy).toBe("user");
	});

	it("refuses to queue a message with nobody in To, and one from an account that cannot send", async () => {
		const empty = await outbox.createDraft({ accountId, to: [], subject: "x", bodyText: "x" }, db);
		await expect(outbox.requestSend(empty.id, db)).rejects.toThrow(/nobody in To/);

		await accounts.update(accountId, { smtpHost: null }, db);
		const id = await draft();
		await expect(outbox.requestSend(id, db)).rejects.toThrow(/no outgoing server/);
	});

	it("refuses to send a gap an older version left in a message", async () => {
		// What a template filled with a value missing used to write into the body.
		const made = await outbox.createDraft(
			{
				accountId,
				to: [{ name: null, address: "laura@obet.be" }],
				subject: "de NDA ter ondertekening",
				bodyText: "Beste [ontbreekt: document.contact_name],",
				bodyHtml: "<p>Beste <mark>[ontbreekt: document.contact_name]</mark>,</p>",
			},
			db,
		);
		await expect(outbox.requestSend(made.id, db)).rejects.toThrow(/placeholder without a value: document.contact_name/);
		expect((await outbox.get(made.id, db))!.state).toBe("draft");
	});

	function setState(id: string, state: string): void {
		db.update(mailOutbox).set({ state }).where(eq(mailOutbox.id, id)).run();
	}

	it("takes a waiting, queued or failed message back to a draft, and leaves a draft alone", async () => {
		const stateOf = async (id: string) => (await outbox.get(id, db))!.state;

		const queued = await draft();
		await outbox.requestSend(queued, db);
		const back = await outbox.returnToDraft(queued, db);
		expect(back.state).toBe("draft");
		expect(back.approvedAt).toBeNull();
		expect(back.requestedBy).toBe("user");

		const failed = await draft();
		setState(failed, "failed");
		db.update(mailOutbox).set({ lastError: "refused" }).where(eq(mailOutbox.id, failed)).run();
		const retried = await outbox.returnToDraft(failed, db);
		expect(retried.state).toBe("draft");
		expect(retried.lastError).toBeNull();

		const waiting = await draft();
		setState(waiting, "pending");
		expect((await outbox.returnToDraft(waiting, db)).state).toBe("draft");

		const plain = await draft();
		expect((await outbox.returnToDraft(plain, db)).state).toBe("draft");
		expect(await stateOf(plain)).toBe("draft");
	});

	it("does not take back a message the sender holds or has sent", async () => {
		const sending = await draft();
		setState(sending, "sending");
		await expect(outbox.returnToDraft(sending, db)).rejects.toThrow(/being sent right now/);
		expect((await outbox.get(sending, db))!.state).toBe("sending");

		const sent = await draft();
		await outbox.requestSend(sent, db);
		await sender.processQueue(db);
		await expect(outbox.returnToDraft(sent, db)).rejects.toThrow(/already been sent/);
	});

	it("refuses an approval of what a message said before it was taken back", async () => {
		const id = await draft();
		const review = await outbox.reviewForSend(id, db);
		await outbox.requestSend(id, db);
		await outbox.returnToDraft(id, db);
		await expect(outbox.verifyDraftUnchanged(id, review.seal, db)).rejects.toThrow(/was changed after it was asked for/);
	});

	it("deletes a draft, a waiting, a queued or a failed message, and nothing that is going or has gone", async () => {
		for (const state of ["draft", "pending", "queued", "failed"]) {
			const id = await draft();
			setState(id, state);
			const removed = await outbox.remove(id, db);
			expect(removed.id).toBe(id);
			expect(await outbox.get(id, db)).toBeNull();
		}

		const sending = await draft();
		setState(sending, "sending");
		await expect(outbox.remove(sending, db)).rejects.toThrow(/being sent right now/);

		const sent = await draft();
		await outbox.requestSend(sent, db);
		await sender.processQueue(db);
		await expect(outbox.remove(sent, db)).rejects.toThrow(/stays in the outbox as a record/);
		expect((await outbox.get(sent, db))!.state).toBe("sent");
	});

	it("retries a connection failure on its own and a refusal only when asked", async () => {
		const id = await draft();
		await outbox.requestSend(id, db);

		failNext = Object.assign(new Error("x"), { code: "ECONNREFUSED" });
		await sender.processQueue(db);
		let record = (await outbox.get(id, db))!;
		expect(record.state).toBe("queued");
		expect(record.attempts).toBe(1);
		expect(record.lastError).toMatch(/refused the connection.*Trying again/);

		failNext = Object.assign(new Error("550 no such user"), { responseCode: 550 });
		await sender.processQueue(db);
		record = (await outbox.get(id, db))!;
		expect(record.state).toBe("failed");
		expect(record.attempts).toBe(2);

		expect(await sender.processQueue(db)).toBe(0);
		expect((await outbox.retry(id, db)).state).toBe("queued");
		await sender.processQueue(db);
		record = (await outbox.get(id, db))!;
		expect(record.state).toBe("sent");
		expect(record.messageId).toBe(record.messageId);
		expect(sentMessages).toHaveLength(1);
	});

	it.each([
		["a timeout on an open connection", { message: "Timeout", code: "ETIMEDOUT", command: "CONN" }],
		["a dropped connection", { message: "Connection closed unexpectedly", code: "ECONNECTION", command: "CONN" }],
		["a socket error while sending", { message: "read ECONNRESET", code: "ESOCKET", command: "CONN" }],
		["an unanswered DATA", { message: "Timeout", code: "ETIMEDOUT", command: "DATA" }],
	])("does not send again on its own after %s", async (_name, fields) => {
		const id = await draft();
		await outbox.requestSend(id, db);
		failNext = Object.assign(new Error(fields.message), fields);
		await sender.processQueue(db);
		const record = (await outbox.get(id, db))!;
		expect(record.state).toBe("failed");
		expect(record.lastError).toMatch(/Check Sent before sending it again/);
	});

	it.each([
		["the connection timed out before it opened", { message: "Connection timeout", code: "ETIMEDOUT", command: "CONN" }],
		["no greeting came", { message: "Greeting never received", code: "ETIMEDOUT", command: "CONN" }],
		["the socket never connected", { message: "connect ECONNREFUSED", code: "ESOCKET", command: "CONN", syscall: "connect" }],
		["the server put off a recipient", { message: "451 later", code: "EENVELOPE", command: "RCPT TO", responseCode: 451 }],
		["the server answered the body with a temporary refusal", { message: "451 later", code: "EMESSAGE", command: "DATA", responseCode: 451 }],
	])("tries again on its own when %s", async (_name, fields) => {
		const id = await draft();
		await outbox.requestSend(id, db);
		failNext = Object.assign(new Error(fields.message), fields);
		await sender.processQueue(db);
		expect((await outbox.get(id, db))!.state).toBe("queued");
	});

	it("says who the server refused when the rest went out", async () => {
		const made = await outbox.createDraft(
			{
				accountId,
				to: [
					{ name: null, address: "laura@obet.be" },
					{ name: null, address: "weg@obet.be" },
				],
				subject: "Offerte",
				bodyText: "Hallo.",
			},
			db,
		);
		refuse = ["weg@obet.be"];
		await outbox.requestSend(made.id, db);
		await sender.processQueue(db);
		const record = (await outbox.get(made.id, db))!;
		expect(record.state).toBe("sent");
		expect(record.lastError).toBe("Sent, but the server refused: weg@obet.be.");
	});

	it("marks a message left in sending by an earlier run as failed, and does not queue it", async () => {
		const id = await draft();
		setState(id, "sending");
		sender.startScheduler(db);
		sender.stopScheduler();
		const record = (await outbox.get(id, db))!;
		expect(record.state).toBe("failed");
		expect(record.lastError).toBe("Juno closed while this was being sent. Check Sent before trying again.");
		expect(await sender.processQueue(db)).toBe(0);
		expect(sentMessages).toHaveLength(0);
	});

	it("does not send while paused", async () => {
		sender.configureMailSend({ isPaused: () => true });
		const id = await draft();
		await outbox.requestSend(id, db);
		expect(await sender.processQueue(db)).toBe(0);
		expect((await outbox.get(id, db))!.state).toBe("queued");
	});

	it("counts what is waiting on whom", async () => {
		const waiting = await draft();
		db.update(mailOutbox).set({ state: "pending" }).where(eq(mailOutbox.id, waiting)).run();
		await draft();
		expect(await outbox.counts(accountId, db)).toEqual({ pending: 1, queued: 0, failed: 0, drafts: 1 });
	});
});

describe("several at once", () => {
	const make = async (to: string | null, subject: string) =>
		(
			await outbox.createDraft(
				{ accountId, to: to ? [{ name: null, address: to }] : [], subject, bodyText: "Hallo." },
				db,
			)
		).id;

	it("queues every draft it can and names the one it cannot, with why", async () => {
		const first = await make("laura@obet.be", "Offerte");
		const second = await make("kris@obet.be", "Planning");
		const nobody = await make(null, "Zonder adres");
		const result = await outbox.requestSendMany([first, second, nobody, first], db);
		expect(result.done.map((m) => m.id).sort()).toEqual([first, second].sort());
		expect(result.done.every((m) => m.state === "queued")).toBe(true);
		expect(result.refused).toHaveLength(1);
		expect(result.refused[0]).toMatchObject({ id: nobody, subject: "Zonder adres" });
		expect((await outbox.get(nobody, db))!.state).toBe("draft");
	});

	it("deletes what has not gone and keeps a sent message as a record", async () => {
		const draft = await make("laura@obet.be", "Offerte");
		const sent = await make("kris@obet.be", "Planning");
		db.update(mailOutbox).set({ state: "sent" }).where(eq(mailOutbox.id, sent)).run();
		const result = await outbox.removeMany([draft, sent], db);
		expect(result.done.map((m) => m.id)).toEqual([draft]);
		expect(result.refused).toMatchObject([{ id: sent, subject: "Planning" }]);
		expect(await outbox.get(draft, db)).toBeNull();
		expect((await outbox.get(sent, db))!.state).toBe("sent");
	});

	it("asks for a selection when given none", async () => {
		await expect(outbox.removeMany([], db)).rejects.toThrow(/Select at least one/);
	});
});

describe("the Drafts count", () => {
	/** A draft the server holds, in its own conversation unless one is given. */
	function serverDraft(folderId: string, uid: number, threadId?: string): string {
		const thread =
			threadId ??
			db
				.insert(mailThreads)
				.values({ accountId, subject: `Concept ${uid}`, subjectNorm: `concept ${uid}`, firstMessageAt: "2026-09-01T10:00:00.000Z", lastMessageAt: "2026-09-01T10:00:00.000Z" })
				.returning({ id: mailThreads.id })
				.get().id;
		db.insert(mailMessages)
			.values({
				accountId,
				folderId,
				threadId: thread,
				uid,
				messageId: `<concept-${uid}@juno.test>`,
				fromAddress: "hallo@juno.test",
				subject: `Concept ${uid}`,
				internalDate: "2026-09-01T10:00:00.000Z",
				isSeen: true,
			})
			.run();
		return thread;
	}

	it("counts what the Drafts list shows: one row per server conversation and every draft Juno keeps", async () => {
		const drafts = db
			.insert(mailFolders)
			.values({ accountId, path: "Drafts", name: "Drafts", specialUse: "drafts", syncEnabled: true })
			.returning({ id: mailFolders.id })
			.get().id;
		// Two drafts in one conversation are one row in the list, and a seen draft still counts.
		const shared = serverDraft(drafts, 1);
		serverDraft(drafts, 2, shared);
		serverDraft(drafts, 3);
		const gone = serverDraft(drafts, 4);
		db.update(mailMessages).set({ deletedAt: "2026-09-02T10:00:00.000Z" }).where(eq(mailMessages.threadId, gone)).run();

		const make = async () =>
			(await outbox.createDraft({ accountId, to: [{ name: null, address: "laura@obet.be" }], subject: "Offerte", bodyText: "Hallo." }, db)).id;
		await make();
		const waiting = await make();
		db.update(mailOutbox).set({ state: "pending" }).where(eq(mailOutbox.id, waiting)).run();
		const failed = await make();
		db.update(mailOutbox).set({ state: "failed" }).where(eq(mailOutbox.id, failed)).run();
		const sent = await make();
		db.update(mailOutbox).set({ state: "sent" }).where(eq(mailOutbox.id, sent)).run();
		const deleted = await make();
		db.update(mailOutbox).set({ deletedAt: "2026-09-02T10:00:00.000Z" }).where(eq(mailOutbox.id, deleted)).run();

		// The list the Drafts view draws, built from the same two queries the window makes.
		// The pending and the failed message are under Outbox, so they are not counted here.
		const listed =
			(await threads.listThreads({ accountId, folderId: drafts }, db)).length +
			(await outbox.list({ accountId, states: ["draft"] }, db)).length;
		expect(listed).toBe(3);
		const inOutbox = await outbox.counts(accountId, db);
		expect(inOutbox.pending + inOutbox.queued + inOutbox.failed).toBe(2);
		expect(await threads.countDrafts(accountId, db)).toBe(listed);
		expect(await threads.countDrafts(undefined, db)).toBe(listed);
		expect(await threads.countDrafts("another-account", db)).toBe(0);
	});
});

function storeOriginal(db: Db, messageId = "<orig@obet.be>"): string {
	const threadId = db
		.insert(mailThreads)
		.values({ accountId, subject: "Offerte", subjectNorm: "offerte", firstMessageAt: "2026-09-01T10:00:00.000Z", lastMessageAt: "2026-09-01T10:00:00.000Z" })
		.returning({ id: mailThreads.id })
		.get().id;
	db.insert(mailFolders)
		.values({ accountId, path: "INBOX", name: "INBOX", specialUse: "inbox", syncEnabled: true })
		.onConflictDoNothing()
		.run();
	const folderId = db.select({ id: mailFolders.id }).from(mailFolders).where(eq(mailFolders.path, "INBOX")).get()!.id;
	// One uid per stored message, so a test can keep several threads in one folder.
	const uid = db.select().from(mailMessages).all().length + 1;
	return db
		.insert(mailMessages)
		.values({
			accountId,
			folderId,
			threadId,
			uid,
			messageId,
			referencesJson: JSON.stringify(["<root@obet.be>"]),
			fromName: "Laura",
			fromAddress: "laura@obet.be",
			toJson: JSON.stringify([{ name: null, address: "hallo@juno.test" }, { name: "Tom", address: "tom@obet.be" }]),
			ccJson: JSON.stringify([{ name: null, address: "cc@elders.be" }]),
			subject: "Offerte",
			snippet: "Kunnen we",
			internalDate: "2026-09-01T10:00:00.000Z",
			sentAt: "2026-09-01T10:00:00.000Z",
			bodyText: "Kunnen we de offerte bekijken?",
			bodyFetchedAt: "2026-09-01T10:01:00.000Z",
		})
		.returning({ id: mailMessages.id })
		.get().id;
}

describe("replies", () => {
	it("seeds a forward with nobody on it and no threading headers", async () => {
		// A forward is a new conversation. Carrying In-Reply-To would file it under
		// the thread it came from on both ends, and pre-filling a recipient would
		// be guessing at the one thing the person forwarding it is deciding.
		const originalId = storeOriginal(db);
		const forward = await outbox.replySeed(originalId, { mode: "forward" }, db);

		expect(forward.to).toEqual([]);
		expect(forward.cc).toEqual([]);
		expect(forward.subject).toBe("Fw: Offerte");
		expect(forward.quotedText).toContain("> Kunnen we de offerte bekijken?");
		expect(forward.replyToMessageId).toBeNull();
	});

	it("seeds a reply and a reply-all without the account itself, and threads the draft", async () => {
		const originalId = storeOriginal(db);
		const reply = await outbox.replySeed(originalId, { mode: "reply" }, db);
		expect(reply.to).toEqual([{ name: "Laura", address: "laura@obet.be" }]);
		expect(reply.cc).toEqual([]);
		expect(reply.subject).toBe("Re: Offerte");
		expect(reply.quotedText).toContain("> Kunnen we de offerte bekijken?");
		expect(reply.quotedText).toMatch(/^Op .* schreef Laura <laura@obet.be>:/);

		const all = await outbox.replySeed(originalId, { mode: "reply_all" }, db);
		expect(all.to.map((a) => a.address)).toEqual(["laura@obet.be", "tom@obet.be"]);
		expect(all.cc.map((a) => a.address)).toEqual(["cc@elders.be"]);

		const draft = await outbox.createDraft(
			{ accountId, to: reply.to, subject: reply.subject, bodyText: "Zeker.", replyToMessageId: originalId },
			db,
		);
		expect(draft.inReplyTo).toBe("<orig@obet.be>");
		expect(draft.threadId).not.toBeNull();
		await outbox.requestSend(draft.id, db);
		await sender.processQueue(db);
		expect(sentMessages[0]!.message.references).toEqual(["<root@obet.be>", "<orig@obet.be>"]);
		expect(sentMessages[0]!.message.inReplyTo).toBe("<orig@obet.be>");
	});
});

describe("createReply", () => {
	it("makes a threaded draft from the text alone, with the original quoted under it", async () => {
		const originalId = storeOriginal(db);
		const draft = await outbox.createReply({ messageId: originalId, bodyText: "Zeker, ik kijk ernaar." }, db);

		expect(draft.state).toBe("draft");
		expect(draft.to).toEqual([{ name: "Laura", address: "laura@obet.be" }]);
		expect(draft.subject).toBe("Re: Offerte");
		expect(draft.inReplyTo).toBe("<orig@obet.be>");
		expect(draft.threadId).not.toBeNull();
		expect(draft.bodyText.startsWith("Zeker, ik kijk ernaar.\n\nOp ")).toBe(true);
		expect(draft.bodyText).toContain("> Kunnen we de offerte bekijken?");
		expect(draft.bodyHtml).toContain("<blockquote");
	});

	it("answers everyone on reply-all, and leaves the quote out when asked", async () => {
		const originalId = storeOriginal(db);
		const draft = await outbox.createReply(
			{ messageId: originalId, mode: "reply_all", bodyText: "Akkoord.", includeQuote: false },
			db,
		);
		expect(draft.to.map((a) => a.address)).toEqual(["laura@obet.be", "tom@obet.be"]);
		expect(draft.cc.map((a) => a.address)).toEqual(["cc@elders.be"]);
		expect(draft.bodyText).toBe("Akkoord.");
	});

	it("refuses an empty reply and a forward with nobody to send it to", async () => {
		const originalId = storeOriginal(db);
		await expect(outbox.createReply({ messageId: originalId, bodyText: "  " }, db)).rejects.toThrow(/needs some text/);
		await expect(
			outbox.createReply({ messageId: originalId, mode: "forward", bodyText: "Zie hieronder." }, db),
		).rejects.toThrow(/needs a recipient/);
		const forward = await outbox.createReply(
			{ messageId: originalId, mode: "forward", bodyText: "Zie hieronder.", to: [{ address: "an@elders.be" }] },
			db,
		);
		expect(forward.subject).toBe("Fw: Offerte");
		expect(forward.inReplyTo).toBeNull();
	});
});

describe("a body written as Markdown", () => {
	const to = [{ name: null, address: "laura@obet.be" }];

	it("makes a draft with the formatting the editor offers, and a plain text twin", async () => {
		const draft = await outbox.createDraft(
			{
				accountId,
				to,
				subject: "Offerte",
				bodyMarkdown: "Dag **Laura**,\n\nDit is *belangrijk* en <u>dringend</u>:\n\n- een\n- twee\n\n[offerte](https://example.com/o)",
			},
			db,
		);
		expect(draft.state).toBe("draft");
		expect(draft.bodyHtml).toContain("<b>Laura</b>");
		expect(draft.bodyHtml).toContain("<i>belangrijk</i>");
		expect(draft.bodyHtml).toContain("<u>dringend</u>");
		expect(draft.bodyHtml).toContain('<ul style="margin:0;padding-left:24px;"><li>een</li><li>twee</li></ul>');
		expect(draft.bodyHtml).toContain('<a href="https://example.com/o">offerte</a>');
		expect(draft.bodyText).toContain("Dag Laura,");
		expect(draft.bodyText).not.toContain("<b>");
		expect(draft.bodyText).not.toContain("**");
	});

	it("keeps a script or a javascript link inert", async () => {
		const draft = await outbox.createDraft(
			{
				accountId,
				to,
				subject: "x",
				bodyMarkdown: "<script>alert(1)</script> [klik](javascript:alert(1)) <img src=x onerror=alert(1)>",
			},
			db,
		);
		expect(draft.bodyHtml).not.toContain("<script");
		expect(draft.bodyHtml).not.toContain("<img");
		expect(draft.bodyHtml).not.toContain("<a ");
		expect(draft.bodyHtml).not.toContain("href");
	});

	it("refuses text and Markdown together, and neither, with a message that says what to pass", async () => {
		await expect(
			outbox.createDraft({ accountId, to, subject: "x", bodyText: "a", bodyMarkdown: "b" }, db),
		).rejects.toThrow(/body_text for plain text or body_markdown/);
		await expect(outbox.createDraft({ accountId, to, subject: "x" }, db)).rejects.toThrow(/body_markdown/);
		const draft = await outbox.createDraft({ accountId, to, subject: "x", bodyText: "a" }, db);
		await expect(outbox.updateDraft(draft.id, { bodyText: "a", bodyMarkdown: "b" }, db)).rejects.toBeInstanceOf(
			outbox.MailBodyError,
		);
		const original = storeOriginal(db);
		await expect(
			outbox.createReply({ messageId: original, bodyText: "a", bodyMarkdown: "b" }, db),
		).rejects.toBeInstanceOf(outbox.MailBodyError);
	});

	it("replaces a draft's body on update, and changes nothing else", async () => {
		const draft = await outbox.createDraft({ accountId, to, subject: "Offerte", bodyText: "oud" }, db);
		const updated = await outbox.updateDraft(draft.id, { bodyMarkdown: "**nieuw**\n\n1. a\n2. b" }, db);
		expect(updated.bodyHtml).toContain("<b>nieuw</b>");
		expect(updated.bodyHtml).toContain('<ol style="margin:0;padding-left:24px;"><li>a</li><li>b</li></ol>');
		expect(updated.bodyText).toContain("nieuw");
		expect(updated.subject).toBe("Offerte");
		expect(updated.to).toEqual(to);
	});

	it("reads a draft back as Markdown and writes it again unchanged", async () => {
		const draft = await outbox.createDraft(
			{ accountId, to, subject: "x", bodyMarkdown: "Dag *Laura*,\n\n- **een**\n- twee\n\nZie [site](https://example.com)." },
			db,
		);
		const read = (await outbox.get(draft.id, db))!;
		expect(read.bodyMarkdown).toBe("Dag *Laura*,\n\n- **een**\n- twee\n\nZie [site](https://example.com).");
		const again = await outbox.updateDraft(draft.id, { bodyMarkdown: read.bodyMarkdown! }, db);
		expect(again.bodyHtml).toBe(draft.bodyHtml);
	});

	it("reads a plain text draft as Markdown too", async () => {
		const draft = await outbox.createDraft({ accountId, to, subject: "x", bodyText: "Een * ster\nen een [haak]" }, db);
		expect((await outbox.get(draft.id, db))!.bodyMarkdown).toBe("Een \\* ster\nen een \\[haak\\]");
	});

	it("keeps variable chips: a token written becomes a chip, a chip read becomes a token", async () => {
		const draft = await outbox.createDraft(
			{ accountId, to, subject: "x", bodyMarkdown: "Dag {{first_name}}, groeten van **{{my_name}}**" },
			db,
		);
		expect(draft.bodyHtml).toContain('data-juno-variable="first_name"');
		expect(draft.bodyText).toContain("Dag {{first_name}}, groeten van {{my_name}}");
		const read = (await outbox.get(draft.id, db))!;
		expect(read.bodyMarkdown).toBe("Dag {{first_name}}, groeten van **{{my_name}}**");
	});

	it("answers with formatted text above the quoted original", async () => {
		const original = storeOriginal(db);
		const draft = await outbox.createReply(
			{ messageId: original, bodyMarkdown: "Zeker, **vrijdag** werkt.\n\n- optie een\n- optie twee" },
			db,
		);
		expect(draft.subject).toBe("Re: Offerte");
		expect(draft.inReplyTo).toBe("<orig@obet.be>");
		expect(draft.bodyHtml!.startsWith('<div>Zeker, <b>vrijdag</b> werkt.</div><div><br></div><ul style="margin:0;padding-left:24px;">')).toBe(true);
		// One empty line between what was written and the quote, and the attribution as a line of its own.
		expect(draft.bodyHtml).toMatch(/<\/ul><div><br><\/div><div>Op [^<]+ schreef [^<]+:<\/div><blockquote/);
		expect(draft.bodyText.startsWith("Zeker, vrijdag werkt.")).toBe(true);
		expect(draft.bodyText).toContain("> Kunnen we de offerte bekijken?");
		const nothing = outbox.createReply({ messageId: original, bodyMarkdown: "  " }, db);
		await expect(nothing).rejects.toThrow(/needs some text/);
	});
});

describe("a styled mail", () => {
	const to = [{ name: "Laura", address: "laura@obet.be" }];

	/** A canvas with one paragraph on it. */
	function canvas(html: string): MailLayout {
		const layout = emptyLayout();
		const [body] = layout.children;
		if (body?.kind !== "container") throw new Error("An empty canvas starts with a section.");
		body.children.push({ ...newBlock("text"), html } as (typeof body.children)[number]);
		return layout;
	}

	it("stores the canvas, compiles the body from it and derives the text", async () => {
		const made = await outbox.createDraft({ accountId, to, subject: "Nieuw dit najaar", layout: canvas("Dag Laura, tot snel.") }, db);
		expect(made.state).toBe("draft");
		expect(made.styled).toBe(true);
		expect(made.bodyHtml).toContain("<!doctype html>");
		expect(made.bodyHtml).toContain("Dag Laura, tot snel.");
		expect(made.bodyText).toBe("Dag Laura, tot snel.");

		const read = await outbox.get(made.id, db);
		expect(read!.layout?.version).toBe(2);
		expect(JSON.stringify(read!.layout)).toContain("Dag Laura, tot snel.");
		// The body is the layout's, so there is no Markdown to write back.
		expect(read!.bodyMarkdown).toBeUndefined();
		// Lists stay light: the flag, not the canvas.
		const [listed] = await outbox.list({ states: ["draft"] }, db);
		expect(listed!.styled).toBe(true);
		expect(listed!.layout).toBeUndefined();
	});

	it("recompiles the body when the canvas changes, and leaves a plain mail plain", async () => {
		const made = await outbox.createDraft({ accountId, to, subject: "x", layout: canvas("Eerste versie.") }, db);
		const edited = await outbox.updateDraft(made.id, { layout: canvas("Tweede versie."), subject: "y" }, db);
		expect(edited.bodyHtml).toContain("Tweede versie.");
		expect(edited.bodyHtml).not.toContain("Eerste versie.");
		expect(edited.bodyText).toBe("Tweede versie.");
		expect(edited.subject).toBe("y");

		const plain = await outbox.createDraft({ accountId, to, subject: "x", bodyText: "Gewoon." }, db);
		expect(plain.styled).toBe(false);
		expect((await outbox.get(plain.id, db))!.layout).toBeUndefined();
		// A subject alone does not touch the canvas.
		const renamed = await outbox.updateDraft(made.id, { subject: "z" }, db);
		expect(renamed.bodyHtml).toBe(edited.bodyHtml);
		expect(renamed.styled).toBe(true);
	});

	it("takes one body: a canvas, or text, or Markdown, never two", async () => {
		const layout = canvas("Dag.");
		for (const extra of [{ bodyText: "x" }, { bodyMarkdown: "x" }, { bodyHtml: "<p>x</p>" }]) {
			await expect(outbox.createDraft({ accountId, to, subject: "x", layout, ...extra }, db)).rejects.toThrow(
				outbox.MailBodyError,
			);
		}
		const made = await outbox.createDraft({ accountId, to, subject: "x", layout }, db);
		await expect(outbox.updateDraft(made.id, { layout, bodyText: "x" }, db)).rejects.toThrow(/layout alone/);
		// A plain body on a styled mail would leave a canvas that no longer says what is sent.
		await expect(outbox.updateDraft(made.id, { bodyText: "x" }, db)).rejects.toThrow(/its body is its layout/);
		await expect(outbox.updateDraft(made.id, { bodyMarkdown: "x" }, db)).rejects.toThrow(outbox.MailBodyError);
		await expect(outbox.updateDraft(made.id, { layout: null }, db)).rejects.toThrow(/stays styled/);
		await expect(
			outbox.createDraft({ accountId, to, subject: "x", layout: "een tekst" as unknown as MailLayout }, db),
		).rejects.toThrow(/could not be read/);
	});

	describe("and a reply", () => {
		let messageId: string;

		beforeEach(() => {
			const folder = db.insert(mailFolders).values({ accountId, path: "INBOX", name: "Inbox" }).returning().get();
			const thread = db
				.insert(mailThreads)
				.values({ accountId, subject: "Vraag", subjectNorm: "vraag", firstMessageAt: "2026-03-01T10:00:00.000Z", lastMessageAt: "2026-03-01T10:00:00.000Z" })
				.returning()
				.get();
			messageId = db
				.insert(mailMessages)
				.values({
					accountId,
					folderId: folder.id,
					threadId: thread.id,
					uid: 1,
					messageId: "<vraag@obet.be>",
					subject: "Vraag",
					fromAddress: "laura@obet.be",
					internalDate: "2026-03-01T10:00:00.000Z",
					bodyText: "Kan dit?",
				})
				.returning()
				.get().id;
		});

		it("is refused, for a new draft, for a draft that answers something, and for createReply", async () => {
			const layout = canvas("Dag.");
			await expect(
				outbox.createDraft({ accountId, to, subject: "Re: Vraag", layout, replyToMessageId: messageId }, db),
			).rejects.toThrow(outbox.MailStyledReplyError);

			const reply = await outbox.createReply({ messageId, bodyText: "Ja." }, db);
			await expect(outbox.updateDraft(reply.id, { layout }, db)).rejects.toThrow(/cannot be a reply or a forward/);
			expect((await outbox.get(reply.id, db))!.styled).toBe(false);

			// A forward names no message it answers, so it is held by the rule for every plain draft.
			const passedOn = await outbox.createReply({ messageId, bodyText: "Ter info.", mode: "forward", to }, db);
			await expect(outbox.updateDraft(passedOn.id, { layout }, db)).rejects.toThrow(/cannot be given a layout/);
			const plain = await outbox.createDraft({ accountId, to, subject: "x", bodyText: "Dag." }, db);
			await expect(outbox.updateDraft(plain.id, { layout }, db)).rejects.toThrow(/cannot be given a layout/);
			expect((await outbox.get(passedOn.id, db))!.styled).toBe(false);

			const styled = await outbox.createDraft({ accountId, to, subject: "x", layout }, db);
			await expect(outbox.updateDraft(styled.id, { replyToMessageId: messageId }, db)).rejects.toThrow(
				outbox.MailStyledReplyError,
			);

			await expect(
				outbox.createReply({ messageId, layout } as unknown as Parameters<typeof outbox.createReply>[0], db),
			).rejects.toThrow(outbox.MailStyledReplyError);
		});
	});

	it("fills its variables when it is sent, and stops when one has no value", async () => {
		const client = await clientsService.create({ name: "Obet" }, db);
		const made = await outbox.createDraft(
			{ accountId, to, subject: "Offerte", layout: canvas("Dag {{first_name}}, dit is voor {{client_name}}."), clientId: client.id },
			db,
		);
		expect(made.bodyHtml).toContain("{{first_name}}");
		expect(made.bodyText).toBe("Dag {{first_name}}, dit is voor {{client_name}}.");

		const review = await outbox.reviewForSend(made.id, db);
		expect(review.preview).toContain("Dag Laura, dit is voor Obet.");

		const queued = await outbox.requestSend(made.id, db);
		expect(queued.bodyHtml).toContain("{{first_name}}");
		expect(await sender.processQueue(db)).toBe(1);
		expect((await outbox.get(made.id, db))!.bodyHtml).toContain("Dag Laura, dit is voor Obet.");
		expect(sentMessages[0]!.message.html).toContain("Dag Laura, dit is voor Obet.");
		expect(sentMessages[0]!.message.text).toBe("Dag Laura, dit is voor Obet.");
		// The canvas keeps the variable, so a copy of what was sent follows its own recipient.
		expect(JSON.stringify((await outbox.get(made.id, db))!.layout)).toContain("{{first_name}}");

		const nobody = await outbox.createDraft(
			{ accountId, to: [{ name: null, address: "x@nergens.be" }], subject: "Offerte", layout: canvas("Over {{project}}.") },
			db,
		);
		await expect(outbox.requestSend(nobody.id, db)).rejects.toThrow(/Project has no value/);
		expect((await outbox.get(nobody.id, db))!.state).toBe("draft");
	});

	it("refuses to send braces that nothing fills in", async () => {
		const made = await outbox.createDraft(
			{ accountId, to, subject: "Offerte", layout: canvas("Beste {{document.contact_name}},") },
			db,
		);
		await expect(outbox.requestSend(made.id, db)).rejects.toThrow(/\{\{document\.contact_name\}\} in it, which nothing fills in/);
		// A plain mail may say whatever it likes about braces.
		const plain = await outbox.createDraft({ accountId, to, subject: "Offerte", bodyText: "Schrijf {{zo}}." }, db);
		expect((await outbox.requestSend(plain.id, db)).state).toBe("queued");
	});

	it("refuses an approval when the canvas changed after an agent asked to send it", async () => {
		const made = await outbox.createDraft(
			{ accountId, to, subject: "Offerte", layout: canvas("Wat de agent schreef."), actor: "agent" },
			db,
		);
		const review = await outbox.reviewForSend(made.id, db);
		expect(review.preview).toContain("Wat de agent schreef.");
		await outbox.verifyDraftUnchanged(made.id, review.seal, db);

		await new Promise((done) => setTimeout(done, 5));
		await outbox.updateDraft(made.id, { layout: canvas("Iets heel anders.") }, db);
		await expect(outbox.verifyDraftUnchanged(made.id, review.seal, db)).rejects.toThrow(/changed after it was asked for/);
	});
});

describe("attachments", () => {
	it("attaches a document's PDF and renders one that has none", async () => {
		const client = await clientsService.create({ name: "obet" }, db);
		const pdfPath = join(dir, "offerte.pdf");
		writeFileSync(pdfPath, "%PDF-1.4 test");
		const withPdf = db
			.insert(documents)
			.values({ clientId: client.id, title: "Offerte: v1", bodyHtml: "<p>x</p>", pdfPath })
			.returning({ id: documents.id })
			.get().id;
		const withoutPdf = db
			.insert(documents)
			.values({ clientId: client.id, title: "NDA", bodyHtml: "<p>x</p>" })
			.returning({ id: documents.id })
			.get().id;

		const rendered: string[] = [];
		sender.configureMailSend({
			renderDocumentPdf: async (id) => {
				rendered.push(id);
				const path = join(dir, "nda.pdf");
				writeFileSync(path, "%PDF-1.4 rendered");
				return path;
			},
		});

		const draft = await outbox.createDraft(
			{ accountId, to: [{ name: null, address: "laura@obet.be" }], subject: "Docs", bodyText: "Zie bijlagen.", documentIds: [withPdf, withoutPdf] },
			db,
		);
		expect(draft.attachments.map((a) => a.filename)).toEqual(["Offerte_ v1.pdf", "NDA.pdf"]);
		await outbox.requestSend(draft.id, db);
		await sender.processQueue(db);

		expect(rendered).toEqual([withoutPdf]);
		const sent = sentMessages[0]!.message;
		expect(sent.attachments.map((a) => a.path)).toEqual([pdfPath, join(dir, "nda.pdf")]);
		expect((await outbox.get(draft.id, db))!.state).toBe("sent");
	});
});

describe("a message with no text", () => {
	it("is refused when nothing is attached, and sent when a document is", async () => {
		const bare = await outbox.createDraft(
			{ accountId, to: [{ name: null, address: "laura@obet.be" }], subject: "Leeg", bodyText: "" },
			db,
		);
		await expect(outbox.requestSend(bare.id, db)).rejects.toThrow(/message is empty/);

		const client = await clientsService.create({ name: "obet" }, db);
		const pdfPath = join(dir, "contract.pdf");
		writeFileSync(pdfPath, "%PDF-1.4 test");
		const documentId = db
			.insert(documents)
			.values({ clientId: client.id, title: "Contract", bodyHtml: "<p>x</p>", pdfPath })
			.returning({ id: documents.id })
			.get().id;

		const withDocument = await outbox.createDraft(
			{ accountId, to: [{ name: null, address: "laura@obet.be" }], subject: "Contract", bodyText: "", documentIds: [documentId] },
			db,
		);
		const queued = await outbox.requestSend(withDocument.id, db);
		expect(queued.state).toBe("queued");
	});
});

describe("a sent reply in its thread", () => {
	/** The thread the stored original sits in, and the original's id. */
	function threadOf(messageId: string): string {
		return db.select({ threadId: mailMessages.threadId }).from(mailMessages).where(eq(mailMessages.id, messageId)).get()!.threadId;
	}

	async function sentReply(originalId: string, bodyText = "Zeker."): Promise<MailOutboxMessage> {
		const draft = await outbox.createDraft(
			{ accountId, to: [{ name: null, address: "laura@obet.be" }], subject: "Re: Offerte", bodyText, replyToMessageId: originalId },
			db,
		);
		await outbox.requestSend(draft.id, db);
		await sender.processQueue(db);
		return (await outbox.get(draft.id, db))!;
	}

	it("shows in the thread as soon as it is sent, before the Sent folder is synced", async () => {
		const originalId = storeOriginal(db);
		const reply = await sentReply(originalId);
		expect(reply.state).toBe("sent");

		const thread = (await threads.getThread(threadOf(originalId), db))!;
		expect(thread.messages).toHaveLength(1);
		expect(thread.outgoing).toHaveLength(1);
		const [shown] = thread.outgoing;
		expect(shown).toMatchObject({
			id: reply.id,
			state: "sent",
			messageId: reply.messageId,
			subject: "Re: Offerte",
			bodyText: "Zeker.",
			to: [{ name: null, address: "laura@obet.be" }],
			from: { address: "hallo@juno.test", name: "Nathan" },
		});
		expect(shown!.date).toBe(reply.sentAt);
		expect(shown!.bodyHtml).toContain("Zeker.");
	});

	it("shows a queued reply as queued", async () => {
		const originalId = storeOriginal(db);
		const draft = await outbox.createDraft(
			{ accountId, to: [{ name: null, address: "laura@obet.be" }], subject: "Re: Offerte", bodyText: "Zeker.", replyToMessageId: originalId },
			db,
		);
		await outbox.requestSend(draft.id, db);
		const thread = (await threads.getThread(threadOf(originalId), db))!;
		expect(thread.outgoing.map((o) => o.state)).toEqual(["queued"]);
	});

	it("finds a reply by its References when the thread link is gone", async () => {
		const originalId = storeOriginal(db);
		const reply = await sentReply(originalId);
		db.update(mailOutbox).set({ threadId: null, inReplyTo: null, referencesJson: JSON.stringify(["<orig@obet.be>"]) }).where(eq(mailOutbox.id, reply.id)).run();
		const thread = (await threads.getThread(threadOf(originalId), db))!;
		expect(thread.outgoing.map((o) => o.id)).toEqual([reply.id]);
	});

	it("steps aside once a synced message with the same Message-ID is in the thread", async () => {
		const originalId = storeOriginal(db);
		const threadId = threadOf(originalId);
		const reply = await sentReply(originalId);
		expect((await threads.getThread(threadId, db))!.outgoing).toHaveLength(1);

		const sentFolder = db.select({ id: mailFolders.id }).from(mailFolders).where(eq(mailFolders.specialUse, "sent")).get()!;
		db.insert(mailMessages)
			.values({
				accountId,
				folderId: sentFolder.id,
				threadId,
				uid: 7,
				messageId: reply.messageId,
				fromAddress: "hallo@juno.test",
				toJson: JSON.stringify([{ name: null, address: "laura@obet.be" }]),
				subject: "Re: Offerte",
				snippet: "Zeker.",
				internalDate: reply.sentAt!,
				sentAt: reply.sentAt,
			})
			.run();

		const thread = (await threads.getThread(threadId, db))!;
		expect(thread.messages).toHaveLength(2);
		expect(thread.outgoing).toEqual([]);
	});

	it("does not step aside for a synced message that was deleted", async () => {
		const originalId = storeOriginal(db);
		const threadId = threadOf(originalId);
		const reply = await sentReply(originalId);
		const sentFolder = db.select({ id: mailFolders.id }).from(mailFolders).where(eq(mailFolders.specialUse, "sent")).get()!;
		db.insert(mailMessages)
			.values({
				accountId,
				folderId: sentFolder.id,
				threadId,
				uid: 7,
				messageId: reply.messageId,
				subject: "Re: Offerte",
				internalDate: reply.sentAt!,
				deletedAt: reply.sentAt,
			})
			.run();
		expect((await threads.getThread(threadId, db))!.outgoing).toHaveLength(1);
	});

	it("leaves out a message that answers a different thread", async () => {
		const originalId = storeOriginal(db);
		const otherId = storeOriginal(db, "<other@obet.be>");
		await sentReply(otherId);
		const thread = (await threads.getThread(threadOf(originalId), db))!;
		expect(thread.outgoing).toEqual([]);
	});

	it("lists drafts, waiting and failed messages, and leaves out deleted ones", async () => {
		const originalId = storeOriginal(db);
		const threadId = threadOf(originalId);
		const make = () =>
			outbox.createDraft(
				{ accountId, to: [{ name: null, address: "laura@obet.be" }], subject: "Re: Offerte", bodyText: "x", replyToMessageId: originalId },
				db,
			);
		const draft = await make();
		const failed = await make();
		const removed = await make();
		db.update(mailOutbox).set({ state: "failed" }).where(eq(mailOutbox.id, failed.id)).run();
		await outbox.remove(removed.id, db);
		const shown = (await threads.getThread(threadId, db))!.outgoing;
		expect(shown.map((o) => [o.id, o.state])).toEqual(
			expect.arrayContaining([
				[draft.id, "draft"],
				[failed.id, "failed"],
			]),
		);
		expect(shown.some((o) => o.id === removed.id)).toBe(false);

		const gone = await sentReply(originalId);
		expect((await threads.getThread(threadId, db))!.outgoing.some((o) => o.id === gone.id)).toBe(true);
		db.update(mailOutbox).set({ deletedAt: "2026-09-02T00:00:00.000Z" }).where(eq(mailOutbox.id, gone.id)).run();
		expect((await threads.getThread(threadId, db))!.outgoing.some((o) => o.id === gone.id)).toBe(false);
	});

	it("answers and forwards a sent message that has not synced back yet", async () => {
		const originalId = storeOriginal(db);
		const reply = await sentReply(originalId);

		const answer = await outbox.replySeedForOutgoing(reply.id, { mode: "reply" }, db);
		expect(answer).toMatchObject({
			accountId,
			to: [{ name: null, address: "laura@obet.be" }],
			subject: "Re: Offerte",
			replyToMessageId: originalId,
		});
		expect(answer.quotedText).toContain("Zeker.");

		const forward = await outbox.replySeedForOutgoing(reply.id, { mode: "forward" }, db);
		expect(forward).toMatchObject({ to: [], subject: "Fw: Re: Offerte", replyToMessageId: null });
	});

	it("refuses to answer a draft", async () => {
		const originalId = storeOriginal(db);
		const draft = await outbox.createDraft(
			{ accountId, to: [{ name: null, address: "laura@obet.be" }], subject: "Re: Offerte", bodyText: "x", replyToMessageId: originalId },
			db,
		);
		await expect(outbox.replySeedForOutgoing(draft.id, { mode: "reply" }, db)).rejects.toThrow(/has been sent/);
	});

	it("lists more than one, oldest first", async () => {
		const originalId = storeOriginal(db);
		const first = await sentReply(originalId, "Een.");
		const second = await sentReply(originalId, "Twee.");
		const thread = (await threads.getThread(threadOf(originalId), db))!;
		expect(thread.outgoing.map((o) => o.id)).toEqual([first.id, second.id]);
	});
});
