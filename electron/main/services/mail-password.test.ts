/** Changing the stored password of an account (decision 114): kept only when both servers accept it. */
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createDrizzle, type Db } from "../db";
import { runMigrations } from "../db/migrate";
import { openDatabase } from "../db/node-sqlite-shim";
import * as accounts from "./mail-accounts";
import { configureCredentialStore, MemoryCredentialStore } from "./mail-credentials";
import { configureMailboxSource } from "./mail-source";
import { configureMailTransport } from "./mail-transport";
import { configureSettings } from "./settings";

const MIGRATIONS = resolve(process.cwd(), "electron/main/db/migrations");

let db: Db;
let dir: string;
let accountId: string;

beforeEach(async () => {
	const connection = openDatabase(":memory:");
	runMigrations(connection, MIGRATIONS);
	db = createDrizzle(connection);
	dir = mkdtempSync(join(tmpdir(), "juno-password-"));
	configureSettings(dir);
	configureCredentialStore(new MemoryCredentialStore());
	const account = await accounts.create(
		{ email: "hallo@juno.test", imapHost: "imap.juno.test", smtpHost: "smtp.juno.test", password: "old" },
		db,
	);
	accountId = account.id;
});

afterEach(() => {
	rmSync(dir, { recursive: true, force: true });
});

describe("changing the password", () => {
	beforeEach(() => {
		configureMailboxSource(async (connection) => {
			if (connection.password !== "right") throw Object.assign(new Error("rejected"), { authenticationFailed: true });
			return {
				listFolders: async () => [],
				openFolder: async () => ({ uidValidity: "1", uidNext: 1, exists: 0 }),
				searchUids: async () => [],
				fetchHeaders: async () => [],
				fetchFlags: async () => [],
				fetchSource: async () => null,
				close: async () => undefined,
			};
		});
		configureMailTransport(
			{ verify: async () => undefined, send: async () => ({ raw: Buffer.from(""), accepted: [], rejected: [] }) },
			async () => undefined,
		);
	});

	it("stores a password both servers accept, and nothing else", async () => {
		const refused = await accounts.changePassword(accountId, "wrong", db);
		expect(refused.ok).toBe(false);
		expect((await accounts.connectionFor(accountId, db)).password).toBe("old");

		const changed = await accounts.changePassword(accountId, "right", db);
		expect(changed.ok).toBe(true);
		expect((await accounts.connectionFor(accountId, db)).password).toBe("right");
		expect(JSON.stringify(changed)).not.toContain('"right"');
	});
});
