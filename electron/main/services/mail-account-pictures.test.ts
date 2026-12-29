/** An account's picture (decision 114): what is accepted, where it lands and what goes with it. */
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createDrizzle, type Db } from "../db";
import { runMigrations } from "../db/migrate";
import { openDatabase } from "../db/node-sqlite-shim";
import * as pictures from "./mail-account-pictures";
import * as accounts from "./mail-accounts";
import { configureCredentialStore, MemoryCredentialStore } from "./mail-credentials";
import { configureSettings } from "./settings";

const MIGRATIONS = resolve(process.cwd(), "electron/main/db/migrations");
const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3, 4]);

let db: Db;
let dir: string;
let id: string;

beforeEach(async () => {
	const connection = openDatabase(":memory:");
	runMigrations(connection, MIGRATIONS);
	db = createDrizzle(connection);
	dir = mkdtempSync(join(tmpdir(), "juno-pictures-"));
	configureSettings(dir);
	configureCredentialStore(new MemoryCredentialStore());
	pictures.configureAccountPictures(join(dir, "mail-accounts"));
	id = (await accounts.create({ email: "hallo@juno.test", imapHost: "imap.juno.test", password: "x" }, db)).id;
});

afterEach(() => {
	rmSync(dir, { recursive: true, force: true });
});

/** The file behind the address an account carries. */
function fileOf(url: string | null): string {
	const [, account, name] = /^app:\/\/asset\/account\/([^/]+)\/([^/]+)$/.exec(url ?? "")!;
	return pictures.serve(account!, name!).path;
}

describe("an account's picture", () => {
	it("keeps the file under the account's folder and gives an app address, never a path", async () => {
		const account = await pictures.store(id, PNG, db);
		expect(account.pictureUrl).toMatch(new RegExp(`^app://asset/account/${id}/picture-[a-f0-9-]+[.]png$`));
		expect(fileOf(account.pictureUrl)).toContain(join("mail-accounts", id));
		expect(JSON.stringify(account)).not.toContain(dir);
	});

	it("replaces the old file under a new address, and removes it on request", async () => {
		const first = fileOf((await pictures.store(id, PNG, db)).pictureUrl);
		const second = fileOf((await pictures.store(id, PNG, db)).pictureUrl);
		expect(second).not.toBe(first);
		expect(existsSync(first)).toBe(false);
		expect((await pictures.remove(id, db)).pictureUrl).toBeNull();
		expect(existsSync(second)).toBe(false);
	});

	it("refuses a file that is not a picture, an SVG and one that is too large", async () => {
		await expect(pictures.store(id, new TextEncoder().encode("hello"), db)).rejects.toThrow(/none of them/);
		await expect(pictures.store(id, new TextEncoder().encode("<svg onload=x></svg>"), db)).rejects.toThrow(/none of them/);
		const large = new Uint8Array(pictures.MAX_PICTURE_BYTES + 1);
		large.set(PNG);
		await expect(pictures.store(id, large, db)).rejects.toThrow(/larger than 5 MB/);
		expect((await accounts.get(id, db))?.pictureUrl).toBeNull();
	});

	it("serves nothing outside its folder", () => {
		expect(() => pictures.serve("..", "picture-a.png")).toThrow();
		expect(() => pictures.serve(id, "../../juno.db")).toThrow();
	});

	it("is forgotten with the account's stored mail", async () => {
		const file = fileOf((await pictures.store(id, PNG, db)).pictureUrl);
		await accounts.remove(id, db);
		expect(pictures.discard(id, db)).toBe(true);
		expect(existsSync(file)).toBe(false);
	});
});
