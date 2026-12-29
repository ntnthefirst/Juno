/**
 * The agent's view of a project.
 *
 * It can read and write the records: the project, the places it lives, and the
 * files attached to it. It cannot write or run a command, and there is
 * deliberately no tool that does either (decision 35). A command is a raw shell
 * statement, which .claude/rules/mcp.md section 7 says a tool does not take,
 * and a pair of tools that writes one and runs one is a remote shell with an
 * approval dialog in front of it asking a person to read a command line and
 * guess. `projects.list_commands` is read-only so an agent can still say what a
 * project is started with.
 */
import type {
	AmountDueInput,
	AmountDuePatch,
	PaymentTone,
	ProjectAssetPatch,
	ProjectInput,
	ProjectLinkInput,
	ProjectLinkPatch,
	ProjectPatch,
	ProjectTimelineKind,
} from "../../shared/types";
import * as amountsDue from "../services/amounts-due";
import * as assets from "../services/project-assets";
import * as commands from "../services/project-commands";
import * as links from "../services/project-links";
import * as projectProfile from "../services/project-profile";
import * as timeline from "../services/project-timeline";
import * as projects from "../services/projects";
import type { ToolDescriptor } from "./types";

const manyIds: Record<string, unknown> = {
	type: "object",
	properties: {
		project_ids: {
			type: "array",
			items: { type: "string" },
			minItems: 1,
			maxItems: 500,
			description: "The projects' ids, from projects.list. At most 500.",
		},
	},
	required: ["project_ids"],
	additionalProperties: false,
};

const FIELDS = {
	name: "name",
	client_id: "clientId",
	status_id: "statusId",
	description: "description",
	starts_on: "startsOn",
	due_on: "dueOn",
	agreed_value_cents: "agreedValueCents",
	estimated_minutes: "estimatedMinutes",
	notes: "notes",
	local_path: "localPath",
} as const;

function fields(args: Record<string, unknown>): Record<string, unknown> {
	const mapped: Record<string, unknown> = {};
	for (const [argument, column] of Object.entries(FIELDS)) {
		if (argument in args) mapped[column] = args[argument];
	}
	return mapped;
}

const AMOUNT_ID = { type: "string", description: "The amount's id, from projects.amounts_due.list." };

const AMOUNT_FIELDS: Record<string, unknown> = {
	label: { type: ["string", "null"], description: "What it is for, or their reference." },
	amount_cents: { type: "integer", description: "Whole cents above zero. 1250,00 is 125000." },
	currency: { type: "string", description: "Three letters. EUR when left out." },
	due_on: { type: "string", description: "Due date, YYYY-MM-DD." },
	payment_link: { type: ["string", "null"], description: "The owner's own https payment link." },
};

function amountFields(args: Record<string, unknown>): AmountDuePatch {
	const patch: Record<string, unknown> = {};
	const names = { label: "label", amount_cents: "amountCents", currency: "currency", due_on: "dueOn", payment_link: "paymentLink" };
	for (const [argument, field] of Object.entries(names)) {
		if (argument in args) patch[field] = args[argument];
	}
	return patch as AmountDuePatch;
}

const writableProperties: Record<string, unknown> = {
	client_id: {
		type: ["string", "null"],
		description:
			"Id of the client this work is for. Null for work that is not for a client, which is allowed.",
	},
	status_id: {
		type: ["string", "null"],
		description: "Id of an item in the project_status reference set.",
	},
	description: { type: ["string", "null"], description: "What the work is." },
	starts_on: {
		type: ["string", "null"],
		description: "Start date as YYYY-MM-DD. A calendar date, not a timestamp.",
	},
	due_on: {
		type: ["string", "null"],
		description: "Due date as YYYY-MM-DD. A calendar date, not a timestamp.",
	},
	agreed_value_cents: {
		type: ["integer", "null"],
		description: "Agreed value in whole euro cents. 1250,00 EUR is 125000.",
	},
	estimated_minutes: {
		type: ["integer", "null"],
		description: "Whole minutes the work is expected to take. 14 h is 840.",
	},
	notes: { type: ["string", "null"], description: "Free text notes about the project." },
	local_path: {
		type: ["string", "null"],
		description:
			"Full path to the project's folder on this machine. The folder has to exist. Juno reads it and never writes to it.",
	},
};

const LINK_KINDS = ["github", "figma", "website", "design", "docs", "folder", "other"];

export const projectTools: ToolDescriptor[] = [
	{
		name: "projects.list",
		title: "List projects",
		description:
			"List projects with the client name and status resolved, plus how many files, links and commands each one has. Filter by client, by status, or to the projects with no client at all.",
		readOnly: true,
		requiresConfirmation: false,
		inputSchema: {
			type: "object",
			properties: {
				client_id: { type: "string", description: "Only projects for this client." },
				status_id: {
					type: ["string", "null"],
					description: "Only projects with this status. Null means projects with no status.",
				},
				unassigned: {
					type: "boolean",
					description:
						"True lists only the projects that belong to no client. False lists only those that belong to one.",
				},
			},
			additionalProperties: false,
		},
		handler: (args) =>
			projects.list({
				clientId: args.client_id as string | undefined,
				statusId: args.status_id as string | null | undefined,
				unassigned: args.unassigned as boolean | undefined,
			}),
	},
	{
		name: "projects.get",
		title: "Get a project",
		description:
			"Read one project by id. Returns null when the project does not exist or was deleted.",
		readOnly: true,
		requiresConfirmation: false,
		inputSchema: {
			type: "object",
			properties: { project_id: { type: "string", description: "The project's id." } },
			required: ["project_id"],
			additionalProperties: false,
		},
		handler: (args) => projects.get(args.project_id as string),
	},
	{
		name: "projects.get_full",
		title: "Read a project with what belongs to it",
		description:
			"One project with everything attached, in one call: the row, its client's name and its status as it " +
			"reads, its links, its amounts due, where its files are kept, its files by name (at most 25; total is the real count) " +
			"and how many documents, mail conversations and start commands it has. Use it instead of " +
			"projects.get, projects.list_links, projects.get_storage and projects.list_assets. Null when the " +
			"project does not exist or was deleted.",
		readOnly: true,
		requiresConfirmation: false,
		inputSchema: {
			type: "object",
			properties: { project_id: { type: "string", description: "The project's id." } },
			required: ["project_id"],
			additionalProperties: false,
		},
		handler: (args) => projectProfile.full(args.project_id as string),
	},
	{
		name: "projects.create",
		title: "Create a project",
		description:
			"Create a project. It may belong to a client, and need not: work a business does for itself is a project too. Find a client id with clients.list first; this tool does not resolve names.",
		readOnly: false,
		requiresConfirmation: true,
		inputSchema: {
			type: "object",
			properties: {
				name: { type: "string", description: "Short name for the piece of work." },
				...writableProperties,
			},
			required: ["name"],
			additionalProperties: false,
		},
		handler: (args) => projects.create(fields(args) as ProjectInput),
	},
	{
		name: "projects.update",
		title: "Update a project",
		description:
			"Change one or more fields on a project. Fields left out are untouched; pass null to clear one. Where the project keeps its files is not a field here: it moves them, so it belongs to a person in the app.",
		readOnly: false,
		requiresConfirmation: true,
		inputSchema: {
			type: "object",
			properties: {
				project_id: { type: "string", description: "The project's id." },
				name: { type: "string", description: "Short name for the piece of work." },
				...writableProperties,
			},
			required: ["project_id"],
			additionalProperties: false,
		},
		handler: (args) => projects.update(args.project_id as string, fields(args) as ProjectPatch),
	},
	{
		name: "projects.delete",
		title: "Delete a project",
		description:
			"Soft delete a project. The row stays in the database and can be restored with projects.restore. Its files stay on disk either way.",
		readOnly: false,
		requiresConfirmation: true,
		inputSchema: {
			type: "object",
			properties: { project_id: { type: "string", description: "The project's id." } },
			required: ["project_id"],
			additionalProperties: false,
		},
		handler: (args) => projects.remove(args.project_id as string),
	},
	{
		name: "projects.restore",
		title: "Restore a project",
		description: "Bring a soft-deleted project back. Fails if the project was never deleted.",
		readOnly: false,
		requiresConfirmation: true,
		inputSchema: {
			type: "object",
			properties: { project_id: { type: "string", description: "The project's id." } },
			required: ["project_id"],
			additionalProperties: false,
		},
		handler: (args) => projects.restore(args.project_id as string),
	},
	{
		name: "projects.timeline",
		title: "A project's timeline",
		description:
			"What has happened on a project, newest first: status changes, linked mail, documents sent and signed, time entries, and when it was created. Read from the records themselves.",
		readOnly: true,
		requiresConfirmation: false,
		inputSchema: {
			type: "object",
			properties: {
				project_id: { type: "string", description: "The id of the project." },
				kinds: {
					type: "array",
					items: { type: "string", enum: ["status", "mail", "quote", "time", "contract", "created", "folder"] },
					description: "Only these kinds. Left out, all of them.",
				},
				limit: { type: "integer", description: "At most this many entries. Default 100, at most 300." },
			},
			required: ["project_id"],
			additionalProperties: false,
		},
		handler: (args) =>
			timeline.timeline({
				projectId: args.project_id as string,
				...(Array.isArray(args.kinds) ? { kinds: args.kinds as ProjectTimelineKind[] } : {}),
				...(typeof args.limit === "number" ? { limit: args.limit } : {}),
			}),
	},
	{
		name: "projects.archive",
		title: "Archive a project",
		description:
			"Sets the status of the project to Archived, adding that status the first time. The project stays where it is and can be given another status later.",
		readOnly: false,
		requiresConfirmation: true,
		inputSchema: {
			type: "object",
			properties: { project_id: { type: "string", description: "The id of the project." } },
			required: ["project_id"],
			additionalProperties: false,
		},
		handler: (args) => projects.archive(args.project_id as string),
	},
	{
		name: "projects.archive_many",
		title: "Archive several projects",
		description:
			"Set each project's status to Archived, in one go, adding that status the first time. A deleted project is left alone. Every id must be a project's, or nothing changes. Returns the projects it archived.",
		readOnly: false,
		requiresConfirmation: true,
		inputSchema: manyIds,
		prepare: async (args) => projects.reviewMany("archive", args.project_ids as string[]),
		handler: (args) => projects.archiveMany(args.project_ids as string[]),
	},
	{
		name: "projects.delete_many",
		title: "Delete several projects",
		description:
			"Soft delete each project, in one go, as one request listing every project. A project already deleted is left alone. Every id must be a project's, or nothing changes. Undo with projects.restore_many.",
		readOnly: false,
		requiresConfirmation: true,
		inputSchema: manyIds,
		prepare: async (args) => projects.reviewMany("delete", args.project_ids as string[]),
		handler: (args) => projects.removeMany(args.project_ids as string[]),
	},
	{
		name: "projects.restore_many",
		title: "Restore several projects",
		description:
			"Bring each soft-deleted project back, in one go. A project that is not deleted is left alone. Every id must be a project's, or nothing changes.",
		readOnly: false,
		requiresConfirmation: true,
		inputSchema: manyIds,
		prepare: async (args) => projects.reviewMany("restore", args.project_ids as string[]),
		handler: (args) => projects.restoreMany(args.project_ids as string[]),
	},
	{
		name: "projects.get_storage",
		title: "Where a project keeps its files",
		description:
			"The folder a project's own files are kept in, whether it is the app's folder or one the owner chose, and how much is in it. Read-only: moving the folder copies files, so it is done by a person in the app.",
		readOnly: true,
		requiresConfirmation: false,
		inputSchema: {
			type: "object",
			properties: { project_id: { type: "string", description: "The project's id." } },
			required: ["project_id"],
			additionalProperties: false,
		},
		handler: (args) => projects.storage(args.project_id as string),
	},

	{
		name: "projects.amounts_due.list",
		title: "What is owed on a project",
		description:
			"The amounts noted on one project, paid ones included, soonest due first, with state and days late. " +
			"A note of what a client owes, not an invoice.",
		readOnly: true,
		requiresConfirmation: false,
		inputSchema: {
			type: "object",
			properties: { project_id: { type: "string", description: "The project's id." } },
			required: ["project_id"],
			additionalProperties: false,
		},
		handler: (args) => amountsDue.listForProject(args.project_id as string),
	},
	{
		name: "projects.amounts_due.list_open",
		title: "What clients still owe",
		description: "Unpaid amounts across every project, with project and client, soonest due first.",
		readOnly: true,
		requiresConfirmation: false,
		inputSchema: {
			type: "object",
			properties: { overdue_only: { type: "boolean", description: "Only those past their due date." } },
			additionalProperties: false,
		},
		handler: (args) => amountsDue.listOpen({ overdueOnly: args.overdue_only === true }),
	},
	{
		name: "projects.amounts_due.create",
		title: "Note an amount due",
		description:
			"Note what a client still owes on a project. It issues no invoice. The project needs a client.",
		readOnly: false,
		requiresConfirmation: true,
		inputSchema: {
			type: "object",
			properties: { project_id: { type: "string" }, ...AMOUNT_FIELDS },
			required: ["project_id", "amount_cents", "due_on"],
			additionalProperties: false,
		},
		handler: (args) =>
			amountsDue.create({
				...amountFields(args),
				projectId: args.project_id as string,
			} as AmountDueInput),
	},
	{
		name: "projects.amounts_due.update",
		title: "Change an amount due",
		description: "Change one amount. Fields left out are untouched.",
		readOnly: false,
		requiresConfirmation: true,
		inputSchema: {
			type: "object",
			properties: { id: AMOUNT_ID, ...AMOUNT_FIELDS },
			required: ["id"],
			additionalProperties: false,
		},
		handler: (args) => amountsDue.update(args.id as string, amountFields(args)),
	},
	{
		name: "projects.amounts_due.mark_paid",
		title: "Mark an amount paid",
		description: "Record that the client paid. Juno moves no money.",
		readOnly: false,
		requiresConfirmation: true,
		inputSchema: {
			type: "object",
			properties: { id: AMOUNT_ID, paid_on: { type: "string", description: "YYYY-MM-DD. Today when left out." } },
			required: ["id"],
			additionalProperties: false,
		},
		handler: (args) => amountsDue.markPaid(args.id as string, args.paid_on as string | undefined),
	},
	{
		name: "projects.amounts_due.reopen",
		title: "Reopen an amount",
		description: "Mark a paid amount as unpaid again.",
		readOnly: false,
		requiresConfirmation: true,
		inputSchema: { type: "object", properties: { id: AMOUNT_ID }, required: ["id"], additionalProperties: false },
		handler: (args) => amountsDue.reopen(args.id as string),
	},
	{
		name: "projects.amounts_due.remove",
		title: "Delete an amount due",
		description: "Soft delete one amount.",
		readOnly: false,
		requiresConfirmation: true,
		inputSchema: { type: "object", properties: { id: AMOUNT_ID }, required: ["id"], additionalProperties: false },
		handler: (args) => amountsDue.remove(args.id as string),
	},
	{
		name: "projects.amounts_due.draft_reminder",
		title: "Write a payment reminder",
		description:
			"Writes a plain Dutch draft to the client's main email asking for one unpaid amount, and opens it for " +
			"a person. Nothing is sent: ask with mail.send. friendly is the first reminder, firm the second, " +
			"final the last.",
		readOnly: false,
		requiresConfirmation: false,
		inputSchema: {
			type: "object",
			properties: {
				id: AMOUNT_ID,
				tone: { type: "string", enum: amountsDue.PAYMENT_TONES },
				account_id: { type: "string", description: "A mail account. The first that can send when left out." },
			},
			required: ["id", "tone"],
			additionalProperties: false,
		},
		handler: (args) =>
			amountsDue.draftReminder(args.id as string, {
				tone: args.tone as PaymentTone,
				accountId: args.account_id as string | undefined,
				actor: "agent",
			}),
	},

	{
		name: "projects.list_links",
		title: "List a project's links",
		description:
			"The places a project lives that are not files: repositories, design files, staging addresses, folders on this machine.",
		readOnly: true,
		requiresConfirmation: false,
		inputSchema: {
			type: "object",
			properties: { project_id: { type: "string", description: "The project's id." } },
			required: ["project_id"],
			additionalProperties: false,
		},
		handler: (args) => links.listForProject(args.project_id as string),
	},
	{
		name: "projects.create_link",
		title: "Add a link to a project",
		description:
			"Add a place the project lives. The target is an https address or the full path to a folder on this machine. Other protocols are refused, because a link opens in the browser.",
		readOnly: false,
		requiresConfirmation: true,
		inputSchema: {
			type: "object",
			properties: {
				project_id: { type: "string", description: "The project's id." },
				label: { type: "string", description: "What to call it: Repository, Designs, Staging." },
				target: {
					type: "string",
					description:
						"An https address, or the full path to a folder on this machine. Nothing else.",
				},
				kind: {
					type: "string",
					enum: LINK_KINDS,
					description: "Picks the icon. Left out, it is worked out from the target.",
				},
				notes: { type: ["string", "null"], description: "Anything worth saying about it." },
			},
			required: ["project_id", "label", "target"],
			additionalProperties: false,
		},
		handler: (args) =>
			links.create({
				projectId: args.project_id as string,
				label: args.label as string,
				target: args.target as string,
				kind: args.kind as ProjectLinkInput["kind"],
				notes: (args.notes as string | null | undefined) ?? null,
			}),
	},
	{
		name: "projects.update_link",
		title: "Change a project's link",
		description: "Change the name, target, kind or notes of one link. Fields left out are untouched.",
		readOnly: false,
		requiresConfirmation: true,
		inputSchema: {
			type: "object",
			properties: {
				link_id: { type: "string", description: "The link's id, from projects.list_links." },
				label: { type: "string", description: "What to call it." },
				target: { type: "string", description: "An https address, or a full folder path." },
				kind: { type: "string", enum: LINK_KINDS, description: "Picks the icon." },
				notes: { type: ["string", "null"], description: "Anything worth saying about it." },
			},
			required: ["link_id"],
			additionalProperties: false,
		},
		handler: (args) => {
			const patch: ProjectLinkPatch = {};
			if ("label" in args) patch.label = args.label as string;
			if ("target" in args) patch.target = args.target as string;
			if ("kind" in args) patch.kind = args.kind as ProjectLinkPatch["kind"];
			if ("notes" in args) patch.notes = args.notes as string | null;
			return links.update(args.link_id as string, patch);
		},
	},
	{
		name: "projects.delete_link",
		title: "Remove a project's link",
		description: "Soft delete one link. The thing it pointed at is not touched.",
		readOnly: false,
		requiresConfirmation: true,
		inputSchema: {
			type: "object",
			properties: { link_id: { type: "string", description: "The link's id." } },
			required: ["link_id"],
			additionalProperties: false,
		},
		handler: (args) => links.remove(args.link_id as string),
	},

	{
		name: "projects.list_assets",
		title: "List a project's files",
		description:
			"The files attached to a project, with their size, kind and where each one actually is. A managed file was copied into the project's folder; a linked one stayed where it was. This returns the records, never the contents.",
		readOnly: true,
		requiresConfirmation: false,
		inputSchema: {
			type: "object",
			properties: { project_id: { type: "string", description: "The project's id." } },
			required: ["project_id"],
			additionalProperties: false,
		},
		handler: (args) => assets.listForProject(args.project_id as string),
	},
	{
		name: "projects.add_file_from_mail",
		title: "File a mail attachment under a project",
		description:
			"Copies an attachment of a received message into a project's files: the photos of a room, the " +
			"measurements, the logo a client sent. Named as it arrived. A PDF that is paperwork, such as a " +
			"signed contract, belongs in documents instead (documents.import works from a file).",
		readOnly: false,
		requiresConfirmation: true,
		inputSchema: {
			type: "object",
			properties: {
				project_id: { type: "string", description: "The project's id, from projects.list." },
				attachment_id: { type: "string", description: "The attachment's id, from mail.messages.get." },
			},
			required: ["project_id", "attachment_id"],
			additionalProperties: false,
		},
		handler: (args) => assets.addFromMailAttachment(String(args.project_id), String(args.attachment_id)),
	},
	{
		name: "projects.update_asset",
		title: "Rename or caption a project file",
		description:
			"Change the name a file is shown under, or its caption. The file on disk keeps the name it was saved with. Adding a file from this machine is not a tool: picking one is a person's job. An attachment of a received mail is added with projects.add_file_from_mail.",
		readOnly: false,
		requiresConfirmation: true,
		inputSchema: {
			type: "object",
			properties: {
				asset_id: { type: "string", description: "The file's id, from projects.list_assets." },
				file_name: { type: "string", description: "What to call it on screen." },
				caption: { type: ["string", "null"], description: "A line saying what it shows." },
			},
			required: ["asset_id"],
			additionalProperties: false,
		},
		handler: (args) => {
			const patch: ProjectAssetPatch = {};
			if ("file_name" in args) patch.fileName = args.file_name as string;
			if ("caption" in args) patch.caption = args.caption as string | null;
			return assets.update(args.asset_id as string, patch);
		},
	},
	{
		name: "projects.delete_asset",
		title: "Remove a file from a project",
		description:
			"Soft delete the record. The file itself stays on disk, so this can be undone in the app; a linked file is never touched at all.",
		readOnly: false,
		requiresConfirmation: true,
		inputSchema: {
			type: "object",
			properties: { asset_id: { type: "string", description: "The file's id." } },
			required: ["asset_id"],
			additionalProperties: false,
		},
		handler: (args) => assets.remove(args.asset_id as string),
	},
	{
		name: "projects.set_cover",
		title: "Pick the image shown on a project's card",
		description:
			"Choose which of a project's images the card shows. Pass null to go back to the first one.",
		readOnly: false,
		requiresConfirmation: true,
		inputSchema: {
			type: "object",
			properties: {
				project_id: { type: "string", description: "The project's id." },
				asset_id: {
					type: ["string", "null"],
					description: "An image belonging to this project, or null to clear the choice.",
				},
			},
			required: ["project_id", "asset_id"],
			additionalProperties: false,
		},
		handler: (args) =>
			projects.setCover(args.project_id as string, args.asset_id as string | null),
	},

	{
		name: "projects.list_commands",
		title: "List a project's commands",
		description:
			"What a project is started with: the label, the command line and the folder it runs in. Read-only, and it is the only command tool there is. Writing or running one is a person's job in the app, because a command runs in a real shell with the owner's privileges.",
		readOnly: true,
		requiresConfirmation: false,
		inputSchema: {
			type: "object",
			properties: { project_id: { type: "string", description: "The project's id." } },
			required: ["project_id"],
			additionalProperties: false,
		},
		handler: (args) => commands.listForProject(args.project_id as string),
	},
];
