/**
 * Snooze, "remind me if no reply" and send later (decision 117). The send later
 * tests are about the gate: a time changes when a message goes, never whether a
 * person said yes to it.
 */
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createDrizzle, type Db } from "../db";
import { runMigrations } from "../db/migrate";
import { openDatabase } from "../db/node-sqlite-shim";
import { mailFolders, mailMessages, mailThreads, reminders as reminderRows } from "../db/schema";
import { sendLaterChoices, snoozeChoices } from "../../shared/mail-times";
import * as accounts from "./mail-accounts";
import { configureCredentialStore, MemoryCredentialStore } from "./mail-credentials";
import * as outbox from "./mail-outbox";
import * as sender from "./mail-send";
import * as snoozes from "./mail-snooze";
import * as threads from "./mail-threads";
import { configureMailTransport } from "./mail-transport";
import * as watches from "./mail-watches";
import { configureSettings } from "./settings";

const MIGRATIONS = resolve(process.cwd(), "electron/main/db/migrations");

let db: Db;
let dir: string;
let accountId: string;
let inbox: string;
let sent: string[];
let uid: number;

beforeEach(async () => {
	const connection = openDatabase(":memory:");
	runMigrations(connection, MIGRATIONS);
	db = createDrizzle(connection);
	dir = mkdtempSync(join(tmpdir(), "juno-followups-"));
	configureSettings(dir);
	configureCredentialStore(new MemoryCredentialStore());
	sent = [];
	uid = 0;
	configureMailTransport(
		{
			async verify() {
				return;
			},
			async send(_connection, message) {
				sent.push(message.subject);
				return { raw: Buffer.from("raw"), accepted: message.to.map((to) => to.address), rejected: [] };
			},
		},
		async () => undefined,
	);
	sender.resetForTests();
	sender.configureMailSend({});
	accountId = (
		await accounts.create(
			{ email: "hallo@juno.test", imapHost: "imap.juno.test", smtpHost: "smtp.juno.test", password: "secret" },
			db,
		)
	).id;
	inbox = db
		.insert(mailFolders)
		.values({ accountId, path: "INBOX", name: "INBOX", specialUse: "inbox", syncEnabled: true })
		.returning()
		.get().id;
});

afterEach(() => {
	vi.useRealTimers();
	rmSync(dir, { recursive: true, force: true });
});

function thread(at: string, subject = "Offerte"): string {
	return db
		.insert(mailThreads)
		.values({ accountId, subject, subjectNorm: subject.toLowerCase(), firstMessageAt: at, lastMessageAt: at })
		.returning()
		.get().id;
}

function message(threadId: string, at: string, from: string, extra: { messageId?: string; inReplyTo?: string } = {}): void {
	uid += 1;
	db.insert(mailMessages)
		.values({
			accountId,
			folderId: inbox,
			threadId,
			uid,
			messageId: extra.messageId ?? `<m${uid}@obet.be>`,
			inReplyTo: extra.inReplyTo ?? null,
			fromAddress: from,
			subject: "Offerte",
			internalDate: at,
		})
		.run();
}

const inboxIds = async () => (await threads.listThreads({ folderSpecialUse: "inbox" }, db)).map((row) => row.id);
const snoozedIds = async () => (await threads.listThreads({ snoozed: true }, db)).map((row) => row.id);

describe("snoozing a conversation", () => {
	const RECEIVED = "2026-11-02T09:00:00.000Z";
	const NOW = "2026-11-02T10:00:00.000Z";
	const UNTIL = "2026-11-04T07:00:00.000Z";

	async function put(): Promise<string> {
		const id = thread(RECEIVED);
		message(id, RECEIVED, "laura@obet.be", { messageId: "<first@obet.be>" });
		snoozes.snooze(id, UNTIL, db, NOW);
		return id;
	}

	it("leaves the inbox until its time, then is back at the top and marked", async () => {
		const id = await put();
		const newer = thread("2026-11-03T09:00:00.000Z", "Iets anders");
		message(newer, "2026-11-03T09:00:00.000Z", "tom@obet.be");

		expect(await inboxIds()).toEqual([newer]);
		expect(await snoozedIds()).toEqual([id]);
		expect(snoozes.wakeDue(db, "2026-11-04T06:59:00.000Z")).toBe(0);
		expect(snoozes.wakeDue(db, UNTIL)).toBe(1);
		expect(await inboxIds()).toEqual([id, newer]);
		expect(await snoozedIds()).toEqual([]);
		expect((await threads.listThreads({ folderSpecialUse: "inbox" }, db))[0]!.returned).toBe(true);
		snoozes.markReturnSeen(id, db);
		expect((await threads.listThreads({ folderSpecialUse: "inbox" }, db))[0]!.returned).toBe(false);
	});

	it("survives a resync that gives its messages a new conversation", async () => {
		const id = await put();
		db.delete(mailMessages).where(eq(mailMessages.threadId, id)).run();
		db.update(mailThreads).set({ deletedAt: NOW }).where(eq(mailThreads.id, id)).run();
		const again = thread(RECEIVED);
		message(again, RECEIVED, "laura@obet.be", { messageId: "<first@obet.be>" });

		expect(snoozes.wakeDue(db, NOW)).toBe(0);
		expect(await snoozedIds()).toEqual([again]);
		expect(await inboxIds()).toEqual([]);
	});

	it("wakes at once on new mail from somebody else, and not on your own", async () => {
		const id = await put();
		message(id, "2026-11-02T11:00:00.000Z", "hallo@juno.test");
		expect(snoozes.wakeDue(db, "2026-11-02T11:00:00.000Z")).toBe(0);
		message(id, "2026-11-02T12:00:00.000Z", "laura@obet.be");
		expect(snoozes.wakeDue(db, "2026-11-02T12:00:00.000Z")).toBe(1);
		expect(await inboxIds()).toEqual([id]);
	});

	it("can be woken by hand, and refuses a time that has passed or has no zone", async () => {
		const id = await put();
		snoozes.wake(id, db, NOW);
		expect(await inboxIds()).toEqual([id]);
		expect(() => snoozes.snooze(id, RECEIVED, db, NOW)).toThrow(/already passed/);
		expect(() => snoozes.snooze(id, "2026-12-01T08:00:00", db, NOW)).toThrow(/with its zone/);
	});
});

describe("the times the menus offer", () => {
	const zone = process.env.TZ;
	beforeEach(() => {
		process.env.TZ = "Europe/Brussels";
	});
	afterEach(() => {
		if (zone === undefined) delete process.env.TZ;
		else process.env.TZ = zone;
	});

	const at = (now: string) => Object.fromEntries(snoozeChoices(new Date(now)).map((c) => [c.id, c.at.toISOString()]));

	it("keeps 08:00 local across the change to summer time", () => {
		// Friday 26 March 2027, 15:00 in Brussels. The clocks go forward that weekend.
		expect(at("2027-03-26T14:00:00.000Z")).toEqual({
			"later-today": "2027-03-26T17:00:00.000Z",
			tomorrow: "2027-03-27T07:00:00.000Z",
			"next-week": "2027-03-29T06:00:00.000Z",
		});
	});

	it("drops Later today in the evening, and reads a Friday evening as next Monday", () => {
		// Friday 6 November 2026, 20:30 in Brussels.
		expect(at("2026-11-06T19:30:00.000Z")).toEqual({
			tomorrow: "2026-11-07T07:00:00.000Z",
			"next-week": "2026-11-09T07:00:00.000Z",
		});
		expect(sendLaterChoices(new Date("2026-11-06T19:30:00.000Z")).map((c) => c.at.toISOString())).toEqual([
			"2026-11-07T07:00:00.000Z",
			"2026-11-09T07:00:00.000Z",
		]);
	});

	it("says next week is a week on when it is Monday", () => {
		expect(at("2026-11-02T08:00:00.000Z")["next-week"]).toBe("2026-11-09T07:00:00.000Z");
	});
});

async function draft(extra: { replyWatchDays?: number } = {}): Promise<string> {
	return (
		await outbox.createDraft(
			{ accountId, to: [{ name: "Laura", address: "laura@obet.be" }], subject: "Offerte", bodyText: "Dag.", ...extra },
			db,
		)
	).id;
}

describe("remind me if no reply", () => {
	const later = (days: number) => new Date(Date.now() + days * 86_400_000).toISOString();
	const titles = () => db.select().from(reminderRows).all().map((row) => row.title);

	async function sendWatched(): Promise<string> {
		const id = await draft({ replyWatchDays: 2 });
		await outbox.requestSend(id, db);
		expect(watches.list(db)).toEqual([]);
		expect(await sender.processQueue(db)).toBe(1);
		expect(watches.list(db)).toHaveLength(1);
		return (await outbox.get(id, db))!.messageId;
	}

	/** The mailbox was read after the deadline, so silence means something. */
	async function synced(at: string): Promise<void> {
		const { mailAccounts } = await import("../db/schema");
		db.update(mailAccounts).set({ lastSyncAt: at }).run();
	}

	it("becomes exactly one reminder when nobody answers, and your own follow-up is no answer", async () => {
		const messageId = await sendWatched();
		const id = thread(later(0));
		message(id, later(0), "hallo@juno.test", { messageId });
		message(id, later(1), "hallo@juno.test", { inReplyTo: messageId });
		await synced(later(3));

		await watches.checkDue(db, later(1));
		expect(titles()).toEqual([]);
		await watches.checkDue(db, later(3));
		await watches.checkDue(db, later(4));
		expect(titles()).toEqual(["No reply from Laura: Offerte"]);
		expect(watches.list(db)).toEqual([]);
	});

	it("waits until the mailbox has been read since the deadline", async () => {
		await sendWatched();
		await watches.checkDue(db, later(3));
		expect(titles()).toEqual([]);
		expect(watches.list(db)).toHaveLength(1);
	});

	it("ends quietly when a reply arrives first", async () => {
		const messageId = await sendWatched();
		message(thread(later(1)), later(1), "laura@obet.be", { inReplyTo: messageId });
		await synced(later(3));
		await watches.checkDue(db, later(3));
		expect(titles()).toEqual([]);
		expect(watches.list(db)).toEqual([]);
	});

	it("can be stopped", async () => {
		await sendWatched();
		watches.stop(watches.list(db)[0]!.id, db);
		await synced(later(3));
		await watches.checkDue(db, later(3));
		expect(titles()).toEqual([]);
	});
});

describe("send later", () => {
	const DUE = "2027-01-04T07:00:00.000Z";

	beforeEach(() => {
		vi.useFakeTimers({ toFake: ["Date"] });
		vi.setSystemTime(new Date("2027-01-01T10:00:00.000Z"));
	});

	it("is not picked up before its time, and is after it", async () => {
		await outbox.requestSend(await draft(), db, DUE);
		expect(await sender.processQueue(db)).toBe(0);
		vi.setSystemTime(new Date("2027-01-04T06:59:59.000Z"));
		expect(await sender.processQueue(db)).toBe(0);
		vi.setSystemTime(new Date(DUE));
		expect(await sender.processQueue(db)).toBe(1);
		expect(sent).toEqual(["Offerte"]);
	});

	it("can be sent now", async () => {
		const id = await draft();
		await outbox.requestSend(id, db, DUE);
		await outbox.sendNow(id, db);
		expect(await sender.processQueue(db)).toBe(1);
	});

	it("never sends a message nobody approved, at any time", async () => {
		const id = await draft();
		await outbox.reviewForSend(id, db, DUE);
		for (const clock of ["2027-01-01T10:00:00.000Z", DUE, "2030-01-01T00:00:00.000Z"]) {
			vi.setSystemTime(new Date(clock));
			expect(await sender.processQueue(db)).toBe(0);
		}
		expect((await outbox.get(id, db))!.state).toBe("draft");
		expect(sent).toEqual([]);
	});

	it("waits while Juno is locked, and goes once it is unlocked", async () => {
		let locked = true;
		sender.configureMailSend({ isPaused: () => locked });
		await outbox.requestSend(await draft(), db, DUE);
		vi.setSystemTime(new Date("2027-01-05T10:00:00.000Z"));
		expect(await sender.processQueue(db)).toBe(0);
		locked = false;
		expect(await sender.processQueue(db)).toBe(1);
	});

	it("shows the time on the approval card", async () => {
		const review = await outbox.reviewForSend(await draft(), db, DUE);
		expect(JSON.stringify(review)).toContain("Goes: ");
	});
});
