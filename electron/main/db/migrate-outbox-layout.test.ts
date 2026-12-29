/**
 * Migration 0037 gives `mail_outbox` a `layout_json` column for styled mail
 * (decision 85). It runs against a database that already holds messages,
 * because an empty one proves nothing: every message that exists has to come
 * through untouched and read as a plain mail, with the template it once named
 * still named. Everything up to 0036 is applied first, the rows are written,
 * and then the rest runs.
 */
import { copyFileSync, mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { runMigrations } from "./migrate";
import { openDatabase, type ShimDatabase } from "./node-sqlite-shim";

const MIGRATIONS = resolve(process.cwd(), "electron/main/db/migrations");
const BEFORE = "0036_document_templates_soft_deleted.sql";
const STAMP = "2026-01-01T00:00:00.000Z";

let folder: string;

/** A migrations folder holding every file up to and including the one before 0037. */
function upToBefore(): string {
	const dir = mkdtempSync(join(tmpdir(), "juno-migrations-"));
	for (const file of readdirSync(MIGRATIONS).filter((name) => name.endsWith(".sql"))) {
		if (file > BEFORE) continue;
		copyFileSync(join(MIGRATIONS, file), join(dir, file));
	}
	return dir;
}

type Column = { name: string; type: string; notnull: number; dflt_value: unknown; pk: number };

/** Writes one row, filling every required column that the caller did not name. */
function insert(connection: ShimDatabase, table: string, values: Record<string, unknown>): void {
	const columns = connection.prepare(`PRAGMA table_info(${table})`).all() as Column[];
	const row: Record<string, unknown> = { ...values };
	for (const column of columns) {
		if (column.name in row || column.notnull === 0 || column.dflt_value !== null) continue;
		if (column.name === "owner_id") row[column.name] = "owner";
		else if (column.name.endsWith("_at")) row[column.name] = STAMP;
		else row[column.name] = column.type.toLowerCase().includes("int") ? 0 : "x";
	}
	const names = Object.keys(row);
	connection
		.prepare(`INSERT INTO ${table} (${names.join(", ")}) VALUES (${names.map(() => "?").join(", ")})`)
		.run(...names.map((name) => row[name]));
}

beforeEach(() => {
	folder = upToBefore();
});

afterEach(() => {
	rmSync(folder, { recursive: true, force: true });
});

describe("migration 0037", () => {
	it("adds a null layout to every message and changes nothing else about them", () => {
		const connection = openDatabase(":memory:");
		connection.exec("PRAGMA foreign_keys = ON");
		runMigrations(connection, folder);

		insert(connection, "mail_accounts", { id: "account-1" });
		insert(connection, "mail_templates", { id: "template-1", key: "groet", name: "Groet", subject: "Dag" });
		insert(connection, "mail_outbox", {
			id: "message-draft",
			account_id: "account-1",
			state: "draft",
			message_id: "<draft@example.test>",
			subject: "Een concept",
			body_text: "Dag.",
			body_html: "<p>Dag.</p>",
		});
		// What sending a template in one step left behind: a sent row naming it.
		insert(connection, "mail_outbox", {
			id: "message-template",
			account_id: "account-1",
			state: "sent",
			message_id: "<template@example.test>",
			subject: "Uit een sjabloon",
			body_html: "<!doctype html><html><body>Dag.</body></html>",
			template_id: "template-1",
			sent_at: STAMP,
		});
		insert(connection, "mail_outbox", {
			id: "message-deleted",
			account_id: "account-1",
			state: "draft",
			message_id: "<gone@example.test>",
			deleted_at: STAMP,
		});
		const before = connection.prepare("SELECT * FROM mail_outbox ORDER BY id").all() as Record<string, unknown>[];

		const result = runMigrations(connection, MIGRATIONS);
		expect(result.applied[0]).toBe("0037_outbox_layout.sql");

		const after = connection.prepare("SELECT * FROM mail_outbox ORDER BY id").all() as Record<string, unknown>[];
		// Later migrations add columns of their own, null on every existing row.
		const added = {
			layout_json: null,
			calendar_method: null,
			calendar_content: null,
			send_after: null,
			reply_watch_days: null,
			reply_watch_until: null,
		};
		expect(after).toEqual(before.map((row) => ({ ...row, ...added })));
		expect(after.find((row) => row.id === "message-template")).toMatchObject({ template_id: "template-1", state: "sent" });
		expect(after.find((row) => row.id === "message-deleted")).toMatchObject({ deleted_at: STAMP });
		expect(connection.prepare("PRAGMA foreign_key_check").all()).toEqual([]);

		// The column takes a canvas afterwards.
		connection.prepare("UPDATE mail_outbox SET layout_json = ? WHERE id = ?").run('{"version":2}', "message-draft");
		expect(connection.prepare("SELECT layout_json FROM mail_outbox WHERE id = ?").get("message-draft")).toEqual({
			layout_json: '{"version":2}',
		});
	});
});
