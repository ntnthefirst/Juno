/**
 * What a client owes: the checks, the day it becomes late in Brussels, and the
 * reminder, held to the letter because a client reads it.
 */
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createDrizzle, type Db } from "../db";
import { runMigrations } from "../db/migrate";
import { openDatabase } from "../db/node-sqlite-shim";
import { mailOutbox } from "../db/schema";
import * as amounts from "./amounts-due";
import * as clientEmails from "./client-emails";
import * as clients from "./clients";
import * as accounts from "./mail-accounts";
import { configureCredentialStore, MemoryCredentialStore } from "./mail-credentials";
import * as projectProfile from "./project-profile";
import { configureProjectStorage } from "./project-storage";
import * as projects from "./projects";
import { configureSettings, setOwner } from "./settings";

const MIGRATIONS = resolve(process.cwd(), "electron/main/db/migrations");
/** The non-breaking space nl-BE puts after the euro sign. */
const NBSP = "\u00a0";

let db: Db;
let dir: string;
let clientId: string;
let projectId: string;

beforeEach(async () => {
	const connection = openDatabase(":memory:");
	runMigrations(connection, MIGRATIONS);
	db = createDrizzle(connection);
	dir = mkdtempSync(join(tmpdir(), "juno-amounts-"));
	configureSettings(dir);
	configureProjectStorage(join(dir, "projects"));
	configureCredentialStore(new MemoryCredentialStore());
	clientId = (await clients.create({ name: "De Backer BV" }, db)).id;
	projectId = (await projects.create({ name: "Website", clientId }, db)).id;
});

afterEach(() => {
	rmSync(dir, { recursive: true, force: true });
});

function note(patch: Partial<Parameters<typeof amounts.create>[0]> = {}) {
	return amounts.create({ projectId, amountCents: 125000, dueOn: "2027-01-14", ...patch }, db);
}

describe("noting an amount", () => {
	it("keeps the row with EUR, and nothing paid", async () => {
		const row = await note({ label: "  Voorschot ", paymentLink: "https://pay.example.com/a?b=1" });
		expect(row).toMatchObject({
			label: "Voorschot",
			amountCents: 125000,
			currency: "EUR",
			paidOn: null,
			paymentLink: "https://pay.example.com/a?b=1",
			remindedAt: null,
		});
		expect(await amounts.listForProject(projectId, db)).toHaveLength(1);
	});

	it("refuses an amount that is not whole cents above zero", async () => {
		for (const amountCents of [0, -1, 10.5, Number.NaN]) {
			await expect(note({ amountCents })).rejects.toThrow("whole number of cents");
		}
	});

	it("refuses a day, a currency and a link it cannot use", async () => {
		await expect(note({ dueOn: "14/01/2027" })).rejects.toThrow("YYYY-MM-DD");
		await expect(note({ dueOn: "2027-02-30" })).rejects.toThrow("YYYY-MM-DD");
		await expect(note({ currency: "euro" })).rejects.toThrow("three letters");
		for (const paymentLink of ["http://pay.example.com", "mailto:a@example.com", "javascript:alert(1)", "nothing"]) {
			await expect(note({ paymentLink })).rejects.toThrow("https");
		}
	});

	it("needs a project with a client", async () => {
		const own = await projects.create({ name: "Own" }, db);
		await expect(note({ projectId: own.id })).rejects.toThrow("no client");
	});

	it("changes, marks paid, reopens and soft deletes", async () => {
		const row = await note();
		expect((await amounts.update(row.id, { amountCents: 500, label: null, paymentLink: "" }, db)).amountCents).toBe(500);
		const paid = await amounts.markPaid(row.id, "2027-01-20", db);
		expect(paid).toMatchObject({ paidOn: "2027-01-20", state: "paid", daysLate: 0 });
		expect(await amounts.listOpen({}, db)).toEqual([]);
		expect((await amounts.reopen(row.id, db)).paidOn).toBeNull();
		await amounts.remove(row.id, db);
		expect(await amounts.listForProject(projectId, db)).toEqual([]);
		await expect(amounts.update(row.id, { amountCents: 1 }, db)).rejects.toThrow("No amount");
	});

	it("is part of the full read of its project", async () => {
		await note();
		expect((await projectProfile.full(projectId, db))!.amountsDue).toHaveLength(1);
	});
});

describe("overdue", () => {
	it("starts the day after the due date, at midnight in Brussels", async () => {
		const row = await note({ dueOn: "2027-01-14" });
		// 23:59 and 00:00 in Brussels, winter time.
		expect((await amounts.get(row.id, db, new Date("2027-01-14T22:59:00.000Z")))!.state).toBe("open");
		const late = (await amounts.get(row.id, db, new Date("2027-01-14T23:00:00.000Z")))!;
		expect(late).toMatchObject({ state: "overdue", daysLate: 1 });
	});

	it("counts whole days over the change to summer time", async () => {
		const row = await note({ dueOn: "2027-03-27" });
		// Brussels moves to UTC+2 on 28 March 2027, so the 29th starts at 22:00 UTC.
		expect((await amounts.get(row.id, db, new Date("2027-03-28T21:59:00.000Z")))!.daysLate).toBe(1);
		expect((await amounts.get(row.id, db, new Date("2027-03-28T22:00:00.000Z")))!.daysLate).toBe(2);
	});

	it("lists what is open by due date, with the names, and can keep only the late ones", async () => {
		await note({ dueOn: "2027-02-01", label: "later" });
		await note({ dueOn: "2027-01-01", label: "earlier" });
		const at = new Date("2027-01-10T12:00:00.000Z");
		const open = await amounts.listOpen({}, db, at);
		expect(open.map((row) => row.label)).toEqual(["earlier", "later"]);
		expect(open[0]).toMatchObject({ projectName: "Website", clientName: "De Backer BV", clientId, daysLate: 9 });
		expect((await amounts.listOpen({ overdueOnly: true }, db, at)).map((row) => row.label)).toEqual(["earlier"]);

		await projects.remove(projectId, db);
		expect(await amounts.listOpen({}, db, at)).toEqual([]);
	});
});

describe("the reminder", () => {
	const amount = `€${NBSP}1.250,00 (Voorschot)`;
	const link = "https://pay.example.com/x";

	async function ready() {
		await setOwner({ firstName: "Nathan", lastName: "Peeters" });
		await clientEmails.create({ clientId, email: "klant@debacker.be" }, db);
		await accounts.create(
			{ email: "hallo@juno.test", imapHost: "imap.juno.test", smtpHost: "smtp.juno.test", password: "secret" },
			db,
		);
	}

	const friendly = `Volgens onze administratie staat er nog een bedrag van ${amount} open, met vervaldatum 14 januari 2027. Misschien is dit aan uw aandacht ontsnapt. Wilt u het even nakijken en de betaling in orde brengen?`;
	const firm = `Eerder herinnerden wij u aan het openstaande bedrag van ${amount}, met vervaldatum 14 januari 2027. Wij hebben uw betaling nog niet ontvangen. Mogen wij u vragen dit bedrag zo snel mogelijk te betalen?`;
	const final = `Ondanks onze eerdere herinneringen staat het bedrag van ${amount}, met vervaldatum 14 januari 2027, nog altijd open. Dit is onze laatste herinnering. Gelieve dit bedrag nu te betalen, of neem contact met ons op als er iets in de weg staat.`;

	for (const [tone, paragraph] of [
		["friendly", friendly],
		["firm", firm],
		["final", final],
	] as const) {
		it(`reads as the ${tone} one, with and without a payment link`, async () => {
			await ready();
			const plain = await note({ label: "Voorschot" });
			const draft = await amounts.draftReminder(plain.id, { tone }, db);
			expect(draft.subject).toBe("Herinnering: openstaand bedrag Website");
			expect(draft.bodyText).toBe(`Beste,\n\n${paragraph}\n\nMet vriendelijke groeten,\nNathan Peeters`);

			const linked = await note({ label: "Voorschot", paymentLink: link });
			const second = await amounts.draftReminder(linked.id, { tone }, db);
			expect(second.bodyText).toBe(
				`Beste,\n\n${paragraph}\n\nU kunt betalen via: ${link}\n\nMet vriendelijke groeten,\nNathan Peeters`,
			);
		});
	}

	it("makes exactly one draft, to the main address, and sends nothing", async () => {
		await ready();
		const row = await note();
		const draft = await amounts.draftReminder(row.id, { tone: "friendly" }, db);
		expect(draft).toMatchObject({ state: "draft", clientId, projectId });
		expect(draft.to.map((entry) => entry.address)).toEqual(["klant@debacker.be"]);
		const rows = db.select().from(mailOutbox).all();
		expect(rows).toHaveLength(1);
		expect(rows[0]!.state).toBe("draft");
		expect((await amounts.get(row.id, db))!.remindedAt).not.toBeNull();
	});

	it("writes the account's signature under the name, once", async () => {
		await ready();
		const [account] = await accounts.list(db);
		await accounts.update(account!.id, { signature: "Juno\nLeuven" }, db);
		const row = await note();
		const draft = await amounts.draftReminder(row.id, { tone: "friendly", actor: "agent" }, db);
		expect(draft.bodyText.endsWith("Met vriendelijke groeten,\nNathan Peeters\n\nJuno\nLeuven")).toBe(true);
		expect(draft.bodyText.match(/Leuven/g)).toHaveLength(1);

		await accounts.update(account!.id, { signature: "Nathan\nJuno" }, db);
		const second = await amounts.draftReminder(row.id, { tone: "friendly" }, db);
		expect(second.bodyText.endsWith("Met vriendelijke groeten,\nNathan\nJuno")).toBe(true);
	});

	it("refuses a client with no email address, a paid amount and an unknown tone", async () => {
		await accounts.create(
			{ email: "hallo@juno.test", imapHost: "imap.juno.test", smtpHost: "smtp.juno.test", password: "secret" },
			db,
		);
		const row = await note();
		await expect(amounts.draftReminder(row.id, { tone: "friendly" }, db)).rejects.toThrow("De Backer BV has no email address");
		expect(db.select().from(mailOutbox).all()).toHaveLength(0);
		await expect(amounts.draftReminder(row.id, { tone: "harsh" as "firm" }, db)).rejects.toThrow("A tone is one of");
		await amounts.markPaid(row.id, null, db);
		await expect(amounts.draftReminder(row.id, { tone: "friendly" }, db)).rejects.toThrow("marked paid");
	});
});
