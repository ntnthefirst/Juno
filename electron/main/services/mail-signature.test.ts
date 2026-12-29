/**
 * The signature of an account (decision 114): how it is validated, where it is
 * put, that it is put once, and what the composer does when the account changes.
 */
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { endsWithSignature, signBody, signatureHtml, swapSignature } from "../../shared/signature";
import { createDrizzle, type Db } from "../db";
import { runMigrations } from "../db/migrate";
import { openDatabase } from "../db/node-sqlite-shim";
import { mailFolders, mailMessages, mailThreads } from "../db/schema";
import * as accounts from "./mail-accounts";
import { configureCredentialStore, MemoryCredentialStore } from "./mail-credentials";
import * as outbox from "./mail-outbox";
import * as outboxFiles from "./mail-outbox-files";
import { configureSettings } from "./settings";

const MIGRATIONS = resolve(process.cwd(), "electron/main/db/migrations");
const SIGNATURE = "Nathan\nJuno & co";

let db: Db;
let dir: string;
let accountId: string;

beforeEach(async () => {
	const connection = openDatabase(":memory:");
	runMigrations(connection, MIGRATIONS);
	db = createDrizzle(connection);
	dir = mkdtempSync(join(tmpdir(), "juno-signature-"));
	configureSettings(dir);
	configureCredentialStore(new MemoryCredentialStore());
	const account = await accounts.create(
		{ email: "hallo@juno.test", imapHost: "imap.juno.test", smtpHost: "smtp.juno.test", password: "old", signature: SIGNATURE },
		db,
	);
	accountId = account.id;
});

afterEach(() => {
	rmSync(dir, { recursive: true, force: true });
});

/** A message in a conversation, to be answered. */
function received(): string {
	const folder = db.insert(mailFolders).values({ accountId, path: "INBOX", name: "INBOX" }).returning().get();
	const thread = db.insert(mailThreads).values({ accountId, subject: "Offerte", subjectNorm: "offerte", firstMessageAt: "2026-12-01T09:00:00.000Z", lastMessageAt: "2026-12-01T09:00:00.000Z" }).returning().get();
	return db
		.insert(mailMessages)
		.values({
			accountId,
			folderId: folder.id,
			threadId: thread.id,
			uid: 1,
			uidValidity: "1",
			messageId: "<a@obet.be>",
			subject: "Offerte",
			fromAddress: "laura@obet.be",
			fromName: "Laura",
			internalDate: "2026-12-01T09:00:00.000Z",
			bodyText: "Kunnen we bellen?",
		})
		.returning()
		.get().id;
}

/** How many times the signature's own line is in a text. */
const times = (text: string) => text.split("Juno & co").length - 1;
const to = [{ name: null, address: "laura@obet.be" }];

describe("an account's signature", () => {
	it("is plain text, trimmed, with its line breaks, and empty is none", async () => {
		const saved = await accounts.update(accountId, { signature: "\r\n Nathan\r\n<b>Juno</b>\u0007 \r\n" }, db);
		expect(saved.signature).toBe("Nathan\n<b>Juno</b>");
		expect((await accounts.update(accountId, { signature: "   " }, db)).signature).toBeNull();
	});

	it("refuses more than 2,000 characters and keeps what was there", async () => {
		await expect(accounts.update(accountId, { signature: "a".repeat(2001), password: "new" }, db)).rejects.toThrow(/2,000/);
		expect((await accounts.get(accountId, db))?.signature).toBe(SIGNATURE);
		expect((await accounts.connectionFor(accountId, db)).password).toBe("old");
		expect((await accounts.update(accountId, { signature: "a".repeat(2000) }, db)).signature).toHaveLength(2000);
	});

	it("is escaped where it becomes markup", () => {
		expect(signatureHtml("<img src=x>")).not.toContain("<img");
	});
});

describe("an agent's mail is signed once", () => {
	it("signs a new draft, from text and from Markdown", async () => {
		for (const body of [{ bodyText: "Dag" }, { bodyMarkdown: "Dag **Laura**" }]) {
			const draft = await outbox.createDraft({ accountId, to, subject: "x", ...body, actor: "agent" }, db);
			expect(times(draft.bodyText)).toBe(1);
			expect(draft.bodyHtml).toContain("data-juno-signature");
			expect(draft.bodyHtml).toContain("Juno &amp; co");
		}
	});

	it("does not sign what is already signed, or when asked not to", async () => {
		const signed = await outbox.createDraft(
			{ accountId, to, subject: "x", bodyText: `Dag\n\n${SIGNATURE}`, actor: "agent" },
			db,
		);
		expect(times(signed.bodyText)).toBe(1);
		expect(signed.bodyHtml).not.toContain("data-juno-signature");
		const bare = await outbox.createDraft({ accountId, to, subject: "x", bodyText: "Dag", actor: "agent", signature: false }, db);
		expect(times(bare.bodyText)).toBe(0);
	});

	it("leaves a person's draft and another service's mail as written", async () => {
		const draft = await outbox.createDraft({ accountId, to, subject: "x", bodyText: "Dag" }, db);
		expect(draft.bodyText).toBe("Dag");
	});

	it("signs a reply above the quote and a forward", async () => {
		const messageId = received();
		const reply = await outbox.createReply({ messageId, bodyText: "Zeker.", actor: "agent" }, db);
		expect(times(reply.bodyText)).toBe(1);
		expect(reply.bodyText.indexOf("Juno & co")).toBeLessThan(reply.bodyText.indexOf("Kunnen we bellen"));
		expect(reply.bodyHtml!.indexOf("data-juno-signature")).toBeLessThan(reply.bodyHtml!.indexOf("<blockquote"));

		const forward = await outboxFiles.forward({ messageId, to, bodyText: "Zie onder.", actor: "agent" }, db);
		expect(times(forward.bodyText)).toBe(1);
		const bare = await outboxFiles.forward({ messageId, to, bodyText: "Zie onder.", actor: "agent", signature: false }, db);
		expect(times(bare.bodyText)).toBe(0);
		const unsigned = await outbox.createReply({ messageId, bodyText: "Ok.", actor: "agent", signature: false }, db);
		expect(times(unsigned.bodyText)).toBe(0);
	});
});

describe("the signature in the composer", () => {
	it("follows the account while nobody has touched it", () => {
		expect(swapSignature({ current: null, put: null, next: "A" })).toEqual({ action: "set", signature: "A" });
		expect(swapSignature({ current: "\n\nA", put: "A", next: "B" })).toEqual({ action: "set", signature: "B" });
		expect(swapSignature({ current: "A", put: "A", next: null })).toEqual({ action: "set", signature: null });
		expect(swapSignature({ current: null, put: null, next: null })).toEqual({ action: "keep" });
		expect(swapSignature({ current: "\nA", put: "A", next: "A" })).toEqual({ action: "keep" });
	});

	it("keeps one that was edited or deleted", () => {
		expect(swapSignature({ current: "A and more", put: "A", next: "B" })).toEqual({ action: "keep" });
		expect(swapSignature({ current: null, put: "A", next: "B" })).toEqual({ action: "keep" });
	});

	it("counts an outro that ends with the same lines as the signature", () => {
		expect(endsWithSignature("Groeten,\n\nNathan\nJuno & co", SIGNATURE)).toBe(true);
		expect(endsWithSignature("Groeten, Jonathan", "Nathan")).toBe(false);
		expect(signBody({ text: "x", html: "<div>x</div>" }, null).text).toBe("x");
	});
});
