/**
 * Grants: one yes that covers more than one request (decision 96).
 *
 * The real outbox, the real recipient lookup and a real database sit under
 * these, because the point is what a grant lets through and what it does not.
 * Only the clock and the mail transport are fakes.
 */
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { grantRefusal } from "../../shared/agent-grants";
import type { AgentGrantLimit, AgentPermissionKind } from "../../shared/types";
import { createDrizzle, type Db } from "../db";
import { runMigrations } from "../db/migrate";
import { openDatabase } from "../db/node-sqlite-shim";
import { mailFolders } from "../db/schema";
import * as actions from "./agent-actions";
import { resolveLimit } from "./agent-grant-limits";
import * as audit from "./agent-audit";
import * as grants from "./agent-grants";
import * as permissions from "./agent-permissions";
import * as clientEmails from "./client-emails";
import * as clientsService from "./clients";
import * as accounts from "./mail-accounts";
import { configureCredentialStore, MemoryCredentialStore } from "./mail-credentials";
import * as outbox from "./mail-outbox";
import { configureMailTransport } from "./mail-transport";
import { configureSettings } from "./settings";

const MIGRATIONS = resolve(process.cwd(), "electron/main/db/migrations");

let db: Db;
let dir: string;
let accountId: string;
let noir: string;
let jansen: string;
let executed: { tool: string; args: Record<string, unknown> }[];
let now: number;

beforeEach(async () => {
	const connection = openDatabase(":memory:");
	runMigrations(connection, MIGRATIONS);
	db = createDrizzle(connection);
	dir = mkdtempSync(join(tmpdir(), "juno-grants-"));
	configureSettings(dir);
	configureCredentialStore(new MemoryCredentialStore());
	configureMailTransport(
		{
			async verify() {
				return;
			},
			async send(_connection, message) {
				return { raw: Buffer.from("raw"), accepted: message.to.map((a) => a.address), rejected: [] };
			},
		},
		async () => undefined,
	);

	const account = await accounts.create(
		{ email: "hallo@juno.test", imapHost: "imap.juno.test", smtpHost: "smtp.juno.test", password: "secret" },
		db,
	);
	accountId = account.id;
	db.insert(mailFolders).values({ accountId, path: "Sent", name: "Sent", specialUse: "sent", syncEnabled: false }).run();

	noir = (await clientsService.create({ name: "Noir koffiebar" }, db)).id;
	jansen = (await clientsService.create({ name: "Jansen Dakwerken" }, db)).id;
	await clientEmails.create({ clientId: noir, email: "info@noir.be" }, db);
	await clientEmails.create({ clientId: noir, email: "eva@noir.be" }, db);
	await clientEmails.create({ clientId: jansen, email: "info@jansen.be" }, db);

	executed = [];
	actions.resetForTests();
	grants.resetForTests();
	now = Date.parse("2026-12-09T09:00:00.000Z");
	grants.setClockForTests(() => now);
	actions.configureAgentActions(async (tool, args) => {
		executed.push({ tool, args });
		if (tool === "mail.send") return outbox.requestSend(String(args.id), db);
		if (args.fail === true) throw new Error("The server said no.");
		return { id: `done-${executed.length}` };
	});
	grants.configureAgentGrants({
		resolveLimit: (tool, args) => resolveLimit(tool, args, db),
		connectionName: (id) => (id === "c1" ? "Test client" : null),
		db,
	});
});

afterEach(() => {
	actions.resetForTests();
	grants.resetForTests();
	rmSync(dir, { recursive: true, force: true });
});

async function draft(to: string[], subject = "Offerte"): Promise<string> {
	const made = await outbox.createDraft(
		{ accountId, to: to.map((address) => ({ name: null, address })), subject, bodyText: "Hallo." },
		db,
	);
	return made.id;
}

/** Parks a send the way the host does, from one client. */
async function askToSend(to: string[], connectionId: string | null = "c1", subject = "Offerte") {
	const id = await draft(to, subject);
	return actions.request(
		{ toolName: "mail.send", args: { id }, summary: `Send "${subject}"`, source: "mcp", connectionId },
		db,
	);
}

async function covering(
	to: string[],
	overrides: { connectionId?: string | null; source?: "mcp" | "automation" } = {},
): Promise<string | null> {
	const id = await draft(to);
	return permissions.grantCovering({
		name: "mail.send",
		args: { id },
		source: overrides.source ?? "mcp",
		connectionId: overrides.connectionId === undefined ? "c1" : overrides.connectionId,
	});
}

describe("what a yes covers, in words", () => {
	it("offers three choices for a send, with the sentence for each", async () => {
		const parked = await askToSend(["info@noir.be"]);
		const offered = await actions.describeGrantOptions(parked.id, {}, db);

		expect(offered.reason).toBeNull();
		expect(offered.options.map((option) => option.label)).toEqual([
			"This one only",
			"This and the rest of the batch",
			"Anything like it in this conversation",
		]);
		expect(offered.options[1]).toMatchObject({
			scope: "batch",
			detail: "Up to 20 sends to clients of Noir koffiebar for 30 minutes",
			sentence:
				"Approve sends this and up to 19 more to clients of Noir koffiebar for the next 30 minutes. Each one is in the log and in Sent.",
		});
		expect(offered.options[2]?.sentence).toBe(
			"Approve sends this and up to 19 more like it from this agent to clients of Noir koffiebar for the next 30 minutes. Each one is in the log and in Sent.",
		);
		expect(offered).toMatchObject({ defaultCeiling: 20, defaultMinutes: 30, maxCeiling: 100, maxMinutes: 240 });
	});

	it("words the count and the time a person picked, held to the bounds", async () => {
		const parked = await askToSend(["info@noir.be"]);
		const picked = await actions.describeGrantOptions(parked.id, { ceiling: 5, minutes: 90 }, db);
		expect(picked.options[1]).toMatchObject({
			detail: "Up to 5 sends to clients of Noir koffiebar for 1 hour 30 minutes",
			sentence:
				"Approve sends this and up to 4 more to clients of Noir koffiebar for the next 1 hour 30 minutes. Each one is in the log and in Sent.",
		});
		const held = await actions.describeGrantOptions(parked.id, { ceiling: 500, minutes: 9999 }, db);
		expect(held.options[1]?.detail).toBe("Up to 100 sends to clients of Noir koffiebar for 4 hours");
	});

	it("falls back to the exact addresses when someone belongs to no client", async () => {
		const parked = await askToSend(["info@noir.be", "stranger@example.be"]);
		const offered = await actions.describeGrantOptions(parked.id, {}, db);

		expect(offered.options[1]?.detail).toBe("Up to 20 sends to info@noir.be and stranger@example.be for 30 minutes");
	});

	it("names both clients when the recipients belong to two", async () => {
		const parked = await askToSend(["info@noir.be", "info@jansen.be"]);
		const offered = await actions.describeGrantOptions(parked.id, {}, db);

		expect(offered.options[1]?.detail).toMatch(/^Up to 20 sends to clients of (Noir koffiebar and Jansen Dakwerken|Jansen Dakwerken and Noir koffiebar) for 30 minutes$/);
	});

	it("offers only this one for a kind that is never granted, and says why", async () => {
		const cases: [string, string][] = [
			["mail.rules.create", "A mailbox rule is always approved one at a time."],
			["calendar.subscriptions.create", "A calendar subscription is always approved one at a time."],
			["mail.file.delete", "A delete is always approved one at a time."],
			["mail.file.empty_folder", "A delete is always approved one at a time."],
			["clients.delete", "A delete is always approved one at a time."],
		];
		for (const [tool, reason] of cases) {
			const parked = await actions.request({ toolName: tool, args: {}, summary: tool, source: "mcp", connectionId: "c1" }, db);
			const offered = await actions.describeGrantOptions(parked.id, {}, db);
			expect(offered.options.map((option) => option.scope), tool).toEqual(["one"]);
			expect(offered.reason, tool).toBe(reason);
		}
	});

	it("says a signature is approved one at a time", () => {
		expect(grantRefusal("documents.sign", "send")).toBe("sign");
		expect(grantRefusal("documents.sign_many", "send")).toBe("sign");
		expect(grantRefusal("documents.suggest_signature", "send")).toBe("sign");
	});

	it("offers only this one for a request an automation made", async () => {
		const id = await draft(["info@noir.be"]);
		const parked = await actions.request(
			{ toolName: "mail.send", args: { id }, summary: "Send", source: "automation", connectionId: "c1" },
			db,
		);
		const offered = await actions.describeGrantOptions(parked.id, {}, db);
		expect(offered.options.map((option) => option.scope)).toEqual(["one"]);
		expect(offered.reason).toBe("Anything an automation runs is always approved one at a time.");
	});

	it("offers only this one when nothing narrower than everything can be named", async () => {
		const parked = await actions.request(
			{ toolName: "mail.file.archive", args: { thread_ids: ["no-such-thread"] }, summary: "Archive", source: "mcp", connectionId: "c1" },
			db,
		);
		const offered = await actions.describeGrantOptions(parked.id, {}, db);
		expect(offered.options).toHaveLength(1);
		expect(offered.reason).toMatch(/Nothing narrower/);
	});

	it("offers only this one when the request has no connected client", async () => {
		const parked = await askToSend(["info@noir.be"], null);
		const offered = await actions.describeGrantOptions(parked.id, {}, db);
		expect(offered.options).toHaveLength(1);
		expect(offered.reason).toMatch(/no connected client/);
	});
});

describe("approving with a grant", () => {
	it("runs this request and the others already waiting that it covers, and no others", async () => {
		const first = await askToSend(["info@noir.be"], "c1", "Een");
		const second = await askToSend(["eva@noir.be"], "c1", "Twee");
		const outside = await askToSend(["info@jansen.be"], "c1", "Drie");
		const otherClient = await askToSend(["info@noir.be"], "c2", "Vier");

		const done = await actions.approveWith(first.id, { scope: "batch" }, db);

		expect(done.state).toBe("executed");
		expect(done.grantId).not.toBeNull();
		expect((await actions.get(second.id, db))?.state).toBe("executed");
		expect((await actions.get(second.id, db))?.grantId).toBe(done.grantId);
		expect((await actions.get(outside.id, db))?.state).toBe("pending");
		expect((await actions.get(otherClient.id, db))?.state).toBe("pending");

		const [live] = grants.list();
		expect(live).toMatchObject({
			id: done.grantId,
			row: "send",
			scope: "batch",
			toolName: "mail.send",
			used: 2,
			ceiling: 20,
			clientName: "Test client",
			endsIf: "Ends if Juno locks or quits, or the agent disconnects",
			limitText: "Up to 20 sends to clients of Noir koffiebar for 30 minutes",
			actionIds: [first.id, second.id],
		});
		expect(live?.expiresAt).toBe("2026-12-09T09:30:00.000Z");
	});

	it("writes an audit row for each action that names the grant it ran under", async () => {
		const first = await askToSend(["info@noir.be"], "c1", "Een");
		const second = await askToSend(["eva@noir.be"], "c1", "Twee");
		const done = await actions.approveWith(first.id, { scope: "conversation" }, db);

		const rows = (await audit.list({ toolName: "mail.send" }, db)).filter((row) => row.result === "ok");
		expect(rows.map((row) => row.actionId).sort()).toEqual([first.id, second.id].sort());
		expect(rows.every((row) => row.grantId === done.grantId)).toBe(true);
		// Making the grant is in the log too.
		const made = (await audit.list({ toolName: "agent.grant" }, db)).find((row) => row.grantId === done.grantId);
		expect(made?.actor).toBe("user");
	});

	it("lands a mail sent this way in the queue like any other", async () => {
		const first = await askToSend(["info@noir.be"]);
		await actions.approveWith(first.id, { scope: "batch" }, db);
		const sent = (await outbox.get(String((first.args as { id: string }).id), db))!;
		expect(sent.state).toBe("queued");
	});

	it("is today's behaviour for this one only", async () => {
		const first = await askToSend(["info@noir.be"], "c1", "Een");
		const second = await askToSend(["eva@noir.be"], "c1", "Twee");
		const done = await actions.approveWith(first.id, { scope: "one" }, db);

		expect(done.grantId).toBeNull();
		expect(grants.list()).toEqual([]);
		expect((await actions.get(second.id, db))?.state).toBe("pending");
	});

	it("takes the ceiling and the time the person set, within bounds", async () => {
		const first = await askToSend(["info@noir.be"]);
		await actions.approveWith(first.id, { scope: "batch", ceiling: 500, minutes: 5 }, db);
		const [live] = grants.list();
		expect(live?.ceiling).toBe(100);
		expect(live?.limitText).toBe("Up to 100 sends to clients of Noir koffiebar for 5 minutes");
		expect(live?.expiresAt).toBe("2026-12-09T09:05:00.000Z");
	});

	it("stops the sweep at the ceiling and leaves the rest parked", async () => {
		const requests = [];
		for (const n of [1, 2, 3, 4]) requests.push(await askToSend(["info@noir.be"], "c1", `Mail ${n}`));
		await actions.approveWith(requests[0]!.id, { scope: "batch", ceiling: 2 }, db);

		expect((await actions.get(requests[0]!.id, db))?.state).toBe("executed");
		expect((await actions.get(requests[1]!.id, db))?.state).toBe("executed");
		expect((await actions.get(requests[2]!.id, db))?.state).toBe("pending");
		expect((await actions.get(requests[3]!.id, db))?.state).toBe("pending");
		expect(grants.list()).toEqual([]);
	});

	it("counts a failed run against the ceiling", async () => {
		const parked = await actions.request(
			{ toolName: "mail.file.archive", args: { thread_ids: ["t"], fail: true }, summary: "x", source: "mcp", connectionId: "c1" },
			db,
		);
		// A filing needs a mailbox to be limited to, so give the resolver one.
		grants.configureAgentGrants({
			resolveLimit: async () => ({ kind: "account", accountIds: [accountId], names: ["hallo@juno.test"] }),
			db,
		});
		await expect(actions.approveWith(parked.id, { scope: "batch", ceiling: 3 }, db)).rejects.toThrow(/server said no/);
		expect(grants.list()[0]?.used).toBe(1);
		expect((await actions.get(parked.id, db))?.state).toBe("failed");
	});

	it("refuses the never-list when a person presses a wider button, and runs nothing", async () => {
		for (const tool of ["mail.rules.create", "calendar.subscriptions.update", "mail.file.delete", "clients.delete"]) {
			const parked = await actions.request({ toolName: tool, args: {}, summary: tool, source: "mcp", connectionId: "c1" }, db);
			await expect(actions.approveWith(parked.id, { scope: "conversation" }, db), tool).rejects.toThrow(/always approved one at a time/);
			expect((await actions.get(parked.id, db))?.state, tool).toBe("pending");
		}
		expect(executed).toEqual([]);
		expect(grants.list()).toEqual([]);
	});

	it("refuses a grant on a request an automation made", async () => {
		const id = await draft(["info@noir.be"]);
		const parked = await actions.request(
			{ toolName: "mail.send", args: { id }, summary: "Send", source: "automation", connectionId: "c1" },
			db,
		);
		await expect(actions.approveWith(parked.id, { scope: "batch" }, db)).rejects.toThrow(/automation/);
		expect(executed).toEqual([]);
	});
});

describe("a call that arrives under a live grant", () => {
	async function granted(scope: "batch" | "conversation" = "batch", options = {}): Promise<string> {
		const first = await askToSend(["info@noir.be"]);
		const done = await actions.approveWith(first.id, { scope, ...options }, db);
		return done.grantId!;
	}

	it("covers the same client from the same connection and takes a place", async () => {
		const grantId = await granted();
		expect(await covering(["eva@noir.be"])).toBe(grantId);
		expect(grants.get(grantId)?.used).toBe(2);
	});

	it("does not cover another client, another connection or a stranger's address", async () => {
		await granted();
		expect(await covering(["info@jansen.be"])).toBeNull();
		expect(await covering(["info@noir.be", "info@jansen.be"])).toBeNull();
		expect(await covering(["info@noir.be"], { connectionId: "c2" })).toBeNull();
		expect(await covering(["info@noir.be"], { connectionId: null })).toBeNull();
		expect(await covering(["stranger@example.be"])).toBeNull();
	});

	it("is never honoured for an automation's call", async () => {
		await granted("conversation");
		expect(await covering(["info@noir.be"], { source: "automation" })).toBeNull();
	});

	it("is never honoured for a tool on the never-list, even inside the same row and client", async () => {
		await granted("conversation");
		for (const name of [
			"mail.rules.create",
			"calendar.subscriptions.create",
			"mail.file.delete",
			"clients.delete",
			"documents.suggest_signature",
		]) {
			const covered = await permissions.grantCovering({ name, args: {}, source: "mcp", connectionId: "c1" });
			expect(covered, name).toBeNull();
		}
	});

	it("covers only the same tool for a batch, and the whole row for a conversation", async () => {
		const account: AgentGrantLimit = { kind: "account", accountIds: [accountId], names: ["hallo@juno.test"] };
		grants.configureAgentGrants({ resolveLimit: async () => account, db });
		const archive = await actions.request(
			{ toolName: "mail.file.archive", args: {}, summary: "Archive", source: "mcp", connectionId: "c1" },
			db,
		);
		await actions.approveWith(archive.id, { scope: "batch" }, db);
		const same = await permissions.grantCovering({ name: "mail.file.archive", args: {}, source: "mcp", connectionId: "c1" });
		const other = await permissions.grantCovering({ name: "mail.file.junk", args: {}, source: "mcp", connectionId: "c1" });
		expect(same).not.toBeNull();
		expect(other).toBeNull();

		grants.resetForTests();
		grants.configureAgentGrants({ resolveLimit: async () => account, db });
		const again = await actions.request(
			{ toolName: "mail.file.archive", args: {}, summary: "Archive", source: "mcp", connectionId: "c1" },
			db,
		);
		await actions.approveWith(again.id, { scope: "conversation" }, db);
		expect(
			await permissions.grantCovering({ name: "mail.file.junk", args: {}, source: "mcp", connectionId: "c1" }),
		).not.toBeNull();
	});

	it("never changes what an Off row does", async () => {
		// The gate refuses before the grant is asked: covered by the host test, here
		// the level is what decides, so a grant has no say over a level.
		await granted();
		await permissions.setPermissions({ send: "off" });
		await expect(permissions.gate({ name: "mail.send", readOnly: false, source: "mcp" })).rejects.toThrow(/turned off/);
	});
});

describe("how a grant ends", () => {
	async function live(): Promise<string> {
		const first = await askToSend(["info@noir.be"]);
		return (await actions.approveWith(first.id, { scope: "conversation", ceiling: 3, minutes: 30 }, db)).grantId!;
	}

	it("ends when the count is used up, and the next call parks", async () => {
		await live();
		expect(await covering(["info@noir.be"])).not.toBeNull();
		expect(await covering(["info@noir.be"])).not.toBeNull();
		expect(grants.list()).toEqual([]);
		expect(await covering(["info@noir.be"])).toBeNull();
	});

	it("ends after the time, with nothing left to read it from", async () => {
		const id = await live();
		now += 29 * 60_000;
		expect(grants.get(id)).not.toBeNull();
		now += 2 * 60_000;
		expect(grants.get(id)).toBeNull();
		expect(await covering(["info@noir.be"])).toBeNull();
	});

	it("ends when Juno locks", async () => {
		await live();
		expect(grants.endAll("locked")).toBe(1);
		expect(grants.list()).toEqual([]);
		expect(await covering(["info@noir.be"])).toBeNull();
	});

	it("ends when Juno quits", async () => {
		await live();
		grants.endAll("quit");
		expect(grants.list()).toEqual([]);
	});

	it("ends when its client disconnects, and only that client's", async () => {
		const mine = await live();
		const other = await askToSend(["info@jansen.be"], "c2");
		const theirs = (await actions.approveWith(other.id, { scope: "batch" }, db)).grantId!;

		grants.endWithoutConnection(new Set(["c2"]));

		expect(grants.get(mine)).toBeNull();
		expect(grants.get(theirs)).not.toBeNull();
		grants.endForConnection("c2");
		expect(grants.list()).toEqual([]);
	});

	it("ends when the owner ends it, and says so if it already ended", async () => {
		const id = await live();
		expect(grants.end(id).id).toBe(id);
		expect(grants.list()).toEqual([]);
		expect(() => grants.end(id)).toThrow(/already ended/);
		expect(await covering(["info@noir.be"])).toBeNull();
	});

	it("is gone after a restart, because nothing of it is stored", async () => {
		await live();
		grants.resetForTests();
		expect(grants.list()).toEqual([]);
	});

	it("tells the window each time the list changes, and puts the end in the log", async () => {
		let changes = 0;
		grants.onChange(() => {
			changes += 1;
		});
		const id = await live();
		const afterMake = changes;
		expect(afterMake).toBeGreaterThan(0);
		grants.end(id);
		expect(changes).toBeGreaterThan(afterMake);
		const ended = (await audit.list({ toolName: "agent.grant" }, db)).find((row) => row.summary.startsWith("Grant ended"));
		expect(ended?.summary).toContain("ended by you");
		expect(ended?.grantId).toBe(id);
	});
});

describe("what a call is limited to", () => {
	it("reads the clients a mail goes to, and the addresses when one has no client", async () => {
		const clientsId = await draft(["info@noir.be", "eva@noir.be"]);
		expect(await resolveLimit("mail.send", { id: clientsId }, db)).toEqual({
			kind: "clients",
			clientIds: [noir],
			names: ["Noir koffiebar"],
		});
		const strangerId = await draft(["info@noir.be", "x@example.be"]);
		expect(await resolveLimit("mail.send", { id: strangerId }, db)).toEqual({
			kind: "recipients",
			addresses: ["info@noir.be", "x@example.be"],
		});
	});

	it("has no limit for a draft that is not there or a tool it does not know", async () => {
		expect(await resolveLimit("mail.send", { id: "nope" }, db)).toBeNull();
		expect(await resolveLimit("clients.update", { id: "x" }, db)).toBeNull();
	});

	it("never matches a kind of limit against another", () => {
		const clients: AgentGrantLimit = { kind: "clients", clientIds: ["a"], names: ["A"] };
		const recipients: AgentGrantLimit = { kind: "recipients", addresses: ["a@x.be"] };
		const account: AgentGrantLimit = { kind: "account", accountIds: ["m"], names: ["m"] };
		expect(grants.covers(clients, recipients)).toBe(false);
		expect(grants.covers(recipients, account)).toBe(false);
		expect(grants.covers(account, clients)).toBe(false);
		expect(grants.covers(recipients, { kind: "recipients", addresses: ["A@X.be"] })).toBe(true);
	});

	it("keeps the row names the never-list reasons rely on", () => {
		const rows: AgentPermissionKind[] = ["send", "delete", "change"];
		expect(rows.map((row) => grantRefusal("mail.send", row))).toEqual([null, "delete", "unsupported"]);
	});
});
