import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { createDrizzle } from "../db";
import { runMigrations } from "../db/migrate";
import { openDatabase } from "../db/node-sqlite-shim";
import * as clients from "./clients";
import * as projects from "./projects";
import * as time from "./time-entries";
import { exportCsv } from "./time-export";

const MIGRATIONS = resolve(process.cwd(), "electron/main/db/migrations");

describe("hours as CSV", () => {
	it("writes one row per finished entry of the period, quoted and in UTC", async () => {
		const connection = openDatabase(":memory:");
		runMigrations(connection, MIGRATIONS);
		const db = createDrizzle(connection);
		const client = await clients.create({ name: "Obet" }, db);
		const kitchen = await projects.create({ name: "Kitchen", clientId: client.id }, db);
		const own = await projects.create({ name: "Own" }, db);

		await time.create(
			{ projectId: kitchen.id, durationMinutes: 90, startedAt: "2026-01-31T23:30:00.000Z", note: 'Said "yes"; then\nleft' },
			db,
		);
		await time.create({ projectId: own.id, durationMinutes: 5, startedAt: "2026-02-02T08:00:00.000Z", note: "=1+1" }, db);
		await time.create({ projectId: own.id, durationMinutes: 5, startedAt: "2026-03-02T08:00:00.000Z" }, db);
		const removed = await time.create({ projectId: own.id, durationMinutes: 7, startedAt: "2026-02-03T08:00:00.000Z" }, db);
		await time.remove(removed.id, db);
		await time.start(own.id, "running", db);

		// 23:30 UTC on 31 January is February in Belgium.
		const text = exportCsv({ from: "2026-02-01", to: "2026-02-28" }, db);
		expect(text).toBe(
			"\uFEFFstart;end;minutes;client;project;note\r\n" +
				'2026-01-31T23:30:00.000Z;2026-02-01T01:00:00.000Z;90;Obet;Kitchen;"Said ""yes""; then\nleft"\r\n' +
				"2026-02-02T08:00:00.000Z;2026-02-02T08:05:00.000Z;5;;Own;'=1+1\r\n",
		);
		const forClient = exportCsv({ from: "2026-01-01", to: "2026-12-31", clientId: client.id }, db);
		expect(forClient.trim().split("\r\n")).toHaveLength(2);
		const forProject = exportCsv({ from: "2026-01-01", to: "2026-12-31", projectId: own.id }, db);
		expect(forProject.trim().split("\r\n")).toHaveLength(3);
		expect(() => exportCsv({ from: "", to: "" }, db)).toThrow(/YYYY-MM-DD/);
	});
});
