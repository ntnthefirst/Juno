import { existsSync, mkdtempSync, readdirSync, rmSync, utimesSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createDrizzle, type Db } from "../db";
import { runMigrations } from "../db/migrate";
import { openDatabase } from "../db/node-sqlite-shim";
import { LOCAL_OWNER_ID } from "../db/columns";
import { clientEmails, clients, mailAccounts, mailFolders, mailMessages, mailThreads } from "../db/schema";
import type { RasterJob } from "./agent-pictures";
import * as logos from "./sender-logos";
import { configureSettings } from "./settings";

const migrations = join(dirname(fileURLToPath(import.meta.url)), "..", "db", "migrations");
const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3]);
const ICO = Buffer.from([0, 0, 1, 0, 1, 0, 16, 16]);

let folder: string;
let asked: string[];
let locked: boolean;
let jobs: RasterJob[];
let answers: Record<string, { body: Buffer | string; type?: string }>;
let db: Db;

beforeEach(() => {
	folder = mkdtempSync(join(tmpdir(), "juno-logos-"));
	configureSettings(folder);
	const connection = openDatabase(":memory:");
	runMigrations(connection, migrations);
	db = createDrizzle(connection);
	asked = [];
	jobs = [];
	locked = false;
	answers = {};
	logos.configureSenderLogos({
		directory: join(folder, "sender-logos"),
		isPaused: () => locked,
		rasterise: async (given) => {
			jobs.push(...given);
			return [{ totalPages: null, pictures: [{ mimeType: "image/png", data: PNG, width: 16, height: 16, page: null }] }];
		},
		resolve: async () => [{ address: "93.184.216.34" }],
		fetcher: async (url) => {
			const address = new URL(String(url)).href;
			asked.push(address);
			const found = answers[address];
			return found
				? new Response(new Uint8Array(Buffer.from(found.body)), { status: 200 })
				: new Response(null, { status: 404 });
		},
	});
});

afterEach(() => {
	logos.configureSenderLogos(null);
	configureSettings(null);
	rmSync(folder, { recursive: true, force: true });
});

function mailFrom(address: string): void {
	const account = db
		.insert(mailAccounts)
		.values({
			label: "Sam",
			displayName: "Sam",
			email: "sam@example.com",
			imapHost: "imap.example.com",
			imapPort: 993,
			smtpHost: "smtp.example.com",
			smtpPort: 465,
			username: "sam@example.com",
			credentialKey: "k",
		})
		.returning()
		.get();
	const folder = db
		.insert(mailFolders)
		.values({ accountId: account.id, path: `INBOX-${address}`, name: "Inbox" })
		.returning()
		.get();
	const thread = db
		.insert(mailThreads)
		.values({
			accountId: account.id,
			subject: "Hi",
			subjectNorm: "hi",
			firstMessageAt: "2027-01-01T00:00:00.000Z",
			lastMessageAt: "2027-01-01T00:00:00.000Z",
		})
		.returning()
		.get();
	db.insert(mailMessages)
		.values({
			accountId: account.id,
			threadId: thread.id,
			folderId: folder.id,
			uid: 1,
			internalDate: "2027-01-01T00:00:00.000Z",
			fromAddress: address,
		})
		.run();
}

async function ask(address = "news@mail.acme.be") {
	await logos.forAddresses([address], db);
	await logos.idle();
	return logos.forAddresses([address], db);
}

describe("sender logos", () => {
	beforeEach(() => mailFrom("news@mail.acme.be"));

	it("asks nothing while the setting is off, which is how it starts", async () => {
		expect(await ask()).toEqual({});
		expect(asked).toEqual([]);
		expect((await logos.settings()).enabled).toBe(false);
	});

	it("asks the company domain once and then serves what it saved", async () => {
		await logos.setEnabled(true);
		answers["https://acme.be/favicon.ico"] = { body: ICO };
		const found = await ask();
		expect(found["news@mail.acme.be"]).toMatch(/^app:\/\/asset\/logo\/acme\.be\.png\?v=\d+$/);
		expect(asked).toEqual(["https://acme.be/favicon.ico"]);
		expect(jobs[0]).toMatchObject({ kind: "image", mediaType: "image/x-icon" });
		expect(logos.serve("acme.be.png").mimeType).toBe("image/png");
		expect(() => logos.serve("../settings.png")).toThrow();
		expect((await logos.clear()).saved).toBe(0);
		expect(existsSync(join(folder, "sender-logos"))).toBe(false);
	});

	it("reads the home page's icon link when there is no favicon, on that host only", async () => {
		await logos.setEnabled(true);
		answers["https://acme.be/"] = {
			body: '<link rel="icon" href="https://tracker.example.net/i.png"><link rel="shortcut icon" href="/img/i.png?u=1">',
		};
		answers["https://acme.be/img/i.png"] = { body: PNG };
		expect(Object.keys(await ask())).toHaveLength(1);
		expect(asked).toEqual(["https://acme.be/favicon.ico", "https://acme.be/", "https://acme.be/img/i.png"]);
	});

	it("remembers that there was none for a week", async () => {
		await logos.setEnabled(true);
		expect(await ask()).toEqual({});
		const count = asked.length;
		expect(await ask()).toEqual({});
		expect(asked).toHaveLength(count);
		const eightDaysAgo = new Date(Date.now() - 8 * 24 * 60 * 60 * 1000);
		utimesSync(join(folder, "sender-logos", "acme.be.none"), eightDaysAgo, eightDaysAgo);
		await ask();
		expect(asked.length).toBeGreaterThan(count);
	});

	it("refuses what is not a raster picture or is too large", async () => {
		await logos.setEnabled(true);
		answers["https://acme.be/favicon.ico"] = { body: '<svg xmlns="http://www.w3.org/2000/svg"/>' };
		answers["https://acme.be/"] = { body: '<link rel="icon" href="/big.png">' };
		answers["https://acme.be/big.png"] = { body: Buffer.concat([PNG, Buffer.alloc(200_001)]) };
		expect(await ask()).toEqual({});
		expect(jobs).toEqual([]);
		expect(readdirSync(join(folder, "sender-logos"))).toEqual(["acme.be.none"]);
	});

	it("asks nothing while locked, for a private provider, or for an address no mail came from", async () => {
		await logos.setEnabled(true);
		locked = true;
		await ask();
		locked = false;
		mailFrom("jan@gmail.com");
		await ask("jan@gmail.com");
		await ask("someone@never-mailed.be");
		expect(asked).toEqual([]);
	});

	it("gives a client its own domain", async () => {
		await logos.setEnabled(true);
		const client = db.insert(clients).values({ ownerId: LOCAL_OWNER_ID, name: "Acme", sortName: "acme" }).returning().get();
		db.insert(clientEmails).values({ clientId: client.id, email: "info@acme.be", isPrimary: true }).run();
		answers["https://acme.be/favicon.ico"] = { body: ICO };
		await logos.forClients([client.id], db);
		await logos.idle();
		expect(Object.keys(await logos.forClients([client.id], db))).toEqual([client.id]);
	});
});
