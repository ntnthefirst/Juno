import { beforeEach, describe, expect, it } from "vitest";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { createDrizzle, type Db } from "../db";
import { runMigrations } from "../db/migrate";
import { openDatabase } from "../db/node-sqlite-shim";
import { clients, documents } from "../db/schema";
import { query } from "./search";

const migrations = join(dirname(fileURLToPath(import.meta.url)), "..", "db", "migrations");

let db: Db;

beforeEach(() => {
	const connection = openDatabase(":memory:");
	runMigrations(connection, migrations);
	db = createDrizzle(connection);
});

describe("documents", () => {
	it("finds one kept under no client, and not one of a deleted client", async () => {
		const [gone] = db
			.insert(clients)
			.values({ name: "Gone", sortName: "gone", deletedAt: "2026-01-01T00:00:00.000Z" })
			.returning()
			.all();
		db.insert(documents).values({ title: "Lease of the workshop", bodyHtml: "" }).run();
		db.insert(documents).values({ title: "Lease of a former client", bodyHtml: "", clientId: gone!.id }).run();

		const hits = await query({ term: "lease", kinds: ["document"] }, db);
		expect(hits.map((hit) => [hit.title, hit.subtitle])).toEqual([["Lease of the workshop", null]]);
	});
});
