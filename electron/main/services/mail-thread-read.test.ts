/**
 * A conversation read in one call, and several bodies at once: what comes
 * back, where it stops, and that it says so when it stops.
 */
import { resolve } from "node:path";
import { beforeEach, describe, expect, it } from "vitest";
import { createDrizzle, type Db } from "../db";
import { runMigrations } from "../db/migrate";
import { openDatabase } from "../db/node-sqlite-shim";
import { getThreadFull, readBodies, THREAD_FULL_LIMITS } from "./mail-threads";

const MIGRATIONS = resolve(process.cwd(), "electron/main/db/migrations");

let db: Db;
let run: (statement: string, ...values: unknown[]) => void;

beforeEach(() => {
	const connection = openDatabase(":memory:");
	runMigrations(connection, MIGRATIONS);
	db = createDrizzle(connection);
	run = (statement, ...values) => {
		connection.prepare(statement).run(...(values as never[]));
	};
	const stamp = "2026-10-01T09:00:00.000Z";
	run(
		"INSERT INTO mail_accounts (id, owner_id, created_at, updated_at, email, label, imap_host, username, credential_key) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
		"account", "owner", stamp, stamp, "hallo@juno.test", "Juno", "imap.juno.test", "hallo@juno.test", "key",
	);
	run(
		"INSERT INTO mail_folders (id, owner_id, created_at, updated_at, account_id, path, name) VALUES (?, ?, ?, ?, ?, ?, ?)",
		"inbox", "owner", stamp, stamp, "account", "INBOX", "Inbox",
	);
	run(
		"INSERT INTO mail_threads (id, owner_id, created_at, updated_at, account_id, subject, subject_norm, first_message_at, last_message_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
		"thread", "owner", stamp, stamp, "account", "Keuken", "keuken", stamp, stamp,
	);
});

function message(n: number, body: { html?: string; text?: string | null; deleted?: boolean }) {
	const stamp = `2026-10-${String(n + 1).padStart(2, "0")}T09:00:00.000Z`;
	run(
		"INSERT INTO mail_messages (id, owner_id, created_at, updated_at, deleted_at, account_id, folder_id, thread_id, uid, message_id, from_address, subject, internal_date, body_text, body_html, body_fetched_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
		`m${n}`, "owner", stamp, stamp, body.deleted ? stamp : null, "account", "inbox", "thread", n, `<m${n}@client.test>`, "laura@obet.be", "Keuken", stamp,
		body.text === undefined ? `Bericht ${n}` : body.text, body.html ?? null, stamp,
	);
}

describe("a conversation in one read", () => {
	it("gives every message with its body, newest first, Markdown for HTML and text otherwise", async () => {
		message(1, { text: "Dag, wanneer kan de plaatsing?" });
		message(2, {
			html: '<p>Volgende <b>dinsdag</b>. <a href="https://obet.be/plan">Planning</a></p><img src="https://track.example/p.gif"><script>alert(1)</script>',
		});
		run(
			"INSERT INTO mail_attachments (id, owner_id, created_at, updated_at, message_id, filename, mime_type, size, file_path) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
			"att", "owner", "2026-10-03T09:00:00.000Z", "2026-10-03T09:00:00.000Z", "m2", "plan.pdf", "application/pdf", 1200, "m2/att",
		);

		const read = (await getThreadFull("thread", {}, db))!;
		expect(read.messageCount).toBe(2);
		expect(read.order).toBe("newest");
		expect(read.nextOffset).toBeNull();
		expect(read.messages.map((entry) => entry.id)).toEqual(["m2", "m1"]);

		const [second, first] = read.messages;
		expect(second!.body).toMatchObject({ format: "markdown", truncated: false, remoteImages: 1, suspicious: true, found: true });
		expect(second!.body.body).toContain("**dinsdag**");
		expect(second!.body.body).toContain("[Planning](https://obet.be/plan)");
		// The raw HTML never leaves the service, and neither does a remote picture's address.
		expect(JSON.stringify(read)).not.toMatch(/<p>|<script|track\.example/);
		expect(second!.attachments).toMatchObject([{ id: "att", filename: "plan.pdf", size: 1200 }]);
		expect(first!.body).toMatchObject({ format: "text", body: "Dag, wanneer kan de plaatsing?", truncated: false });
	});

	it("stops at a page of messages and says where the next one starts", async () => {
		for (let n = 1; n <= 13; n += 1) message(n, {});
		const first = (await getThreadFull("thread", {}, db))!;
		expect(first.messages).toHaveLength(THREAD_FULL_LIMITS.messages);
		expect(first.messages[0]!.id).toBe("m13");
		expect(first.nextOffset).toBe(10);

		const rest = (await getThreadFull("thread", { offset: first.nextOffset! }, db))!;
		expect(rest.messages.map((entry) => entry.id)).toEqual(["m3", "m2", "m1"]);
		expect(rest.nextOffset).toBeNull();

		const oldest = (await getThreadFull("thread", { order: "oldest", limit: 2 }, db))!;
		expect(oldest.messages.map((entry) => entry.id)).toEqual(["m1", "m2"]);
		// A limit past the ceiling is the ceiling, not an error.
		const wide = (await getThreadFull("thread", { limit: 400 }, db))!;
		expect(wide.messages).toHaveLength(13);
	});

	it("cuts a long body at the limit and says it is cut, with its whole length", async () => {
		message(1, { text: "a".repeat(9_000) });
		const read = (await getThreadFull("thread", {}, db))!;
		expect(read.messages[0]!.body).toMatchObject({ truncated: true, length: 9_000 });
		expect(read.messages[0]!.body.body).toHaveLength(THREAD_FULL_LIMITS.bodyChars);
		const whole = (await getThreadFull("thread", { maxBodyChars: 20_000 }, db))!;
		expect(whole.messages[0]!.body).toMatchObject({ truncated: false, length: 9_000 });
	});

	it("leaves out a deleted message, reports a body not fetched yet as null, and is null for a thread nobody has", async () => {
		message(1, { text: null });
		message(2, { deleted: true });
		const read = (await getThreadFull("thread", {}, db))!;
		expect(read.messages.map((entry) => entry.id)).toEqual(["m1"]);
		expect(read.messages[0]!.body).toMatchObject({ body: null, found: true });
		expect(await getThreadFull("nope", {}, db)).toBeNull();
	});
});

describe("several bodies at once", () => {
	it("keeps the single id answering with the whole body, as before", async () => {
		message(1, { html: "<p>Hallo <i>daar</i></p>", text: "Hallo daar" });
		const body = await readBodies({ id: "m1" }, db);
		expect(body).toMatchObject({ messageId: "m1", text: "Hallo daar", hasHtml: true, links: [] });
		expect(await readBodies({ id: "missing" }, db)).toBeNull();
	});

	it("reads a list in the order given, each cut at the limit, and marks an id that names nothing", async () => {
		message(1, { text: "een" });
		message(2, { text: "b".repeat(500) });
		message(3, { deleted: true });
		const read = (await readBodies({ ids: ["m2", "gone", "m1", "m3", "m2"], maxChars: 100 }, db)) as {
			items: { messageId: string; body: string | null; truncated: boolean; found: boolean }[];
		};
		expect(read.items.map((item) => [item.messageId, item.found, item.truncated])).toEqual([
			["m2", true, true],
			["gone", false, false],
			["m1", true, false],
			["m3", false, false],
		]);
		expect(read.items[0]!.body).toHaveLength(100);
	});

	it("refuses a list that is empty, too long or not ids, and a call that names nothing", async () => {
		await expect(readBodies({ ids: [] }, db)).rejects.toThrow(/at least one/);
		await expect(readBodies({ ids: Array.from({ length: 21 }, (_, n) => `m${n}`) }, db)).rejects.toThrow(/At most 20/);
		await expect(readBodies({ ids: [""] }, db)).rejects.toThrow(/list of ids/);
		await expect(readBodies({}, db)).rejects.toThrow(/Name a message/);
	});
});
