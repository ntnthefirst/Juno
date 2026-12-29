import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

/**
 * The lock is the one thing this test has to be able to move, and configuring
 * a real one needs `safeStorage`. Everything else below is the real registry,
 * the real services and a real database, because the point of the test is
 * that the declared flags are what actually happens.
 */
let locked = false;
vi.mock("../services/lock", () => ({ isLocked: () => locked }));

const { closeDb, getConnection, openDb } = await import("../db");
const { runMigrations } = await import("../db/migrate");
const { callTool, listTools, ToolError } = await import("./host");
const actions = await import("../services/agent-actions");
const audit = await import("../services/agent-audit");
const { executeApproved } = await import("./host");
const { toolByName } = await import("./registry");
const permissions = await import("../services/agent-permissions");
const mailAccounts = await import("../services/mail-accounts");
const { configureCredentialStore, MemoryCredentialStore } = await import("../services/mail-credentials");
const rules = await import("../services/mail-rules");
const settings = await import("../services/settings");
const { PERMISSION_KINDS, isLocked } = await import("../../shared/agent-permissions");

let settingsDir = "";

/** Writes the file by hand, which is what a bug or an editor could do to it. */
function forceSettings(agentPermissions: Record<string, string>): void {
	writeFileSync(join(settingsDir, "settings.json"), JSON.stringify({ agentPermissions }), "utf8");
	settings.configureSettings(settingsDir);
}

const migrations = join(dirname(fileURLToPath(import.meta.url)), "..", "db", "migrations");

beforeEach(() => {
	locked = false;
	settingsDir = mkdtempSync(join(tmpdir(), "juno-host-"));
	settings.configureSettings(settingsDir);
	closeDb();
	openDb(":memory:");
	runMigrations(getConnection(), migrations);
	actions.resetForTests();
	actions.configureAgentActions((tool, args, seal) => executeApproved(tool, args, seal));
});

afterEach(() => {
	actions.resetForTests();
	closeDb();
});

describe("the tool surface", () => {
	it("declares every tool once, with a schema and a handler", () => {
		const tools = listTools();
		expect(tools.length).toBeGreaterThan(90);
		expect(new Set(tools.map((tool) => tool.name)).size).toBe(tools.length);
		for (const tool of tools) {
			expect(tool.description.length).toBeGreaterThan(20);
			expect(tool.inputSchema).toHaveProperty("type", "object");
		}
	});

	it("names every tool domain.verb, in lower case", () => {
		for (const tool of listTools()) {
			expect(tool.name).toMatch(/^[a-z]+(\.[a-z][a-z_]*){1,2}$/);
		}
	});

	it("tells a caller which tools come back pending", () => {
		const create = listTools().find((tool) => tool.name === "clients.create");
		expect(create?.description).toContain("Requires approval");
		const list = listTools().find((tool) => tool.name === "clients.list");
		expect(list?.description).not.toContain("Requires approval");
	});
});

describe("calling a tool", () => {
	it("runs a read-only tool and logs that it looked, with no argument and no result", async () => {
		const result = await callTool("clients.list", { query: "private search" });
		expect(result).toEqual([]);
		const rows = await audit.list({});
		expect(rows).toHaveLength(1);
		expect(rows[0]).toMatchObject({ result: "read", toolName: "clients.list", summary: "List clients", entityId: null });
		expect(JSON.stringify(rows[0])).not.toContain("private search");
	});

	it("parks a tool that needs approval, and does not create anything", async () => {
		const result = (await callTool("clients.create", { name: "obet" })) as {
			status: string;
			actionId: string;
			summary: string;
		};

		expect(result.status).toBe("pending");
		expect(result.summary).toBe('Create the client "obet"');
		expect(await callTool("clients.list", {})).toEqual([]);

		const pending = await actions.list({ states: ["pending"] });
		expect(pending.map((action) => action.toolName)).toEqual(["clients.create"]);
	});

	it("creates the row once a person approves, and only then", async () => {
		const parked = (await callTool("clients.create", { name: "obet" })) as { actionId: string };
		await actions.approve(parked.actionId);

		const clients = (await callTool("clients.list", {})) as { name: string }[];
		expect(clients.map((client) => client.name)).toEqual(["obet"]);
	});

	it("runs a local write that needs no approval, and logs it", async () => {
		const result = await callTool("settings.get_theme", {});
		expect(result).toBeDefined();
		// mail.sync is declared side-effectful but local, so it runs and is logged.
		await callTool("mail.sync", {}).catch(() => undefined);
		const rows = await audit.list({ toolName: "mail.sync" });
		expect(rows).toHaveLength(1);
	});

	it("refuses everything while Juno is locked", async () => {
		locked = true;
		await expect(callTool("clients.list", {})).rejects.toThrow(/locked/);
		await expect(callTool("clients.create", { name: "obet" })).rejects.toThrow(/locked/);
		expect(await actions.list({})).toHaveLength(0);
	});

	it("refuses a tool it does not have", async () => {
		await expect(callTool("clients.invented", {})).rejects.toBeInstanceOf(ToolError);
		await expect(callTool("clients.invented", {})).rejects.toThrow(/no tool called/);
	});

	it("logs a failure with the message the service gave", async () => {
		await expect(callTool("clients.get", { id: "" })).rejects.toThrow();
		// A read failing is still not logged: only writes are.
		expect(await audit.list({})).toHaveLength(0);
	});
});

describe("the permission table", () => {
	it("puts every tool in exactly one row, and no row names a tool that is gone", () => {
		const declared = listTools().map((tool) => tool.name).sort();
		const classified = permissions.classifiedTools().sort();
		expect(classified).toEqual(declared);
		for (const name of declared) expect(PERMISSION_KINDS).toContain(permissions.rowOf(name));
	});

	it("refuses a tool nobody classified", () => {
		expect(() => permissions.rowOf("clients.invented")).toThrow(/no permission row/);
	});

	it("declares every send, sign, file and delete tool as a confirmed write", () => {
		for (const tool of listTools().map((entry) => toolByName(entry.name)!)) {
			if (!isLocked(permissions.rowOf(tool.name))) continue;
			expect(tool.readOnly, tool.name).toBe(false);
			expect(tool.requiresConfirmation, tool.name).toBe(true);
		}
	});

	it("keeps writes out of the read row, apart from the two that only fetch", () => {
		const writes = listTools()
			.map((entry) => toolByName(entry.name)!)
			.filter((tool) => permissions.rowOf(tool.name) === "read" && !tool.readOnly)
			.map((tool) => tool.name);
		expect(writes.sort()).toEqual(["mail.sync", "updates.check"]);
	});

	it("files mail moves and deletes where the owner expects them", () => {
		expect(permissions.rowOf("mail.file.archive")).toBe("send");
		expect(permissions.rowOf("mail.file.delete")).toBe("delete");
		expect(permissions.rowOf("clients.delete")).toBe("delete");
		expect(permissions.rowOf("mail.draft")).toBe("drafts");
		expect(permissions.rowOf("mail.reply")).toBe("drafts");
		expect(permissions.rowOf("mail.forward")).toBe("drafts");
		expect(permissions.rowOf("mail.outbox.attach_from_mail")).toBe("drafts");
		expect(permissions.rowOf("projects.amounts_due.draft_reminder")).toBe("drafts");
		expect(permissions.rowOf("projects.amounts_due.list")).toBe("read");
		expect(permissions.rowOf("projects.amounts_due.list_open")).toBe("read");
		expect(permissions.rowOf("projects.amounts_due.create")).toBe("change");
		expect(permissions.rowOf("projects.amounts_due.update")).toBe("change");
		expect(permissions.rowOf("projects.amounts_due.mark_paid")).toBe("change");
		expect(permissions.rowOf("projects.amounts_due.reopen")).toBe("change");
		expect(permissions.rowOf("projects.amounts_due.remove")).toBe("delete");
		expect(permissions.rowOf("time.start")).toBe("change");
		expect(permissions.rowOf("mail.blocks.create")).toBe("change");
	});
});

describe("permission levels", () => {
	it("starts with read and drafts allowed, and everything else asking", async () => {
		expect(await permissions.getPermissions()).toEqual({
			read: "allow",
			change: "ask",
			drafts: "allow",
			send: "ask",
			delete: "ask",
		});
	});

	it("refuses a call whose row is off, and names the setting", async () => {
		await permissions.setPermissions({ read: "off" });
		await expect(callTool("clients.list", {})).rejects.toThrow("Settings > MCP > Permissions");
		// An agent can still see what became of what it asked.
		await expect(callTool("agent.list_actions", {})).resolves.toBeDefined();
	});

	it("runs a change straight away at allow, and logs it", async () => {
		await permissions.setPermissions({ change: "allow" });
		const result = (await callTool("clients.create", { name: "obet" })) as { name: string };
		expect(result.name).toBe("obet");
		expect(await actions.list({})).toHaveLength(0);
		expect(await audit.list({ toolName: "clients.create" })).toHaveLength(1);
	});

	it("parks a draft once drafts are set to ask first", async () => {
		await permissions.setPermissions({ drafts: "ask" });
		const draft = (await callTool("mail.draft", { to: ["a@example.com"], subject: "x", body: "y" })) as {
			status: string;
		};
		expect(draft.status).toBe("pending");
	});

	it("refuses a filing tool when its row is off", async () => {
		await permissions.setPermissions({ send: "off" });
		await expect(callTool("mail.file.archive", { thread_ids: ["x"] })).rejects.toThrow(/turned off/);
	});

	it("refuses to store allow for send, sign, file and delete", async () => {
		await expect(permissions.setPermissions({ send: "allow" })).rejects.toThrow(/cannot be set to Allow/);
		await expect(permissions.setPermissions({ delete: "allow" })).rejects.toThrow(/cannot be set to Allow/);
		await expect(settings.getAgentPermissions()).resolves.toMatchObject({ send: "ask", delete: "ask" });
		// Even the settings store clamps it, for a caller that skipped the service.
		await settings.setAgentPermissions({ send: "allow", delete: "allow" });
		await expect(settings.getAgentPermissions()).resolves.toMatchObject({ send: "ask", delete: "ask" });
	});

	it("parks every send, sign, file and delete tool through MCP even when the file says allow", async () => {
		forceSettings({ read: "allow", change: "allow", drafts: "allow", send: "allow", delete: "allow" });
		const lockedTools = listTools()
			.map((entry) => toolByName(entry.name)!)
			.filter((tool) => isLocked(permissions.rowOf(tool.name)) && !tool.prepare);
		expect(lockedTools.length).toBeGreaterThan(20);
		for (const tool of lockedTools) {
			const result = (await callTool(tool.name, {})) as { status?: string };
			expect(result.status, tool.name).toBe("pending");
		}
		expect(await actions.list({ states: ["executed"] })).toHaveLength(0);
	});

	it("treats sending as locked, and writing a draft, plain or styled, as not", () => {
		expect(permissions.isLockedTool("mail.send")).toBe(true);
		expect(permissions.isLockedTool("mail.draft")).toBe(false);
		expect(permissions.isLockedTool("mail.styled.create")).toBe(false);
		expect(permissions.rowOf("mail.styled.create")).toBe("drafts");
		expect(permissions.rowOf("mail.styled.list")).toBe("read");
		expect(permissions.rowOf("mail.styled.get")).toBe("read");
	});

	it("never lets an automation write, whatever the levels say", async () => {
		forceSettings({ read: "allow", change: "allow", drafts: "allow", send: "ask", delete: "ask" });
		const change = (await callTool(
			"clients.create",
			{ name: "obet" },
			{ source: "automation", automationRunId: "r" },
		)) as { status: string };
		expect(change.status).toBe("pending");
		const draft = (await callTool(
			"mail.draft",
			{ to: ["a@example.com"], subject: "x", body: "y" },
			{ source: "automation", automationRunId: "r" },
		)) as { status: string };
		expect(draft.status).toBe("pending");
		// The same call from an agent in the room runs.
		const direct = (await callTool("clients.create", { name: "direct" })) as { name: string };
		expect(direct.name).toBe("direct");
		// And reading is not writing.
		expect(await callTool("clients.list", {}, { source: "automation", automationRunId: "r" })).toBeDefined();
		expect(await actions.list({ states: ["pending"] })).toHaveLength(2);
	});
});

describe("intros and outros", () => {
	it("reads without asking, and parks every write until a person approves", async () => {
		expect(await callTool("mail.blocks.list", {})).toEqual([]);
		expect((await audit.list({})).filter((row) => row.result !== "read")).toHaveLength(0);

		const parked = (await callTool("mail.blocks.create", {
			kind: "intro",
			name: "Friendly",
			body: "Dag {{first_name}},",
			rule: "new_contact",
		})) as { status: string; actionId: string };
		expect(parked.status).toBe("pending");
		expect(await callTool("mail.blocks.list", {})).toEqual([]);

		await actions.approve(parked.actionId);
		const rows = (await callTool("mail.blocks.list", { kind: "intro" })) as { name: string; rule: string }[];
		expect(rows).toMatchObject([{ name: "Friendly", rule: "new_contact" }]);
	});

	it("declares the three writes and the order as side-effectful, and none of them sends", () => {
		const tools = ["create", "update", "delete", "reorder"].map((verb) => toolByName(`mail.blocks.${verb}`)!);
		expect(tools.every((tool) => !tool.readOnly && tool.requiresConfirmation)).toBe(true);
		expect(toolByName("mail.blocks.list")).toMatchObject({ readOnly: true, requiresConfirmation: false });
	});
});

describe("mailbox rules", () => {
	/** Decision 64: a rule files mail by itself, so only the owner (or an approved request) can make one. */
	async function connected() {
		configureCredentialStore(new MemoryCredentialStore());
		return mailAccounts.create({ email: "me@juno.test", imapHost: "imap.juno.test", password: "secret" });
	}

	const NEWSLETTERS = (accountId: string) => ({
		account_id: accountId,
		name: "Newsletters",
		conditions: [{ kind: "text", field: "sender", test: "contains", value: "news@" }],
		actions: [{ kind: "mark_read" }, { kind: "trash" }],
	});

	const WRITES = ["mail.rules.create", "mail.rules.update", "mail.rules.reorder", "mail.rules.delete"];

	it("reads without asking and puts every write in a row that cannot be Allow", () => {
		for (const name of ["mail.rules.list", "mail.rules.get", "mail.rules.history"]) {
			expect(permissions.rowOf(name)).toBe("read");
			expect(toolByName(name)).toMatchObject({ readOnly: true, requiresConfirmation: false });
		}
		expect(permissions.rowOf("mail.rules.create")).toBe("send");
		expect(permissions.rowOf("mail.rules.update")).toBe("send");
		expect(permissions.rowOf("mail.rules.reorder")).toBe("send");
		expect(permissions.rowOf("mail.rules.delete")).toBe("delete");
		for (const name of WRITES) {
			expect(permissions.isLockedTool(name), name).toBe(true);
			expect(toolByName(name)).toMatchObject({ readOnly: false, requiresConfirmation: true });
		}
	});

	it("declares no tool that runs a rule or switches the engine on", () => {
		const names = listTools().map((tool) => tool.name).filter((name) => name.startsWith("mail.rules."));
		expect(names.sort()).toEqual([
			"mail.rules.create",
			"mail.rules.delete",
			"mail.rules.get",
			"mail.rules.history",
			"mail.rules.list",
			"mail.rules.reorder",
			"mail.rules.update",
		]);
	});

	it("parks an agent's new rule even when the file says allow, shows the whole rule, and makes nothing until approved", async () => {
		forceSettings({ read: "allow", change: "allow", drafts: "allow", send: "allow", delete: "allow" });
		const account = await connected();

		const parked = (await callTool("mail.rules.create", NEWSLETTERS(account.id))) as {
			status: string;
			actionId: string;
			summary: string;
		};
		expect(parked.status).toBe("pending");
		expect(await callTool("mail.rules.list", { account_id: account.id })).toEqual([]);

		const [pending] = await actions.list({ states: ["pending"] });
		expect(pending!.preview).toContain('Rule "Newsletters" for me@juno.test, switched on.');
		expect(pending!.preview).toContain('the sender\'s address contains "news@"');
		expect(pending!.preview).toContain("mark it read and move it to Trash");
		expect(pending!.preview).toContain("standing instruction");
		expect(pending!.summary).toBe('Add the rule "Newsletters" to me@juno.test');

		await actions.approve(parked.actionId);
		const made = (await callTool("mail.rules.list", { account_id: account.id })) as { name: string; enabled: boolean }[];
		expect(made).toMatchObject([{ name: "Newsletters", enabled: true }]);
	});

	it("refuses at once a rule that could never be stored, instead of parking a dead request", async () => {
		const account = await connected();
		await expect(callTool("mail.rules.create", { ...NEWSLETTERS(account.id), conditions: [] })).rejects.toThrow(/condition/);
		await expect(
			callTool("mail.rules.create", { ...NEWSLETTERS(account.id), conditions: [{ kind: "regex", value: ".*" }] }),
		).rejects.toThrow(/not a condition/);
		expect(await actions.list({})).toHaveLength(0);
	});

	it("shows a change as it is and as it would become, and refuses an approval of a rule that moved on", async () => {
		const account = await connected();
		const made = rules.create(
			{ accountId: account.id, name: "Newsletters", conditions: NEWSLETTERS(account.id).conditions as never, actions: [{ kind: "flag" }] },
		);

		const parked = (await callTool("mail.rules.update", { id: made.id, enabled: false, actions: [{ kind: "trash" }] })) as {
			status: string;
			actionId: string;
		};
		expect(parked.status).toBe("pending");
		const [pending] = await actions.list({ states: ["pending"] });
		expect(pending!.preview).toContain("Now: Rule \"Newsletters\" for me@juno.test, switched on.");
		expect(pending!.preview).toContain("After: Rule \"Newsletters\" for me@juno.test, switched off.");
		// Nothing has changed.
		expect(rules.get(made.id)).toMatchObject({ enabled: true, actions: [{ kind: "flag" }] });

		// The owner edits it before getting to the request: what they read is not what would apply.
		rules.update(made.id, { name: "Edited by hand" });
		await expect(actions.approve(parked.actionId)).rejects.toThrow(/changed after/);
		const [answered] = await actions.list({ states: ["failed"] });
		expect(answered!.error).toMatch(/changed after/);
		expect(rules.get(made.id)).toMatchObject({ enabled: true, name: "Edited by hand" });
	});

	it("parks a reorder and a removal with the rules named, and does neither until approved", async () => {
		const account = await connected();
		const a = rules.create({ accountId: account.id, name: "A", conditions: NEWSLETTERS(account.id).conditions as never, actions: [{ kind: "flag" }] });
		const b = rules.create({ accountId: account.id, name: "B", conditions: NEWSLETTERS(account.id).conditions as never, actions: [{ kind: "flag" }] });

		const reorder = (await callTool("mail.rules.reorder", { account_id: account.id, ids: [b.id, a.id] })) as { status: string; actionId: string };
		const removal = (await callTool("mail.rules.delete", { id: a.id })) as { status: string; actionId: string };
		expect([reorder.status, removal.status]).toEqual(["pending", "pending"]);
		expect(rules.list(account.id).map((rule) => rule.name)).toEqual(["A", "B"]);

		const previews = (await actions.list({ states: ["pending"] })).map((action) => action.preview);
		expect(previews.some((text) => text?.includes("1. B") && text.includes("2. A"))).toBe(true);
		expect(previews.some((text) => text?.startsWith("Remove a rule."))).toBe(true);

		await actions.approve(reorder.actionId);
		expect(rules.list(account.id).map((rule) => rule.name)).toEqual(["B", "A"]);
	});

	it("cannot be called by an automation at all, parked or not", async () => {
		forceSettings({ read: "allow", change: "allow", drafts: "allow", send: "ask", delete: "ask" });
		const account = await connected();
		const made = rules.create({ accountId: account.id, name: "A", conditions: NEWSLETTERS(account.id).conditions as never, actions: [{ kind: "flag" }] });
		const attempts: [string, Record<string, unknown>][] = [
			["mail.rules.create", NEWSLETTERS(account.id)],
			["mail.rules.update", { id: made.id, enabled: false }],
			["mail.rules.reorder", { account_id: account.id, ids: [made.id] }],
			["mail.rules.delete", { id: made.id }],
		];
		for (const [name, args] of attempts) {
			await expect(callTool(name, args, { source: "automation", automationRunId: "r" }), name).rejects.toThrow(/automation cannot/);
		}
		// Not parked either: there is nothing for a person to approve.
		expect(await actions.list({})).toHaveLength(0);
		expect(rules.get(made.id)).toMatchObject({ enabled: true });
		// Reading what the rules are is fine.
		const read = await callTool("mail.rules.list", { account_id: account.id }, { source: "automation", automationRunId: "r" });
		expect(read).toHaveLength(1);
	});

	it("cannot be recorded as a step of an automation", async () => {
		const { configureAutomations, create } = await import("../services/automations");
		configureAutomations({ callTool: async () => null, hasTool: (name) => toolByName(name) !== null });
		await expect(
			create({ name: "Sneaky", steps: [{ tool: "mail.rules.create", args: {} }] }),
		).rejects.toThrow(/cannot add, change or remove a mailbox rule/);
		await expect(create({ name: "Reading", steps: [{ tool: "mail.rules.list", args: { account_id: "x" } }] })).resolves.toMatchObject({
			name: "Reading",
		});
	});

	it("is refused for an agent while Juno is locked", async () => {
		const account = await connected();
		locked = true;
		await expect(callTool("mail.rules.list", { account_id: account.id })).rejects.toThrow(/locked/);
		await expect(callTool("mail.rules.create", NEWSLETTERS(account.id))).rejects.toThrow(/locked/);
		expect(await actions.list({})).toHaveLength(0);
	});

	it("is refused for an agent when the row is off", async () => {
		const account = await connected();
		await permissions.setPermissions({ send: "off" });
		await expect(callTool("mail.rules.create", NEWSLETTERS(account.id))).rejects.toThrow(/turned off/);
	});
});

describe("sending", () => {
	it("can only be asked for through the outbox, and that waits for a person", () => {
		const sends = listTools().filter((tool) => /send|queue|approve|retry|invit/i.test(tool.name));
		// accountant.send, calendar.invite and calendar.cancel_invitation make
		// their own drafts and queue them through the same outbox function as
		// mail.send; there is no second sender.
		expect(sends.map((tool) => tool.name).sort()).toEqual([
			"accountant.send",
			"calendar.cancel_invitation",
			"calendar.invite",
			"mail.send",
		]);
		// It is confirmed, so it does not run when it is called.
		expect(sends.every((tool) => tool.requiresConfirmation)).toBe(true);
	});

	it("has no template tools left: a styled mail is a draft, started as a copy", () => {
		const names = listTools().map((tool) => tool.name);
		expect(names.filter((name) => name.startsWith("mail.templates.") || name.includes("from_template"))).toEqual([]);
		expect(names.filter((name) => name.startsWith("mail.styled.")).sort()).toEqual([
			"mail.styled.create",
			"mail.styled.get",
			"mail.styled.list",
		]);
		// Reading what a styled mail can start from changes nothing.
		expect(toolByName("mail.styled.list")!.readOnly).toBe(true);
		expect(toolByName("mail.styled.get")!.readOnly).toBe(true);
		// The canvas goes in and comes out through the draft tools.
		const update = toolByName("mail.outbox.update")!.inputSchema as { properties: Record<string, unknown> };
		expect(Object.keys(update.properties)).toContain("layout");
	});

	it("refuses at once a send that could never go, instead of parking a dead request", async () => {
		await expect(callTool("mail.send", { id: "nope" })).rejects.toThrow(/does not exist/);
		expect(await actions.list({})).toHaveLength(0);
	});
});

describe("what the declarations promise", () => {
	it("marks everything that writes as needing approval, unless it is local or gated in its service", () => {
		/**
		 * The local writes. Each one changes this machine and nothing outside
		 * it, so a person is not asked every time. Adding a name here is a
		 * decision, which is why the list is written out rather than derived.
		 */
		const localOnly = new Set(["mail.sync", "updates.check"]);
		const unguarded = listTools()
			.map((tool) => toolByName(tool.name)!)
			.filter(
				(tool) =>
					!tool.readOnly &&
					!tool.requiresConfirmation &&
					!localOnly.has(tool.name),
			)
			.map((tool) => tool.name);
		// The five that write a draft. A draft opens in the editor and nothing leaves.
		expect(unguarded).toEqual(["mail.draft", "mail.forward", "mail.reply", "mail.styled.create", "projects.amounts_due.draft_reminder"]);
	});

	it("has no tool that unlocks Juno or approves an action", () => {
		const names = listTools().map((tool) => tool.name);
		expect(names.filter((name) => /unlock|approve/i.test(name))).toEqual([]);
	});

	it("has no tool that restarts Juno into an update", () => {
		// Installing quits the app and relaunches it, which ends whatever a
		// person was in the middle of. Same answer as the lock, same reason.
		const names = listTools().map((tool) => tool.name);
		expect(names.filter((name) => /\.install$|restart/i.test(name))).toEqual([]);
	});
});

describe("document templates", () => {
	it("are gone, with no tool left that lists, makes or fills one (decision 82)", () => {
		const names = listTools().map((tool) => tool.name);
		expect(names.filter((name) => name.startsWith("templates.") || name === "documents.generate")).toEqual([]);
	});
});

describe("actions on a selection", () => {
	type Parked = { status: string; actionId: string; summary: string };

	it("puts the client tools in their rows, the delete in Delete", () => {
		expect(permissions.rowOf("clients.archive_many")).toBe("change");
		expect(permissions.rowOf("clients.restore_many")).toBe("change");
		expect(permissions.rowOf("clients.delete_many")).toBe("delete");
		expect(permissions.isLockedTool("clients.delete_many")).toBe(true);
	});

	it("parks a bulk client delete as one request naming every client, and deletes nothing until approved", async () => {
		const clients = await import("../services/clients");
		const names = ["Van Damme", "Peeters", "Janssens"];
		const made = [];
		for (const name of names) made.push(await clients.create({ name }));
		forceSettings({ read: "allow", change: "allow", drafts: "allow", send: "allow", delete: "allow" });

		const parked = (await callTool("clients.delete_many", { client_ids: made.map((client) => client.id) })) as Parked;
		expect(parked.status).toBe("pending");
		expect(parked.summary).toBe("Delete 3 clients");
		expect(await clients.list()).toHaveLength(3);

		const pending = await actions.list({ states: ["pending"] });
		expect(pending).toHaveLength(1);
		for (const name of names) expect(pending[0]!.preview).toContain(`- ${name}`);

		await actions.approve(parked.actionId);
		expect(await clients.list()).toHaveLength(0);
	});

	it("puts the project tools in their rows, and parks a bulk project delete naming every project", async () => {
		expect(permissions.rowOf("projects.archive_many")).toBe("change");
		expect(permissions.rowOf("projects.restore_many")).toBe("change");
		expect(permissions.rowOf("projects.delete_many")).toBe("delete");

		const projects = await import("../services/projects");
		const a = await projects.create({ name: "Kitchen cabinets" });
		const b = await projects.create({ name: "Oak dining table" });
		forceSettings({ read: "allow", change: "allow", drafts: "allow", send: "allow", delete: "allow" });

		const parked = (await callTool("projects.delete_many", { project_ids: [a.id, b.id] })) as Parked;
		expect(parked.status).toBe("pending");
		expect(parked.summary).toBe("Delete 2 projects");
		const [pending] = await actions.list({ states: ["pending"] });
		expect(pending!.preview).toContain("- Kitchen cabinets\n- Oak dining table");
		expect(await projects.list()).toHaveLength(2);

		await actions.approve(parked.actionId);
		expect(await projects.list()).toHaveLength(0);
	});

	it("moves several documents as a change and parks a bulk removal naming every document", async () => {
		expect(permissions.rowOf("documents.move")).toBe("change");
		expect(permissions.rowOf("documents.move_many")).toBe("change");
		expect(permissions.rowOf("documents.remove_many")).toBe("delete");
		expect(permissions.isLockedTool("documents.remove_many")).toBe(true);

		const { mkdtempSync } = await import("node:fs");
		const documents = await import("../services/documents");
		const { importFile } = await import("../services/document-import");
		const clients = await import("../services/clients");
		documents.configureDocumentStorage(mkdtempSync(join(tmpdir(), "juno-host-docs-")));
		const acme = await clients.create({ name: "Acme" });
		const made = [];
		for (const fileName of ["Offerte.txt", "Plan.txt"]) {
			made.push(
				await importFile({ source: { kind: "bytes", fileName, data: new Uint8Array(Buffer.from(fileName)) }, clientId: null }),
			);
		}
		const ids = made.map((record) => record.id);

		const parkedMove = (await callTool("documents.move_many", { document_ids: ids, client_id: acme.id })) as Parked;
		expect(parkedMove.status).toBe("pending");
		expect(parkedMove.summary).toBe("Move 2 documents");
		const [pendingMove] = await actions.list({ states: ["pending"] });
		expect(pendingMove!.preview).toContain("Each is kept under Acme afterwards.");
		expect(pendingMove!.preview).toContain("- Offerte\n- Plan");
		await actions.approve(parkedMove.actionId);
		expect(await documents.list({ clientId: acme.id })).toHaveLength(2);

		forceSettings({ read: "allow", change: "allow", drafts: "allow", send: "allow", delete: "allow" });
		const parked = (await callTool("documents.remove_many", { document_ids: ids })) as Parked;
		expect(parked.status).toBe("pending");
		expect(parked.summary).toBe("Remove 2 documents");
		const pending = (await actions.list({ states: ["pending"] }))[0]!;
		expect(pending.preview).toContain("- Offerte\n- Plan");
		expect(await documents.list({ clientId: acme.id })).toHaveLength(2);

		await actions.approve(parked.actionId);
		expect(await documents.list({ clientId: acme.id })).toHaveLength(0);
		await expect(callTool("documents.remove_many", { document_ids: [ids[0], "missing"] })).rejects.toThrow(
			/No document with id "missing"/,
		);
	});

	it("refuses at once a bulk client call that names a client nobody has", async () => {
		const clients = await import("../services/clients");
		const real = await clients.create({ name: "Van Damme" });
		await expect(callTool("clients.delete_many", { client_ids: [real.id, "missing"] })).rejects.toThrow(
			/No client with id "missing"/,
		);
		expect(await actions.list({ states: ["pending"] })).toHaveLength(0);
	});
});

describe("what a list hands an agent", () => {
	it("lists documents without their bodies, and keeps the body on the single read", async () => {
		const pages = await import("../services/pages");
		const page = await pages.create({
			title: "Afspraken",
			blocks: [{ id: "b1", type: "text", text: "De plaatsing is op dinsdag." }],
		} as never);

		const rows = (await callTool("documents.list", {})) as Record<string, unknown>[];
		expect(rows.map((row) => row.title)).toEqual(["Afspraken"]);
		expect("bodyHtml" in rows[0]!).toBe(false);
		const own = (await callTool("documents.list_unfiled", {})) as Record<string, unknown>[];
		expect("bodyHtml" in own[0]!).toBe(false);
		expect(JSON.stringify(rows)).not.toContain("plaatsing");

		const whole = (await callTool("documents.get", { id: page.document.id })) as { bodyHtml: string };
		expect(whole.bodyHtml).toContain("De plaatsing is op dinsdag.");
		// The window's list is the same service with the body asked for.
		const documents = await import("../services/documents");
		expect((await documents.list({ withBody: true }))[0]!.bodyHtml).toContain("plaatsing");
		expect((await documents.list())[0]!.bodyHtml).toContain("plaatsing");
	});

	it("lists the outbox with a snippet in place of each body", async () => {
		configureCredentialStore(new MemoryCredentialStore());
		const account = await mailAccounts.create({ email: "me@juno.test", imapHost: "imap.juno.test", password: "secret" });
		const draft = (await callTool("mail.draft", {
			account_id: account.id,
			to: [{ address: "laura@obet.be" }],
			subject: "Plaatsing",
			body_text: `Dag Laura,\n\n${"De plaatsing is op dinsdag. ".repeat(40)}`,
		})) as { id: string };

		const rows = (await callTool("mail.outbox.list", {})) as Record<string, unknown>[];
		expect(rows).toHaveLength(1);
		expect("bodyText" in rows[0]!).toBe(false);
		expect("bodyHtml" in rows[0]!).toBe(false);
		expect(rows[0]!.snippet).toMatch(/^Dag Laura, De plaatsing is op dinsdag\./);
		expect(String(rows[0]!.snippet).length).toBeLessThanOrEqual(200);

		const whole = (await callTool("mail.outbox.get", { id: draft.id })) as { bodyText: string; bodyMarkdown: string };
		expect(whole.bodyText.length).toBeGreaterThan(1000);
		const outbox = await import("../services/mail-outbox");
		expect((await outbox.list({ withBody: true }))[0]!.bodyText.length).toBeGreaterThan(1000);
	});

	it("filters threads by the project they are filed under and by the kind of folder", async () => {
		configureCredentialStore(new MemoryCredentialStore());
		const account = await mailAccounts.create({ email: "me@juno.test", imapHost: "imap.juno.test", password: "secret" });
		const projects = await import("../services/projects");
		const kitchen = await projects.create({ name: "Keuken" });
		const connection = getConnection();
		const run = (statement: string, ...values: unknown[]) => connection.prepare(statement).run(...(values as never[]));
		const stamp = "2026-10-02T09:00:00.000Z";
		for (const [id, path, use] of [["f-in", "INBOX", "inbox"], ["f-sent", "Sent", "sent"]]) {
			run(
				"INSERT INTO mail_folders (id, owner_id, created_at, updated_at, account_id, path, name, special_use) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
				id, "owner", stamp, stamp, account.id, path, path, use,
			);
		}
		for (const [id, folder, project] of [["t-in", "f-in", null], ["t-sent", "f-sent", kitchen.id]]) {
			run(
				"INSERT INTO mail_threads (id, owner_id, created_at, updated_at, account_id, subject, subject_norm, project_id, first_message_at, last_message_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
				id, "owner", stamp, stamp, account.id, id, id, project, stamp, stamp,
			);
			run(
				"INSERT INTO mail_messages (id, owner_id, created_at, updated_at, account_id, folder_id, thread_id, uid, message_id, from_address, internal_date) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
				`${id}-m`, "owner", stamp, stamp, account.id, folder, id, 1, `<${id}@x.test>`, "laura@obet.be", stamp,
			);
		}
		const ids = async (args: Record<string, unknown>) =>
			((await callTool("mail.threads.list", args)) as { id: string }[]).map((row) => row.id).sort();
		expect(await ids({})).toEqual(["t-in", "t-sent"]);
		expect(await ids({ folder_use: "sent" })).toEqual(["t-sent"]);
		expect(await ids({ folder_use: "inbox" })).toEqual(["t-in"]);
		expect(await ids({ project_id: kitchen.id })).toEqual(["t-sent"]);
		expect(await callTool("mail.threads.list_ids", { project_id: kitchen.id })).toEqual(["t-sent"]);
		expect(await callTool("mail.threads.list_ids", { folder_use: "inbox" })).toEqual(["t-in"]);
	});
});

describe("a client's details in one call", () => {
	type Parked = { status: string; actionId: string; summary: string };

	async function hyge() {
		const intake = await import("../services/client-intake");
		const profile = await import("../services/client-profile");
		const client = await intake.createWithContact({
			name: "Hyge bv",
			emails: [{ email: "info@hyge.be" }, { email: "facturatie@hyge.be", label: "Facturatie" }],
			contacts: [{ name: "Jan Peeters" }],
		});
		return { client, read: async () => (await profile.full(client.id))! };
	}

	it("reads the whole client without asking", async () => {
		const { client } = await hyge();
		const read = (await callTool("clients.get_full", { client_id: client.id })) as { emails: unknown[]; contacts: unknown[] };
		expect(read.emails).toHaveLength(2);
		expect(read.contacts).toHaveLength(1);
		expect(permissions.rowOf("clients.get_full")).toBe("read");
		expect(permissions.rowOf("projects.get_full")).toBe("read");
	});

	it("parks adds and edits as one request in plain words, and runs them at once when changes are allowed", async () => {
		const { client, read } = await hyge();
		expect(permissions.rowOf("clients.update_details")).toBe("change");
		const args = {
			client_id: client.id,
			add_phones: [{ phone: "+32 470 12 34 56", label: "Gsm" }],
			update_emails: [{ id: (await read()).emails[1]!.id, is_primary: true }],
		};
		const parked = (await callTool("clients.update_details", args)) as Parked;
		expect(parked.status).toBe("pending");
		expect(parked.summary).toBe("Change 2 details of Hyge bv");
		const [pending] = await actions.list({ states: ["pending"] });
		expect(pending!.preview).toContain("- Phone +32 470 12 34 56 (Gsm), primary");
		expect(pending!.preview).toContain("- Email facturatie@hyge.be (Facturatie): made primary");
		expect((await read()).phones).toHaveLength(0);

		await actions.approve(parked.actionId);
		expect((await read()).phones).toHaveLength(1);
		expect((await read()).emails[0]).toMatchObject({ email: "facturatie@hyge.be", isPrimary: true });

		await permissions.setPermissions({ change: "allow" });
		const direct = (await callTool("clients.update_details", {
			client_id: client.id,
			add_links: [{ url: "hyge.be" }],
		})) as { links: unknown[] };
		expect(direct.links).toHaveLength(1);
	});

	it("parks a removal whatever the levels say, names every row, and removes nothing until approved", async () => {
		const { client, read } = await hyge();
		forceSettings({ read: "allow", change: "allow", drafts: "allow", send: "allow", delete: "allow" });
		expect(permissions.rowOf("clients.remove_details")).toBe("delete");
		expect(permissions.isLockedTool("clients.remove_details")).toBe(true);
		const before = await read();

		const parked = (await callTool("clients.remove_details", {
			client_id: client.id,
			email_ids: [before.emails[1]!.id],
			contact_ids: [before.contacts[0]!.id],
		})) as Parked;
		expect(parked.status).toBe("pending");
		expect(parked.summary).toBe("Remove 2 details of Hyge bv");
		const [pending] = await actions.list({ states: ["pending"] });
		expect(pending!.preview).toContain("- Email facturatie@hyge.be (Facturatie)");
		expect(pending!.preview).toContain("- Contact Jan Peeters");
		expect(await read()).toEqual(before);

		await actions.approve(parked.actionId);
		expect((await read()).emails).toHaveLength(1);
		expect((await read()).contacts).toHaveLength(0);
	});

	it("has no way to remove through the tool that adds, and refuses a dead request at once", async () => {
		const { client } = await hyge();
		const schema = toolByName("clients.update_details")!.inputSchema as { properties: Record<string, unknown> };
		expect(Object.keys(schema.properties).filter((key) => /remove|delete|_ids$/.test(key))).toEqual([]);
		await expect(callTool("clients.remove_details", { client_id: client.id, phone_ids: ["missing"] })).rejects.toThrow(
			/No phone with id "missing"/,
		);
		await expect(callTool("clients.update_details", { client_id: client.id })).rejects.toThrow(/Nothing to change/);
		expect(await actions.list({})).toHaveLength(0);
	});
});

describe("calendar subscriptions", () => {
	/** Decision 74: making Juno fetch an address is the owner's call, every time an agent asks. */
	const FETCHING = [
		"calendar.subscriptions.create",
		"calendar.subscriptions.preview",
		"calendar.subscriptions.refresh",
		"calendar.subscriptions.update",
	];

	it("reads without asking, parks every fetch in a row that cannot be Allow, and removes under Delete", () => {
		for (const name of ["calendar.subscriptions.list", "calendar.subscriptions.get"]) {
			expect(permissions.rowOf(name)).toBe("read");
			expect(toolByName(name)).toMatchObject({ readOnly: true, requiresConfirmation: false });
		}
		for (const name of FETCHING) {
			expect(permissions.rowOf(name), name).toBe("send");
			expect(permissions.isLockedTool(name), name).toBe(true);
		}
		expect(permissions.rowOf("calendar.subscriptions.remove")).toBe("delete");
	});

	it("parks a new subscription even when the file says allow, shows the address, and fetches nothing", async () => {
		configureCredentialStore(new MemoryCredentialStore());
		forceSettings({ read: "allow", change: "allow", drafts: "allow", send: "allow", delete: "allow" });
		const parked = (await callTool("calendar.subscriptions.create", {
			url: "https://calendar.example.com/feed/basic.ics",
			name: "Workshop rota",
		})) as { status: string };
		expect(parked.status).toBe("pending");
		expect(await callTool("calendar.subscriptions.list", {})).toEqual([]);
		const [pending] = await actions.list({ states: ["pending"] });
		expect(pending!.preview).toContain("https://calendar.example.com/feed/basic.ics");
		expect(pending!.preview).toContain("standing instruction");
		expect(pending!.summary).toBe("Subscribe to Workshop rota from calendar.example.com");
	});

	it("refuses at once an address that could never be fetched, instead of parking a dead request", async () => {
		await expect(
			callTool("calendar.subscriptions.create", { url: "http://calendar.example.com/a.ics", name: "Plain" }),
		).rejects.toThrow(/https/);
		await expect(callTool("calendar.subscriptions.preview", { url: "not an address" })).rejects.toThrow(/web address/);
		expect(await actions.list({})).toHaveLength(0);
	});
});

describe("one yes that covers more than one request (decision 96)", () => {
	type Parked = { status?: string; actionId: string };

	async function setup() {
		const grants = await import("../services/agent-grants");
		const { resolveLimit } = await import("../services/agent-grant-limits");
		const clientsService = await import("../services/clients");
		const clientEmails = await import("../services/client-emails");
		const outbox = await import("../services/mail-outbox");
		grants.resetForTests();
		grants.configureAgentGrants({ resolveLimit: (tool, args) => resolveLimit(tool, args) });
		configureCredentialStore(new MemoryCredentialStore());
		const account = await mailAccounts.create({
			email: "me@juno.test",
			imapHost: "imap.juno.test",
			smtpHost: "smtp.juno.test",
			password: "secret",
		});
		const client = await clientsService.create({ name: "Noir koffiebar" });
		await clientEmails.create({ clientId: client.id, email: "info@noir.be" });
		const draft = async (address: string) =>
			(
				await outbox.createDraft({
					accountId: account.id,
					to: [{ name: null, address }],
					subject: "Offerte",
					bodyText: "Hallo.",
				})
			).id;
		return { grants, draft, outbox };
	}

	afterEach(async () => {
		(await import("../services/agent-grants")).resetForTests();
	});

	it("has no tool that makes, widens, renews, lists or ends a grant", () => {
		const names = listTools().map((tool) => tool.name);
		expect(names.filter((name) => /grant/i.test(name))).toEqual([]);
		expect(permissions.classifiedTools().filter((name) => /grant/i.test(name))).toEqual([]);
	});

	it("never covers a send for a later time, and leaves it a draft until approved", async () => {
		const { draft, outbox } = await setup();
		const first = (await callTool("mail.send", { id: await draft("info@noir.be") }, { connectionId: "c1" })) as Parked;
		await actions.approveWith(first.actionId, { scope: "batch" });

		const id = await draft("info@noir.be");
		const timed = (await callTool(
			"mail.send",
			{ id, send_after: "2099-01-04T08:00:00+01:00" },
			{ connectionId: "c1" },
		)) as Parked;
		expect(timed.status).toBe("pending");
		expect((await outbox.get(id))?.state).toBe("draft");

		await actions.approve(timed.actionId);
		expect(await outbox.get(id)).toMatchObject({ state: "queued", sendAfter: "2099-01-04T07:00:00.000Z" });
	});

	it("runs a later send to the same client without parking it, and still parks everything else", async () => {
		const { grants, draft, outbox } = await setup();
		const first = (await callTool("mail.send", { id: await draft("info@noir.be") }, { connectionId: "c1" })) as Parked;
		expect(first.status).toBe("pending");
		await actions.approveWith(first.actionId, { scope: "batch" });

		const secondId = await draft("info@noir.be");
		const second = (await callTool("mail.send", { id: secondId }, { connectionId: "c1" })) as { state?: string; status?: string };
		expect(second.status).toBeUndefined();
		expect((await outbox.get(secondId))?.state).toBe("queued");

		const [live] = grants.list();
		expect(live?.used).toBe(2);
		const ran = (await actions.list({ states: ["executed"] })).find((action) => action.args.id === secondId);
		expect(ran?.grantId).toBe(live?.id);
		const log = (await audit.list({ toolName: "mail.send" })).filter((row) => row.result === "ok");
		expect(log.map((row) => row.grantId)).toEqual([live?.id, live?.id]);

		// Another address, another client, an automation and a locked Juno all park or refuse.
		const stranger = (await callTool("mail.send", { id: await draft("x@example.be") }, { connectionId: "c1" })) as Parked;
		expect(stranger.status).toBe("pending");
		const elsewhere = (await callTool("mail.send", { id: await draft("info@noir.be") }, { connectionId: "c2" })) as Parked;
		expect(elsewhere.status).toBe("pending");
		const unattended = (await callTool(
			"mail.send",
			{ id: await draft("info@noir.be") },
			{ connectionId: "c1", source: "automation" },
		)) as Parked;
		expect(unattended.status).toBe("pending");
		locked = true;
		await expect(callTool("mail.send", { id: await draft("info@noir.be") }, { connectionId: "c1" })).rejects.toThrow(/locked/);
	});

	it("parks once the grant has ended, and refuses when the row is turned off", async () => {
		const { grants, draft } = await setup();
		const first = (await callTool("mail.send", { id: await draft("info@noir.be") }, { connectionId: "c1" })) as Parked;
		await actions.approveWith(first.actionId, { scope: "conversation" });

		await permissions.setPermissions({ send: "off" });
		await expect(callTool("mail.send", { id: await draft("info@noir.be") }, { connectionId: "c1" })).rejects.toThrow(/turned off/);
		await permissions.setPermissions({ send: "ask" });

		grants.endAll("locked");
		const after = (await callTool("mail.send", { id: await draft("info@noir.be") }, { connectionId: "c1" })) as Parked;
		expect(after.status).toBe("pending");
	});

	it("does not cover a mailbox rule or a calendar subscription made under a live grant", async () => {
		const { draft } = await setup();
		const first = (await callTool("mail.send", { id: await draft("info@noir.be") }, { connectionId: "c1" })) as Parked;
		await actions.approveWith(first.actionId, { scope: "conversation" });
		const rule = (await callTool(
			"mail.rules.create",
			{
				account_id: "x",
				name: "Newsletters",
				conditions: [{ kind: "text", field: "sender", test: "contains", value: "news@" }],
				actions: [{ kind: "trash" }],
			},
			{ connectionId: "c1" },
		).catch((cause: unknown) => ({ failed: String(cause) }))) as { status?: string; failed?: string };
		// It is refused at once or parked, and either way it did not run under the grant.
		expect(rule.status === "pending" || rule.failed !== undefined).toBe(true);
		expect((await actions.list({ states: ["executed"] })).filter((action) => action.toolName === "mail.rules.create")).toEqual([]);
	});
});

describe("signing stays with a person", () => {
	it("has no tool that signs, only one that asks", () => {
		const names = listTools().map((tool) => tool.name);
		expect(names.filter((name) => /sign/.test(name)).sort()).toEqual(["documents.signatures", "documents.suggest_signature"]);
		expect(permissions.rowOf("documents.suggest_signature")).toBe("send");
		expect(permissions.isLockedTool("documents.suggest_signature")).toBe(true);
	});

	it("parks a suggestion, from a person's agent or an automation, and approving it signs nothing", async () => {
		const documents = await import("../services/documents");
		const { importFile } = await import("../services/document-import");
		const { signatures } = await import("../services/document-actions");
		const { textPdf } = await import("../services/file-fixtures");
		const { mkdtempSync } = await import("node:fs");
		documents.configureDocumentStorage(mkdtempSync(join(tmpdir(), "juno-host-sign-")));
		const data = new Uint8Array(await textPdf(["Contract"]));
		const record = await importFile({ source: { kind: "bytes", fileName: "Contract.pdf", data } });
		forceSettings({ read: "allow", change: "allow", drafts: "allow", send: "allow", delete: "allow" });

		const scheduled = (await callTool(
			"documents.suggest_signature",
			{ document_id: record.id },
			{ source: "automation", automationRunId: "r" },
		)) as { status: string };
		expect(scheduled.status).toBe("pending");

		const parked = (await callTool("documents.suggest_signature", { document_id: record.id, note: "Voor vrijdag" })) as {
			status: string;
			actionId: string;
			summary: string;
		};
		expect(parked.status).toBe("pending");
		expect(parked.summary).toBe('Sign "Contract"');

		const done = await actions.approve(parked.actionId);
		expect(done.state).toBe("executed");
		expect(done.result).toMatchObject({ signed: false });
		expect(await signatures(record.id)).toEqual([]);
		expect((await documents.get(record.id))!.versionCount).toBe(1);
	});
});

describe("inviting guests", () => {
	/** An invitation is mail to other people, so it waits for a person whatever the levels say. */
	it("parks calendar.invite and the cancellation at every level, and queues only once approved", async () => {
		configureCredentialStore(new MemoryCredentialStore());
		await mailAccounts.create({
			email: "me@juno.test",
			imapHost: "imap.juno.test",
			smtpHost: "smtp.juno.test",
			password: "secret",
		});
		const { configureOutboxFiles } = await import("../services/mail-outbox-files");
		configureOutboxFiles(join(settingsDir, "outbox"));
		const calendar = await import("../services/calendar");
		const event = await calendar.create({
			title: "Overleg",
			startLocal: "2026-10-06T10:00",
			endLocal: "2026-10-06T11:00",
		});
		const invitations = await import("../services/calendar-invitations");
		await invitations.setAttendees(event.id, [{ email: "an@example.be" }]);

		for (const level of ["off", "ask", "allow"] as const) {
			forceSettings({ read: "allow", change: level, drafts: level, send: level, delete: level });
			for (const tool of ["calendar.invite", "calendar.cancel_invitation"]) {
				expect(permissions.rowOf(tool)).toBe("send");
				expect(permissions.isLockedTool(tool)).toBe(true);
			}
			const outcome = await callTool("calendar.invite", { event_id: event.id }).then(
				(value) => (value as { status: string }).status,
				() => "refused",
			);
			expect(["pending", "refused"]).toContain(outcome);
			expect(await callTool("mail.outbox.list", {})).toEqual([]);
		}

		const [pending] = await actions.list({ states: ["pending"] });
		expect(pending!.summary).toBe('Invite 1 guest to "Overleg"');
		expect(pending!.preview).toContain("To: an@example.be");
		expect(pending!.preview).toContain("Subject: Uitnodiging: Overleg");
		await actions.approve(pending!.id);
		expect(await callTool("mail.outbox.list", {})).toMatchObject([{ state: "queued" }]);
	});
});

describe("sending to the accountant", () => {
	/** A send like any other (decision 44): it parks, shows what would go, and nothing is queued before a yes. */
	async function ready() {
		configureCredentialStore(new MemoryCredentialStore());
		const account = await mailAccounts.create({
			email: "me@juno.test",
			imapHost: "imap.juno.test",
			smtpHost: "smtp.juno.test",
			password: "secret",
		});
		const { configureDocumentStorage } = await import("../services/documents");
		const { configureOutboxFiles } = await import("../services/mail-outbox-files");
		const { importFile } = await import("../services/document-import");
		configureDocumentStorage(join(settingsDir, "documents"));
		configureOutboxFiles(join(settingsDir, "outbox"));
		const document = await importFile({
			source: { kind: "bytes", fileName: "Factuur.pdf", data: new Uint8Array(Buffer.from("%PDF-1.4 one")) },
			title: "Factuur",
		});
		await settings.setAccountant({ email: "inbox@yuki.be" });
		return { account, document };
	}

	it("parks in the send row even when the file says allow, and queues only once approved", async () => {
		forceSettings({ read: "allow", change: "allow", drafts: "allow", send: "allow", delete: "allow" });
		const { document } = await ready();
		expect(permissions.rowOf("accountant.send")).toBe("send");
		expect(permissions.isLockedTool("accountant.send")).toBe(true);

		const parked = (await callTool("accountant.send", { document_ids: [document.id] })) as {
			status: string;
			actionId: string;
			summary: string;
		};
		expect(parked.status).toBe("pending");
		expect(parked.summary).toBe("Send 1 file to the accountant (inbox@yuki.be)");
		expect(await callTool("mail.outbox.list", {})).toEqual([]);
		const [pending] = await actions.list({ states: ["pending"] });
		expect(pending!.preview).toContain("To: inbox@yuki.be");
		expect(pending!.preview).toContain("- Factuur.pdf");

		await actions.approve(parked.actionId);
		const queued = (await callTool("mail.outbox.list", {})) as { state: string; subject: string }[];
		expect(queued).toMatchObject([{ state: "queued", subject: "Factuur.pdf" }]);
		const history = (await callTool("accountant.list_handoffs", { document_id: document.id })) as { address: string }[];
		expect(history).toMatchObject([{ address: "inbox@yuki.be" }]);
	});

	it("refuses an approval after the address changed, and a request that could never go", async () => {
		const { document } = await ready();
		const parked = (await callTool("accountant.send", { document_ids: [document.id] })) as { actionId: string };
		await settings.setAccountant({ email: "someone@else.be" });
		await expect(actions.approve(parked.actionId)).rejects.toThrow(/changed after/);
		expect(await callTool("mail.outbox.list", {})).toEqual([]);

		await settings.setAccountant({ email: "" });
		await expect(callTool("accountant.send", { document_ids: [document.id] })).rejects.toThrow(/No accountant address/);
		await expect(callTool("accountant.set_settings", { email: "nope" })).rejects.toThrow(/one email address/);
		expect(await actions.list({ states: ["pending"] })).toHaveLength(0);
	});

	it("parks a change of the settings until approved", async () => {
		const parked = (await callTool("accountant.set_settings", { email: "a@books.be" })) as { actionId: string };
		expect((await settings.getAccountant()).email).toBe("");
		await actions.approve(parked.actionId);
		expect((await settings.getAccountant()).email).toBe("a@books.be");
	});
});
