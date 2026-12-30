/**
 * What an agent may do without asking, and the one table that says which
 * permission row every tool belongs to.
 *
 * Decision 57 amends decision 24. A call used to park whenever its tool was
 * side-effectful. Now the owner sets a level per row (Settings > MCP >
 * Permissions) and this file turns a call into one of three outcomes:
 *
 * - **refuse**, when the row is Off, with the sentence that names the setting;
 * - **park**, in the confirmation gate, when the row is Ask first;
 * - **run**, when the row is Allow, and only for rows that may be Allow.
 *
 * Send, sign, file and delete are the rows that may not. Their level is
 * ignored when it is read, refused when it is written, and clamped when the
 * settings file is loaded, so no route reaches Allow for them. Neither is an
 * automation ever unattended: a scheduled step that is not a plain read parks
 * whatever the level, because nobody is there to have chosen Allow for it
 * (.claude/rules/mcp.md section 5).
 *
 * A call that parks may still run, once, if a person's earlier yes covers it:
 * `grantCovering` asks the grant store (decision 96). That never changes a
 * level, so a row that is Off still refuses and a locked row still parks for
 * anything the grant does not cover.
 *
 * **Every tool must be in the table.** `mcp/host.test.ts` fails when one is
 * not, and `rowOf` throws for one that is not, so a new tool cannot be added
 * and quietly run unclassified.
 */
import {
	AGENT_LEVELS,
	INSTRUCTION_AREAS,
	MAX_INSTRUCTION_LENGTH,
	PERMISSION_KINDS,
	PERMISSION_ROWS,
	isLocked,
} from "../../shared/agent-permissions";
import type {
	AgentActionSource,
	AgentInstructions,
	AgentInstructionsView,
	AgentLevel,
	AgentPermissionKind,
	AgentPermissionRow,
	AgentPermissions,
	AgentPermissionsView,
} from "../../shared/types";
import * as grants from "./agent-grants";
import * as settings from "./settings";

/** What a caller is told, in words that point at the setting. Code lets an adapter pick its own shape. */
export class AgentPermissionError extends Error {
	readonly code: "TURNED_OFF" | "LOCKED" | "UNKNOWN_ROW" | "UNCLASSIFIED" | "NOT_FOR_AUTOMATIONS";
	constructor(code: AgentPermissionError["code"], message: string) {
		super(message);
		this.name = "AgentPermissionError";
		this.code = code;
	}
}

/**
 * The table. A name appears in exactly one row.
 *
 * - **read**: nothing is written. `mail.sync` and `updates.check` fetch and
 *   change nothing the owner made, so they sit here and run when reading does.
 * - **change**: writes to local records and notes.
 * - **drafts**: writes a mail draft that opens in the editor. Nothing leaves.
 * - **send**: anything that sends, signs or files. Filing is every move on the
 *   mail server, which is why `mail.file.*` is here and not under change.
 *   Writing a mailbox rule is here too, because a rule files mail by itself on
 *   every new message: it is a standing permission to file, and `mail.rules.*`
 *   cannot be used from an automation at all (decision 64). So is anything
 *   that makes Juno fetch an address for a calendar subscription: the owner
 *   reads the address before Juno goes to it, and a subscription is a standing
 *   instruction to keep going there (decision 74).
 * - **delete**: anything that removes. Soft deletes count, because to the
 *   owner they are gone.
 */
export const TOOL_ROWS: Record<AgentPermissionKind, string[]> = {
	read: [
		"accountant.get_settings",
		"accountant.list_handoffs",
		"agent.get_action",
		"agent.list_actions",
		"audit.list",
		"automations.get",
		"automations.list",
		"automations.runs",
		"briefing.client",
		"briefing.month",
		"briefing.overview",
		"briefing.today",
		"calendar.accounts.list",
		"calendar.attendees.list",
		"calendar.export_ics",
		"calendar.get_event",
		"calendar.list_events",
		"calendar.subscriptions.get",
		"calendar.subscriptions.list",
		"calendar.upcoming",
		"clients.addresses.list_for_client",
		"clients.emails.list_for_client",
		"clients.get",
		"clients.get_full",
		"clients.links.list_for_client",
		"clients.list",
		"clients.notes.list",
		"clients.phones.list_for_client",
		"clients.timeline",
		"contacts.list_for_client",
		"desktop.get",
		"documents.compare",
		"documents.find_matches",
		"documents.find_matches_in_mail",
		"documents.get",
		"documents.list",
		"documents.list_placeholders",
		"documents.list_from_thread",
		"documents.list_unfiled",
		"documents.list_versions",
		"documents.preview",
		"documents.signatures",
		"documents.timeline",
		"documents.view",
		"geocoding.lookup_address",
		"geocoding.suggest_locations",
		"mail.accounts.guess",
		"mail.accounts.list",
		"mail.accounts.look_up",
		"mail.accounts.test",
		"mail.blocks.list",
		"mail.writing.get",
		"mail.writing.words",
		"mail.folders.list",
		"mail.messages.body",
		"mail.messages.get",
		"mail.outbox.get",
		"mail.outbox.list",
		"mail.recipients.clients_for",
		"mail.recipients.suggest",
		"mail.rules.get",
		"mail.rules.history",
		"mail.rules.list",
		"mail.sync",
		"mail.sync_status",
		"mail.styled.get",
		"mail.styled.list",
		"mail.threads.count_drafts",
		"mail.threads.get",
		"mail.threads.get_full",
		"mail.threads.list",
		"mail.threads.list_ids",
		"mail.watches.list",
		"pages.get",
		"projects.amounts_due.list",
		"projects.amounts_due.list_open",
		"projects.get",
		"projects.get_full",
		"projects.get_storage",
		"projects.list",
		"projects.list_assets",
		"projects.list_commands",
		"projects.list_links",
		"projects.timeline",
		"recent.list",
		"reference.get_set",
		"reference.list_sets",
		"reference.usage",
		"reminders.get",
		"reminders.history",
		"reminders.list",
		"reminders.suggestions",
		"search.global",
		"settings.get_owner",
		"settings.get_theme",
		"settings.get_vat_returns",
		"suggestions.list",
		"time.export_csv",
		"time.list",
		"updates.check",
		"updates.release_notes",
		"updates.status",
	],
	change: [
		"automations.create",
		"automations.disable",
		"automations.run",
		"automations.update",
		"calendar.attendees.set",
		"calendar.create_event",
		"calendar.import_ics",
		"calendar.restore_event",
		"calendar.update_event",
		"clients.addresses.create",
		"clients.addresses.restore",
		"clients.addresses.set_primary",
		"clients.addresses.update",
		"clients.archive_many",
		"clients.create",
		"clients.emails.create",
		"clients.emails.restore",
		"clients.emails.set_primary",
		"clients.emails.update",
		"clients.links.create",
		"clients.links.restore",
		"clients.links.update",
		"clients.notes.create",
		"clients.notes.restore",
		"clients.notes.update",
		"clients.phones.create",
		"clients.phones.restore",
		"clients.phones.set_primary",
		"clients.phones.update",
		"clients.restore",
		"clients.restore_many",
		"clients.update",
		"clients.update_details",
		"contacts.create",
		"contacts.restore",
		"contacts.set_primary",
		"contacts.update",
		"documents.add_version",
		"documents.add_version_from_content",
		"documents.convert_pdf",
		"documents.copy",
		"documents.create_file",
		"documents.duplicate",
		"documents.fill",
		"documents.import",
		"documents.import_from_mail",
		"documents.import_from_thread",
		"documents.import_message",
		"documents.link",
		"documents.move",
		"documents.move_many",
		"documents.rename",
		"documents.render_pdf",
		"documents.set_status",
		"mail.accounts.create",
		"mail.accounts.update",
		"mail.blocks.create",
		"mail.blocks.reorder",
		"mail.blocks.update",
		"mail.writing.update",
		"mail.writing.add_word",
		"mail.folders.create",
		"mail.folders.rename",
		"mail.folders.set_sync",
		"mail.threads.link_client",
		"mail.threads.link_project",
		"mail.threads.snooze",
		"mail.threads.wake",
		"mail.watches.stop",
		"mail.threads.unlink_client",
		"mail.threads.unlink_project",
		"pages.create",
		"pages.replace_text",
		"pages.update",
		"projects.add_file_from_mail",
		"projects.amounts_due.create",
		"projects.amounts_due.mark_paid",
		"projects.amounts_due.reopen",
		"projects.amounts_due.update",
		"projects.archive",
		"projects.archive_many",
		"projects.create",
		"projects.create_link",
		"projects.restore",
		"projects.restore_many",
		"projects.set_cover",
		"projects.update",
		"projects.update_asset",
		"projects.update_link",
		"reference.create_item",
		"reference.hide_item",
		"reference.reorder",
		"reference.reset_all",
		"reference.reset_set",
		"reference.unhide_item",
		"reference.update_item",
		"reminders.accept",
		"reminders.complete",
		"reminders.create",
		"reminders.reopen",
		"reminders.restore",
		"reminders.snooze",
		"reminders.update",
		"desktop.update",
		"settings.add_owner_email",
		"settings.add_owner_phone",
		"settings.remove_owner_email",
		"settings.remove_owner_phone",
		"settings.set_owner",
		"settings.set_theme",
		"settings.set_vat_returns",
		"settings.update_owner_email",
		"settings.update_owner_phone",
		"time.create",
		"time.start",
		"time.stop",
		"time.update",
		"updates.set_auto_install",
	],
	drafts: [
		"mail.draft",
		"mail.forward",
		"mail.outbox.attach_from_mail",
		"mail.outbox.attach_project_file",
		"mail.outbox.update",
		"mail.reply",
		"mail.styled.create",
		"projects.amounts_due.draft_reminder",
	],
	send: [
		"accountant.send",
		// Where files go is as much a sending decision as the send itself: an
		// address changed unasked would take the owner's next press with it.
		"accountant.set_settings",
		"calendar.cancel_invitation",
		"calendar.invite",
		"calendar.accounts.sync",
		"calendar.subscriptions.create",
		"calendar.subscriptions.preview",
		"calendar.subscriptions.refresh",
		"calendar.subscriptions.update",
		"documents.suggest_signature",
		"mail.file.archive",
		"mail.file.archive_messages",
		"mail.file.junk",
		"mail.file.junk_messages",
		"mail.file.move",
		"mail.file.move_messages",
		"mail.file.set_flagged",
		"mail.file.set_folder_seen",
		"mail.file.set_seen",
		"mail.file.trash",
		"mail.file.trash_messages",
		"mail.rules.create",
		"mail.rules.reorder",
		"mail.rules.update",
		"mail.send",
	],
	delete: [
		"automations.delete",
		"calendar.remove_event",
		"calendar.subscriptions.remove",
		"clients.addresses.delete",
		"clients.delete",
		"clients.delete_many",
		"clients.emails.delete",
		"clients.links.delete",
		"clients.notes.delete",
		"clients.phones.delete",
		"clients.remove_details",
		"contacts.delete",
		"documents.remove",
		"documents.remove_many",
		"documents.remove_version",
		"mail.accounts.remove",
		"mail.blocks.delete",
		"mail.file.delete",
		"mail.file.delete_messages",
		"mail.file.empty_folder",
		"mail.folders.remove",
		"mail.outbox.delete",
		"mail.outbox.delete_many",
		"mail.rules.delete",
		"mail.writing.remove_word",
		"projects.amounts_due.remove",
		"projects.delete",
		"projects.delete_asset",
		"projects.delete_link",
		"projects.delete_many",
		"reminders.remove",
	],
};

/**
 * Tools that let a caller see what became of its own requests. Whatever the
 * Read row says, they answer: a caller whose reads are turned off or parked
 * would otherwise have no way to learn that one of its requests was answered.
 */
const FOLLOW_UP_TOOLS = new Set(["agent.get_action", "agent.list_actions"]);

const ROW_OF = new Map<string, AgentPermissionKind>();
for (const kind of PERMISSION_KINDS) {
	for (const name of TOOL_ROWS[kind]) {
		if (ROW_OF.has(name)) throw new Error(`"${name}" is in two permission rows.`);
		ROW_OF.set(name, kind);
	}
}

/** The row a tool belongs to. Throws for a tool nobody classified. */
export function rowOf(toolName: string): AgentPermissionKind {
	const kind = ROW_OF.get(toolName);
	if (!kind) {
		throw new AgentPermissionError(
			"UNCLASSIFIED",
			`"${toolName}" has no permission row, so it cannot run. Add it to TOOL_ROWS in services/agent-permissions.ts.`,
		);
	}
	return kind;
}

export function classifiedTools(): string[] {
	return [...ROW_OF.keys()];
}

export function rows(): AgentPermissionRow[] {
	return PERMISSION_ROWS.map((row) => ({ ...row }));
}

export async function getPermissions(): Promise<AgentPermissions> {
	return settings.getAgentPermissions();
}

/**
 * Sets levels. A locked row cannot be set to Allow, and saying so is an error
 * rather than a quiet "ask", because a person who clicked it should hear no.
 */
export async function setPermissions(patch: Partial<AgentPermissions>): Promise<AgentPermissions> {
	for (const [key, level] of Object.entries(patch)) {
		if (!PERMISSION_KINDS.includes(key as AgentPermissionKind)) {
			throw new AgentPermissionError("UNKNOWN_ROW", `"${key}" is not a permission row.`);
		}
		if (!AGENT_LEVELS.includes(level as AgentLevel)) {
			throw new AgentPermissionError("UNKNOWN_ROW", `"${String(level)}" is not a level. Use off, ask or allow.`);
		}
		if (isLocked(key as AgentPermissionKind) && level === "allow") {
			throw new AgentPermissionError(
				"LOCKED",
				"Sending, signing, filing and deleting always ask first. They cannot be set to Allow.",
			);
		}
	}
	return settings.setAgentPermissions(patch);
}

export async function getInstructions(): Promise<AgentInstructions> {
	return settings.getAgentInstructions();
}

export async function setInstructions(instructions: AgentInstructions): Promise<AgentInstructions> {
	return settings.setAgentInstructions(instructions);
}

export type Verdict = "run" | "park";

export interface GateInput {
	name: string;
	readOnly: boolean;
	source: AgentActionSource;
}

const LABELS: Record<AgentPermissionKind, string> = Object.fromEntries(
	PERMISSION_ROWS.map((row) => [row.kind, row.label]),
) as Record<AgentPermissionKind, string>;

/**
 * Decides what happens to a call. The only place that does.
 *
 * Order matters and each step is a rule from the amendment:
 * 1. the tool must be classified;
 * 2. a row that is Off refuses, except the follow-up tools;
 * 3. a locked row parks, whatever the level says;
 * 4. an automation parks anything that is not a plain read, because it is
 *    unattended and a level of Allow was chosen for a person asking, not for
 *    a timer;
 * 5. otherwise Allow runs and Ask first parks.
 */
export async function gate(input: GateInput): Promise<Verdict> {
	const kind = rowOf(input.name);
	if (FOLLOW_UP_TOOLS.has(input.name)) return "run";

	if (input.source === "automation" && isForbiddenInAutomation(input.name)) {
		throw new AgentPermissionError(
			"NOT_FOR_AUTOMATIONS",
			"An automation cannot add, change or remove a mailbox rule. A person does that in Juno, or approves an agent's request for it.",
		);
	}

	const levels = await settings.getAgentPermissions();
	const level = levels[kind];

	if (level === "off") {
		throw new AgentPermissionError(
			"TURNED_OFF",
			`${LABELS[kind]}: turned off under Settings > MCP > Permissions.`,
		);
	}
	if (isLocked(kind)) return "park";
	if (input.source === "automation" && kind !== "read") return "park";
	return level === "allow" ? "run" : "park";
}

/**
 * A tool an automation may not call, parked or not: the ones that write a mailbox
 * rule. A rule files mail on its own, so an automation that could add or change
 * one would be an unattended way to give itself the permission to file, which
 * is what the approval gate exists to prevent (decision 64). Reading rules is
 * fine. Derived from the row, so a rule tool added later is covered without
 * being listed here.
 */
export function isForbiddenInAutomation(toolName: string): boolean {
	return toolName.startsWith("mail.rules.") && ROW_OF.get(toolName) !== "read";
}

export interface GrantCheckInput {
	name: string;
	args: Record<string, unknown>;
	source: AgentActionSource;
	/** The MCP connection that made the call. */
	connectionId?: string | null;
}

/**
 * A live grant that covers a call the gate parked, with its place taken.
 *
 * Called by the host only after `gate` said "park" and after the tool's own
 * `prepare` accepted the call, so a grant never stretches over a request that
 * could not run, and never over a row that is Off (the gate refuses that
 * first). The never-list and automations are refused inside `match`, which is
 * the same check the grant was made under (decision 96).
 */
export async function grantCovering(input: GrantCheckInput): Promise<string | null> {
	const covering = await grants.match({
		toolName: input.name,
		row: rowOf(input.name),
		args: input.args,
		connectionId: input.connectionId,
		source: input.source,
	});
	return covering?.id ?? null;
}

/** True for a tool in a row that can never be Allow. False for one nobody classified. */
export function isLockedTool(toolName: string): boolean {
	const kind = ROW_OF.get(toolName);
	return kind !== undefined && isLocked(kind);
}

/** What the permissions page draws. */
export async function permissionsView(): Promise<AgentPermissionsView> {
	return { rows: rows(), levels: await getPermissions() };
}

export async function setPermissionsView(patch: Partial<AgentPermissions>): Promise<AgentPermissionsView> {
	await setPermissions(patch);
	return permissionsView();
}

/** What the instructions page draws. */
export async function instructionsView(): Promise<AgentInstructionsView> {
	return {
		instructions: await getInstructions(),
		areas: INSTRUCTION_AREAS.map((area) => ({ ...area })),
		maxLength: MAX_INSTRUCTION_LENGTH,
	};
}

export async function setInstructionsView(instructions: AgentInstructions): Promise<AgentInstructionsView> {
	await setInstructions(instructions);
	return instructionsView();
}
