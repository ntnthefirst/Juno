/**
 * A client read whole, and its details changed and removed in one call each.
 * Runs under Electron's Node through `npm run test`, like every service test.
 */
import { mkdirSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { beforeEach, describe, expect, it } from "vitest";
import { createDrizzle, type Db } from "../db";
import { runMigrations } from "../db/migrate";
import { openDatabase } from "../db/node-sqlite-shim";
import * as intake from "./client-intake";
import * as emails from "./client-emails";
import * as profile from "./client-profile";
import * as clients from "./clients";
import * as projectProfile from "./project-profile";
import { configureProjectStorage } from "./project-storage";
import * as projectLinks from "./project-links";
import * as projects from "./projects";

const MIGRATIONS = resolve(process.cwd(), "electron/main/db/migrations");

let db: Db;

beforeEach(() => {
	const connection = openDatabase(":memory:");
	runMigrations(connection, MIGRATIONS);
	db = createDrizzle(connection);
	const dir = mkdtempSync(join(tmpdir(), "juno-profile-"));
	mkdirSync(join(dir, "projects"), { recursive: true });
	configureProjectStorage(join(dir, "projects"));
});

async function hyge() {
	return intake.createWithContact(
		{
			name: "Hyge bv",
			emails: [{ email: "info@hyge.be" }, { email: "facturatie@hyge.be", label: "Facturatie" }],
			phones: [{ phone: "+32 470 12 34 56" }],
			addresses: [{ addressLine1: "Kerkstraat 1", postalCode: "9000", city: "Gent" }],
			links: [{ url: "hyge.be" }],
			contacts: [{ name: "Jan Peeters", role: "Zaakvoerder" }],
		},
		db,
	);
}

describe("a client in one read", () => {
	it("returns the row with every detail, its projects by name and its counts", async () => {
		const client = await hyge();
		await projects.create({ name: "Keuken", clientId: client.id, dueOn: "2026-12-01" }, db);
		await projects.create({ name: "Badkamer", clientId: client.id }, db);

		const read = (await profile.full(client.id, db))!;
		expect(read.client).toMatchObject({ id: client.id, name: "Hyge bv" });
		expect(read.emails.map((row) => [row.email, row.isPrimary])).toEqual([
			["info@hyge.be", true],
			["facturatie@hyge.be", false],
		]);
		expect(read.phones).toHaveLength(1);
		expect(read.addresses[0]).toMatchObject({ addressLine1: "Kerkstraat 1", city: "Gent", isPrimary: true });
		expect(read.links[0]).toMatchObject({ url: "https://hyge.be/", kind: "website" });
		expect(read.contacts[0]).toMatchObject({ name: "Jan Peeters", role: "Zaakvoerder" });
		expect(read.projects).toMatchObject({ total: 2, open: 2 });
		expect(read.projects.items.map((item) => item.name)).toEqual(["Keuken", "Badkamer"]);
		expect(read.counts).toEqual({ documents: 0, threads: 0 });
	});

	it("leaves out a deleted detail, and is null for a client that is deleted or was never there", async () => {
		const client = await hyge();
		const [, second] = await emails.listForClient(client.id, db);
		await emails.remove(second!.id, db);
		expect((await profile.full(client.id, db))!.emails).toHaveLength(1);

		await clients.remove(client.id, db);
		expect(await profile.full(client.id, db)).toBeNull();
		expect(await profile.full("missing", db)).toBeNull();
		await expect(profile.full("", db)).rejects.toThrow(/Name the client/);
	});
});

describe("changing a client's details in one call", () => {
	it("adds and edits across kinds in one transaction, and moves the primary flag", async () => {
		const client = await hyge();
		const before = (await profile.full(client.id, db))!;
		const after = await profile.updateDetails(
			{
				clientId: client.id,
				add: {
					emails: [{ email: "planning@hyge.be", label: "Planning", isPrimary: true }],
					contacts: [{ name: "An Claes", email: "an@hyge.be" }],
				},
				update: {
					phones: [{ id: before.phones[0]!.id, label: "Gsm" }],
					addresses: [{ id: before.addresses[0]!.id, city: "Leuven", postalCode: "3000" }],
				},
			},
			db,
		);
		expect(after.emails.map((row) => [row.email, row.isPrimary])).toEqual([
			["planning@hyge.be", true],
			["facturatie@hyge.be", false],
			["info@hyge.be", false],
		]);
		expect(after.contacts.map((row) => row.name).sort()).toEqual(["An Claes", "Jan Peeters"]);
		expect(after.phones[0]).toMatchObject({ label: "Gsm", phone: "+32 470 12 34 56" });
		expect(after.addresses[0]).toMatchObject({ city: "Leuven", postalCode: "3000", addressLine1: "Kerkstraat 1" });
	});

	it("saves nothing when one entry is wrong, and says which", async () => {
		const client = await hyge();
		await expect(
			profile.updateDetails(
				{ clientId: client.id, add: { phones: [{ phone: "+32 9 000 00 00" }], links: [{ url: "javascript:alert(1)" }] } },
				db,
			),
		).rejects.toThrow(/add\.links\[0\]: Only http and https/);
		const read = (await profile.full(client.id, db))!;
		expect(read.phones).toHaveLength(1);
		expect(read.links).toHaveLength(1);
	});

	it("refuses a row of another client, an empty edit, two primaries and a call with nothing in it", async () => {
		const client = await hyge();
		const other = await intake.createWithContact({ name: "Obet", emails: [{ email: "hallo@obet.be" }] }, db);
		const foreign = (await emails.listForClient(other.id, db))[0]!;
		const own = (await emails.listForClient(client.id, db))[0]!;

		await expect(
			profile.updateDetails({ clientId: client.id, update: { emails: [{ id: foreign.id, label: "Stolen" }] } }, db),
		).rejects.toThrow(/No email with id .* on this client/);
		expect((await emails.listForClient(other.id, db))[0]!.label).toBeNull();

		await expect(profile.updateDetails({ clientId: client.id, update: { emails: [{ id: own.id }] } }, db)).rejects.toThrow(
			/changes nothing/,
		);
		await expect(
			profile.updateDetails(
				{ clientId: client.id, add: { emails: [{ email: "a@hyge.be", isPrimary: true }, { email: "b@hyge.be", isPrimary: true }] } },
				db,
			),
		).rejects.toThrow(/Only one of the emails/);
		await expect(profile.updateDetails({ clientId: client.id }, db)).rejects.toThrow(/Nothing to change/);
		await expect(profile.updateDetails({ clientId: "missing", add: { emails: [{ email: "a@b.be" }] } }, db)).rejects.toThrow(
			/No client with id/,
		);
	});

	it("does not store a field the kind does not have", async () => {
		const client = await hyge();
		const own = (await emails.listForClient(client.id, db))[0]!;
		const sneaky = { id: own.id, label: "Kantoor", clientId: "elsewhere", deletedAt: "2026-01-01T00:00:00.000Z" };
		await profile.updateDetails({ clientId: client.id, update: { emails: [sneaky as never] } }, db);
		const row = (await emails.listForClient(client.id, db)).find((entry) => entry.id === own.id)!;
		expect(row).toMatchObject({ label: "Kantoor", clientId: client.id, deletedAt: null });
	});

	it("puts every change in words for the person who approves it, and writes nothing while doing so", async () => {
		const client = await hyge();
		const before = (await profile.full(client.id, db))!;
		const review = profile.reviewUpdate(
			{
				clientId: client.id,
				add: { emails: [{ email: "planning@hyge.be", label: "Planning" }] },
				update: { contacts: [{ id: before.contacts[0]!.id, role: null, phone: "+32 9 111 22 33", isPrimary: true }] },
			},
			db,
		);
		expect(review.summary).toBe("Change 2 details of Hyge bv");
		expect(review.preview).toContain("Change the details of Hyge bv.");
		expect(review.preview).toContain("Add:\n- Email planning@hyge.be (Planning)");
		expect(review.preview).toContain('Change:\n- Contact Jan Peeters (Zaakvoerder): role cleared, phone to "+32 9 111 22 33", made primary');
		// A rehearsal: the client is exactly as it was.
		expect(await profile.full(client.id, db)).toEqual(before);
		// And a call that could never run is refused before it is parked.
		expect(() => profile.reviewUpdate({ clientId: client.id, add: { emails: [{ email: " " }] } }, db)).toThrow(
			/add\.emails\[0\]: An email address cannot be empty/,
		);
	});
});

describe("removing a client's details in one call", () => {
	it("removes across kinds in one transaction and names each row for the approval", async () => {
		const client = await hyge();
		const before = (await profile.full(client.id, db))!;
		const input = {
			clientId: client.id,
			emailIds: [before.emails[1]!.id],
			contactIds: [before.contacts[0]!.id],
			linkIds: [before.links[0]!.id],
		};
		const review = profile.reviewRemoval(input, db);
		expect(review.summary).toBe("Remove 3 details of Hyge bv");
		expect(review.preview).toContain("Remove these 3 details from Hyge bv. Each can be restored afterwards.");
		expect(review.preview).toContain("- Email facturatie@hyge.be (Facturatie)");
		expect(review.preview).toContain("- Link https://hyge.be/");
		expect(review.preview).toContain("- Contact Jan Peeters (Zaakvoerder)");
		expect(await profile.full(client.id, db)).toEqual(before);

		const after = await profile.removeDetails(input, db);
		expect(after.emails.map((row) => row.email)).toEqual(["info@hyge.be"]);
		expect(after.contacts).toEqual([]);
		expect(after.links).toEqual([]);
		expect(after.phones).toHaveLength(1);
	});

	it("removes nothing when one id is not a row of that client", async () => {
		const client = await hyge();
		const before = (await profile.full(client.id, db))!;
		await expect(
			profile.removeDetails({ clientId: client.id, emailIds: [before.emails[0]!.id], phoneIds: ["missing"] }, db),
		).rejects.toThrow(/No phone with id "missing" on this client/);
		expect((await profile.full(client.id, db))!.emails).toHaveLength(2);
		await expect(profile.removeDetails({ clientId: client.id }, db)).rejects.toThrow(/Nothing to remove/);
	});
});

describe("a project in one read", () => {
	it("returns the row with its client, links, storage, files and counts", async () => {
		const client = await hyge();
		const project = await projects.create({ name: "Keuken", clientId: client.id }, db);
		await projectLinks.create({ projectId: project.id, label: "Ontwerp", target: "https://figma.com/file/abc" }, db);

		const read = (await projectProfile.full(project.id, db))!;
		expect(read.project).toMatchObject({ id: project.id, name: "Keuken" });
		expect(read.clientName).toBe("Hyge bv");
		expect(read.links).toMatchObject([{ label: "Ontwerp" }]);
		expect(read.storage).toMatchObject({ projectId: project.id, fileCount: 0 });
		expect(read.files).toEqual({ total: 0, items: [] });
		expect(read.counts).toEqual({ documents: 0, threads: 0, commands: 0 });
	});

	it("is null for a project that is deleted or was never there", async () => {
		const project = await projects.create({ name: "Eigen werk" }, db);
		await projects.remove(project.id, db);
		expect(await projectProfile.full(project.id, db)).toBeNull();
		expect(await projectProfile.full("missing", db)).toBeNull();
	});
});
