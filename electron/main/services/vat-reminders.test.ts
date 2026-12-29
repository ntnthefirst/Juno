import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createDrizzle, type Db } from "../db";
import { runMigrations } from "../db/migrate";
import { openDatabase } from "../db/node-sqlite-shim";
import * as reminders from "./reminders";
import { ensureRemindersSeeded } from "./reminders-derive";
import { configureSettings } from "./settings";
import { ensureVatReminder, setVatReturns } from "./vat-reminders";

const MIGRATIONS = resolve(process.cwd(), "electron/main/db/migrations");
const TODAY = "2026-12-29";

let db: Db;
let dir: string;

beforeEach(() => {
	const connection = openDatabase(":memory:");
	runMigrations(connection, MIGRATIONS);
	db = createDrizzle(connection);
	dir = mkdtempSync(join(tmpdir(), "juno-vat-"));
	configureSettings(dir);
});

afterEach(() => {
	rmSync(dir, { recursive: true, force: true });
});

const all = () => reminders.list({ includeDone: true }, db, TODAY);
const titles = async () => (await all()).map((row) => row.title);

describe("ensureVatReminder", () => {
	it("makes nothing while the setting is off", async () => {
		await ensureVatReminder(db, TODAY);
		expect(await all()).toEqual([]);
	});

	it("makes one, and not a second on the next launch", async () => {
		await setVatReturns({ scheme: "be-quarterly" }, db, TODAY);
		await ensureVatReminder(db, TODAY);
		await ensureVatReminder(db, TODAY);
		const rows = await all();
		expect(rows.map((row) => [row.title, row.dueOn, row.leadDays])).toEqual([["VAT return, Q4 2026", "2027-01-25", 7]]);
	});

	it("makes the next one when it is ticked off", async () => {
		await setVatReturns({ scheme: "be-quarterly" }, db, TODAY);
		const [first] = await all();
		await reminders.complete(first!.id, {}, db, TODAY);
		await ensureVatReminder(db, TODAY);
		expect(await titles()).toEqual(["VAT return, Q4 2026", "VAT return, Q1 2027"]);
	});

	it("makes the next one once the date passes, and keeps the one still owed", async () => {
		await setVatReturns({ scheme: "be-monthly" }, db, TODAY);
		await ensureVatReminder(db, "2027-01-21");
		expect(await titles()).toEqual(["VAT return, December 2026", "VAT return, January 2027"]);
	});

	it("does not bring back one the person deleted", async () => {
		await setVatReturns({ scheme: "nl-quarterly" }, db, TODAY);
		const [first] = await all();
		await reminders.remove(first!.id, db, TODAY);
		await ensureVatReminder(db, TODAY);
		expect(await titles()).toEqual(["VAT return, Q1 2027"]);
	});

	it("follows a change of scheme and of days without a second reminder", async () => {
		await setVatReturns({ scheme: "be-quarterly" }, db, TODAY);
		await setVatReturns({ scheme: "nl-quarterly", remindDays: 14 }, db, TODAY);
		expect((await all()).map((row) => [row.dueOn, row.leadDays])).toEqual([["2027-01-31", 14]]);
		await setVatReturns({ scheme: "be-monthly" }, db, TODAY);
		expect(await titles()).toEqual(["VAT return, December 2026"]);
	});

	it("takes its own open one back when switched off, and keeps what was done", async () => {
		await reminders.create({ title: "Mine", dueOn: "2027-01-02" }, db, TODAY);
		await setVatReturns({ scheme: "be-quarterly" }, db, TODAY);
		const vat = (await all()).find((row) => row.title.startsWith("VAT"))!;
		await reminders.complete(vat.id, {}, db, TODAY);
		await setVatReturns({ scheme: "off" }, db, TODAY);
		expect(await titles()).toEqual(["Mine", "VAT return, Q4 2026"]);
		await setVatReturns({ scheme: "be-quarterly" }, db, TODAY);
		expect(await titles()).toEqual(["Mine", "VAT return, Q4 2026", "VAT return, Q1 2027"]);
	});

	it("sets the seeded VAT reminder aside while a scheme is chosen, and brings it back", async () => {
		await ensureRemindersSeeded(db, TODAY);
		const seeded = "VAT return (btw-aangifte)";
		expect(await titles()).toContain(seeded);
		await setVatReturns({ scheme: "be-quarterly" }, db, TODAY);
		expect((await titles()).filter((title) => title.startsWith("VAT return"))).toEqual(["VAT return, Q4 2026"]);
		await setVatReturns({ scheme: "off" }, db, "2027-06-01");
		const back = (await reminders.list({ includeDone: true }, db, "2027-06-01")).filter((row) => row.title === seeded);
		expect(back).toHaveLength(1);
		expect(back[0]!.dueOn >= "2027-06-01").toBe(true);
	});

	it("leaves a seeded VAT reminder the person deleted as it is", async () => {
		await ensureRemindersSeeded(db, TODAY);
		const seeded = (await all()).find((row) => row.title === "VAT return (btw-aangifte)")!;
		await reminders.remove(seeded.id, db);
		await setVatReturns({ scheme: "be-quarterly" }, db, TODAY);
		await setVatReturns({ scheme: "off" }, db, TODAY);
		expect((await titles()).includes("VAT return (btw-aangifte)")).toBe(false);
	});

	it("refuses days outside 1 to 30", async () => {
		await expect(setVatReturns({ remindDays: 31 }, db, TODAY)).rejects.toThrow(/1 to 30/);
	});
});
