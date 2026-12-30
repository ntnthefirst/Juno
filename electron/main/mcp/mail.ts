import { MAIL_PROVIDERS } from "../../shared/mail-providers";
import type {
	MailAccountPatch,
	MailProviderId,
	MailSecurity,
	MailSpecialUse,
	MailThreadIdsQuery,
	MailThreadListQuery,
} from "../../shared/types";
import * as accounts from "../services/mail-accounts";
import { guess as guessAutoconfig, resolveByMx } from "../services/mail-autoconfig";
import * as folders from "../services/mail-folders";
import * as recipients from "../services/mail-recipients";
import * as sync from "../services/mail-sync";
import * as snoozes from "../services/mail-snooze";
import * as threads from "../services/mail-threads";
import * as watches from "../services/mail-watches";
import type { ToolDescriptor } from "./types";

/**
 * Mail tools. Read-only against the server, always: phase 3 writes nothing
 * back, and the source interface has no method that could.
 *
 * What is deliberately not here:
 * - **No tool returns a password**, masked or otherwise, and there is no
 *   `mail.accounts.get_credential`. `mail.accounts.create` takes one and that
 *   is the only direction it travels.
 * - **No Microsoft sign-in.** An agent adds password accounts only. Signing
 *   in to Microsoft happens in a person's browser, started from Settings, and
 *   no tool starts one, finishes one or hands back a token (security.md
 *   section 9). `mail.accounts.create` has no way to pass a sign-in.
 * - **No raw HTML.** The body tool returns the text and the sanitised
 *   metadata; the rendered document is served to the reader's frame and to
 *   nothing else.
 * - **No attachment bytes.** An agent learns that a file exists and what it is
 *   called here. Its words come from documents.preview and its picture from
 *   documents.view, both by id and both bounded (decision 87).
 *
 * `mail.sync` is side-effectful in the sense that it writes local rows, and
 * harmless in every other: it is the one write here that needs no confirmation.
 */

const SECURITIES: MailSecurity[] = ["tls", "starttls"];

const SPECIAL_USES: MailSpecialUse[] = ["inbox", "sent", "drafts", "trash", "junk", "archive"];

/** The filters mail.threads.list and mail.threads.list_ids share, so the two cannot drift apart. */
const THREAD_FILTERS = {
	account_id: { type: "string" },
	folder_id: { type: "string" },
	folder_use: {
		type: "string",
		enum: SPECIAL_USES,
		description: "Every folder of this kind, across accounts: inbox for every inbox.",
	},
	client_id: { type: "string" },
	project_id: { type: "string", description: "Only conversations filed under this project." },
	search: { type: "string", description: "Words to find. The last one matches as a prefix." },
	unread_only: { type: "boolean" },
	flagged_only: { type: "boolean" },
	with_attachments: { type: "boolean" },
	from_address: { type: "string", description: "One address. Matches a thread that address wrote to or was written to." },
	since: { type: "string", description: "Last message on or after this date, YYYY-MM-DD." },
	until: { type: "string", description: "Last message on or before this date, YYYY-MM-DD." },
};

function threadFilters(args: Record<string, unknown>): MailThreadIdsQuery {
	return {
		...(args.account_id !== undefined ? { accountId: String(args.account_id) } : {}),
		...(args.folder_id !== undefined ? { folderId: String(args.folder_id) } : {}),
		...(args.folder_use !== undefined ? { folderSpecialUse: String(args.folder_use) as MailSpecialUse } : {}),
		...(args.client_id !== undefined ? { clientId: String(args.client_id) } : {}),
		...(args.project_id !== undefined ? { projectId: String(args.project_id) } : {}),
		...(args.search !== undefined ? { search: String(args.search) } : {}),
		...(args.unread_only !== undefined ? { unreadOnly: Boolean(args.unread_only) } : {}),
		...(args.flagged_only !== undefined ? { flaggedOnly: Boolean(args.flagged_only) } : {}),
		...(args.with_attachments !== undefined ? { withAttachments: Boolean(args.with_attachments) } : {}),
		...(args.from_address !== undefined ? { fromAddress: String(args.from_address) } : {}),
		...(args.since !== undefined ? { since: String(args.since) } : {}),
		...(args.until !== undefined ? { until: String(args.until) } : {}),
	};
}

export const mailTools: ToolDescriptor[] = [
	{
		name: "mail.accounts.list",
		title: "List mail accounts",
		description:
			"Every configured IMAP account with its server, sync settings, last sync time and last error. Never a password.",
		readOnly: true,
		requiresConfirmation: false,
		inputSchema: { type: "object", properties: {}, additionalProperties: false },
		handler: async () => accounts.list(),
	},
	{
		name: "mail.accounts.create",
		title: "Add a mail account",
		description:
			"Adds an IMAP account that signs in with a password. The password is stored in the operating " +
			"system keychain and cannot be read back through any tool. Test the settings first with " +
			"mail.accounts.test. Outlook.com and Microsoft 365 accept no password: the owner adds those " +
			"in Settings, Mail, Accounts, by signing in to Microsoft.",
		readOnly: false,
		requiresConfirmation: true,
		inputSchema: {
			type: "object",
			properties: {
				email: { type: "string", description: "The address, like hallo@obet.be." },
				label: { type: "string", description: "What to call it. Defaults to the address." },
				imap_host: { type: "string", description: "Hostname only, like imap.example.be." },
				imap_port: { type: "integer", description: "993 for tls, 143 for starttls." },
				imap_security: { type: "string", enum: SECURITIES },
				username: { type: "string", description: "Defaults to the address." },
				password: { type: "string" },
				horizon_days: {
					type: "integer",
					minimum: 1,
					maximum: 3650,
					description: "How far back the first sync of a folder reaches. Default 90.",
				},
				sync_interval_minutes: { type: "integer", minimum: 1, maximum: 1440 },
			},
			required: ["email", "imap_host", "password"],
			additionalProperties: false,
		},
		handler: async (args) =>
			accounts.create({
				email: String(args.email),
				imapHost: String(args.imap_host),
				password: String(args.password),
				...(args.label !== undefined ? { label: String(args.label) } : {}),
				...(args.imap_port !== undefined ? { imapPort: Number(args.imap_port) } : {}),
				...(args.imap_security !== undefined ? { imapSecurity: args.imap_security as MailSecurity } : {}),
				...(args.username !== undefined ? { username: String(args.username) } : {}),
				...(args.horizon_days !== undefined ? { horizonDays: Number(args.horizon_days) } : {}),
				...(args.sync_interval_minutes !== undefined
					? { syncIntervalMinutes: Number(args.sync_interval_minutes) }
					: {}),
			}),
	},
	{
		name: "mail.accounts.update",
		title: "Edit a mail account",
		description:
			"Changes the settings of an account. A new password replaces the stored one. signature is plain text.",
		readOnly: false,
		requiresConfirmation: true,
		inputSchema: {
			type: "object",
			properties: {
				id: { type: "string" },
				email: { type: "string" },
				label: { type: "string" },
				imap_host: { type: "string" },
				imap_port: { type: "integer" },
				imap_security: { type: "string", enum: SECURITIES },
				username: { type: "string" },
				password: { type: "string" },
				horizon_days: { type: "integer", minimum: 1, maximum: 3650 },
				sync_interval_minutes: { type: "integer", minimum: 1, maximum: 1440 },
				sync_enabled: { type: "boolean" },
				signature: { type: "string" },
			},
			required: ["id"],
			additionalProperties: false,
		},
		handler: async (args) => {
			const patch: MailAccountPatch = {
				...(args.email !== undefined ? { email: String(args.email) } : {}),
				...(args.label !== undefined ? { label: String(args.label) } : {}),
				...(args.imap_host !== undefined ? { imapHost: String(args.imap_host) } : {}),
				...(args.imap_port !== undefined ? { imapPort: Number(args.imap_port) } : {}),
				...(args.imap_security !== undefined ? { imapSecurity: args.imap_security as MailSecurity } : {}),
				...(args.username !== undefined ? { username: String(args.username) } : {}),
				...(args.password !== undefined ? { password: String(args.password) } : {}),
				...(args.horizon_days !== undefined ? { horizonDays: Number(args.horizon_days) } : {}),
				...(args.sync_interval_minutes !== undefined
					? { syncIntervalMinutes: Number(args.sync_interval_minutes) }
					: {}),
				...(args.sync_enabled !== undefined ? { syncEnabled: Boolean(args.sync_enabled) } : {}),
				...(args.signature !== undefined ? { signature: String(args.signature) } : {}),
			};
			return accounts.update(String(args.id), patch);
		},
	},
	{
		name: "mail.accounts.remove",
		title: "Remove a mail account",
		description:
			"Removes an account and forgets its password. The messages already pulled stay on this machine.",
		readOnly: false,
		requiresConfirmation: true,
		inputSchema: {
			type: "object",
			properties: { id: { type: "string" } },
			required: ["id"],
			additionalProperties: false,
		},
		handler: async (args) => accounts.remove(String(args.id)),
	},
	// There is no purge tool, on purpose: deleting a removed account's stored mail
	// is a person's confirmed decision in Settings, never an agent's (data.md section 6).
	{
		name: "mail.accounts.guess",
		title: "Guess mail server settings",
		description:
			"Server settings for an email address, from a table of known providers and otherwise from " +
			"the imap./smtp. convention. Nothing is stored and nothing is fetched over the network, so " +
			"this is a suggestion to check with mail.accounts.test, not an answer.",
		readOnly: true,
		requiresConfirmation: false,
		inputSchema: {
			type: "object",
			properties: {
				email: { type: "string", description: "A full address, for example hallo@example.be" },
				provider: {
					type: "string",
					enum: MAIL_PROVIDERS.map((provider) => provider.id),
					description:
						"The provider the mail is at, when the domain does not say so, as for an own domain " +
						"hosted at OVH or Combell. Leave it out to guess from the address alone.",
				},
			},
			required: ["email"],
			additionalProperties: false,
		},
		handler: async (args) =>
			guessAutoconfig(String(args.email), args.provider !== undefined ? (String(args.provider) as MailProviderId) : null),
	},
	{
		name: "mail.accounts.look_up",
		title: "Find the mail host behind a domain",
		description:
			"Asks DNS which servers handle mail for the address's domain, and maps the answer to IMAP " +
			"and SMTP settings. This is what finds a business whose own domain is hosted elsewhere, " +
			"which mail.accounts.guess cannot see. Null means the host is not one Juno recognises. " +
			"Makes a DNS query; stores nothing.",
		readOnly: true,
		requiresConfirmation: false,
		inputSchema: {
			type: "object",
			properties: {
				email: { type: "string", description: "A full address, for example info@example.be" },
			},
			required: ["email"],
			additionalProperties: false,
		},
		handler: async (args) => resolveByMx(String(args.email)),
	},
	{
		name: "mail.accounts.test",
		title: "Test a mail connection",
		description:
			"Connects with the given settings and logs out again without storing anything. With only " +
			"an id, tests an existing account using its stored password. Returns whether it worked and, " +
			"if not, what to change.",
		readOnly: true,
		requiresConfirmation: false,
		inputSchema: {
			type: "object",
			properties: {
				id: { type: "string" },
				imap_host: { type: "string" },
				imap_port: { type: "integer" },
				imap_security: { type: "string", enum: SECURITIES },
				username: { type: "string" },
				password: { type: "string" },
			},
			additionalProperties: false,
		},
		handler: async (args) =>
			accounts.test({
				...(args.id !== undefined ? { id: String(args.id) } : {}),
				...(args.imap_host !== undefined ? { imapHost: String(args.imap_host) } : {}),
				...(args.imap_port !== undefined ? { imapPort: Number(args.imap_port) } : {}),
				...(args.imap_security !== undefined ? { imapSecurity: args.imap_security as MailSecurity } : {}),
				...(args.username !== undefined ? { username: String(args.username) } : {}),
				...(args.password !== undefined ? { password: String(args.password) } : {}),
			}),
	},
	{
		name: "mail.folders.list",
		title: "List folders",
		description:
			"The folders of an account as last seen on the server, with counts and whether each is synced.",
		readOnly: true,
		requiresConfirmation: false,
		inputSchema: {
			type: "object",
			properties: { account_id: { type: "string" } },
			required: ["account_id"],
			additionalProperties: false,
		},
		handler: async (args) => folders.list(String(args.account_id)),
	},
	{
		name: "mail.folders.set_sync",
		title: "Turn a folder's sync on or off",
		description:
			"Whether the next sync pulls this folder. Every folder is pulled unless somebody turned it off.",
		readOnly: false,
		requiresConfirmation: true,
		inputSchema: {
			type: "object",
			properties: { id: { type: "string" }, enabled: { type: "boolean" } },
			required: ["id", "enabled"],
			additionalProperties: false,
		},
		handler: async (args) => folders.setSyncEnabled(String(args.id), Boolean(args.enabled)),
	},
	{
		name: "mail.folders.create",
		title: "Make a folder",
		description:
			"Creates a folder on the mail server and lists it here. Give parent_id to put it inside another folder. " +
			"The name is one segment: it cannot contain the server's path separator.",
		readOnly: false,
		requiresConfirmation: true,
		inputSchema: {
			type: "object",
			properties: {
				account_id: { type: "string" },
				name: { type: "string", description: "What the folder is called, like Facturen." },
				parent_id: { type: "string", description: "The folder it goes inside. Omit for a top-level folder." },
			},
			required: ["account_id", "name"],
			additionalProperties: false,
		},
		handler: async (args) =>
			folders.create({
				accountId: String(args.account_id),
				name: String(args.name),
				...(args.parent_id !== undefined ? { parentId: String(args.parent_id) } : {}),
			}),
	},
	{
		name: "mail.folders.rename",
		title: "Rename a folder",
		description:
			"Renames a folder on the server. Folders inside it come with it. A folder the account needs, " +
			"like Sent or Trash, keeps the server's name and cannot be renamed.",
		readOnly: false,
		requiresConfirmation: true,
		inputSchema: {
			type: "object",
			properties: { id: { type: "string" }, name: { type: "string" } },
			required: ["id", "name"],
			additionalProperties: false,
		},
		handler: async (args) => folders.rename(String(args.id), String(args.name)),
	},
	{
		name: "mail.folders.remove",
		title: "Remove a folder",
		description:
			"Deletes a folder from the mail server with every message in it. There is no undo, on either side, " +
			"so this waits for a person to approve it. A folder with folders inside it is refused.",
		readOnly: false,
		requiresConfirmation: true,
		inputSchema: {
			type: "object",
			properties: { id: { type: "string" } },
			required: ["id"],
			additionalProperties: false,
		},
		handler: async (args) => folders.remove(String(args.id)),
	},
	{
		name: "mail.recipients.suggest",
		title: "Suggest recipients",
		description:
			"Addresses matching what has been typed, from client records, client contacts and mail already on this " +
			"machine. Each one carries every client it belongs to, which can be more than one.",
		readOnly: true,
		requiresConfirmation: false,
		inputSchema: {
			type: "object",
			properties: {
				term: { type: "string", description: "Part of a name or an address. At least two characters." },
				limit: { type: "integer", minimum: 1, maximum: 25 },
			},
			required: ["term"],
			additionalProperties: false,
		},
		handler: async (args) =>
			recipients.suggest(
				String(args.term),
				args.limit === undefined ? {} : { limit: Number(args.limit) },
			),
	},
	{
		name: "mail.recipients.clients_for",
		title: "Which clients these addresses belong to",
		description:
			"The clients a list of addresses resolves to, by client address and by client contact. An address can " +
			"belong to more than one client, and all of them come back.",
		readOnly: true,
		requiresConfirmation: false,
		inputSchema: {
			type: "object",
			properties: {
				addresses: { type: "array", items: { type: "string" }, minItems: 1 },
			},
			required: ["addresses"],
			additionalProperties: false,
		},
		handler: async (args) => recipients.clientsFor((args.addresses as string[]).map(String)),
	},
	{
		name: "mail.sync",
		title: "Sync mail",
		description:
			"Pulls new mail into this machine, for one account or all of them, and waits for the run " +
			"to finish. Reads only: nothing is written to the server. Each run is bounded, so a large " +
			"first sync takes several runs; the status says what remains.",
		readOnly: false,
		requiresConfirmation: false,
		inputSchema: {
			type: "object",
			properties: { account_id: { type: "string", description: "Leave out for every account." } },
			additionalProperties: false,
		},
		handler: async (args) =>
			args.account_id ? [await sync.syncAccount(String(args.account_id))] : sync.syncAll(),
	},
	{
		name: "mail.sync_status",
		title: "Read sync status",
		description: "The state of the last or current sync run per account, including any error.",
		readOnly: true,
		requiresConfirmation: false,
		inputSchema: { type: "object", properties: {}, additionalProperties: false },
		handler: async () => sync.status(),
	},
	{
		name: "mail.threads.list",
		title: "List threads",
		description:
			"Threads newest first, filtered by account, folder, kind of folder, client, project, read state, " +
			"flag, attachments, one address or a date range. With search, a full-text match over subject, body " +
			"and sender, ranked, with a snippet. Pages with before.",
		readOnly: true,
		requiresConfirmation: false,
		inputSchema: {
			type: "object",
			properties: {
				...THREAD_FILTERS,
				snoozed: { type: "boolean", description: "Only snoozed ones, next back first." },
				limit: { type: "integer", minimum: 1, maximum: 500, description: "Default 50." },
				before: {
					type: "string",
					description: "The last_message_at of the last row seen, for the next page.",
				},
				offset: {
					type: "integer",
					minimum: 0,
					description: "Rows to skip, for the next page of a list without a search.",
				},
			},
			additionalProperties: false,
		},
		handler: async (args) => {
			const query: MailThreadListQuery = {
				...threadFilters(args),
				...(args.snoozed !== undefined ? { snoozed: Boolean(args.snoozed) } : {}),
				...(args.limit !== undefined ? { limit: Number(args.limit) } : {}),
				...(args.before !== undefined ? { before: String(args.before) } : {}),
				...(args.offset !== undefined ? { offset: Number(args.offset) } : {}),
			};
			return threads.listThreads(query);
		},
	},
	{
		name: "mail.threads.list_ids",
		title: "List thread ids",
		description:
			"The id of every thread the same filters as mail.threads.list match, newest first (ranked with " +
			"search), with no paging and no rows. Use it to gather ids for a bulk action. Stops at 20000.",
		readOnly: true,
		requiresConfirmation: false,
		inputSchema: { type: "object", properties: THREAD_FILTERS, additionalProperties: false },
		handler: async (args) => threads.listThreadIds(threadFilters(args)),
	},
	{
		name: "mail.threads.count_drafts",
		title: "Count drafts",
		description:
			"How many rows Drafts lists: the server's draft conversations plus the drafts Juno keeps. " +
			"A message waiting for approval, queued or failed is under Outbox instead; mail.outbox.list with those states lists it. " +
			"The same number the mail sidebar shows beside Drafts. " +
			"Leave account_id out for every account together.",
		readOnly: true,
		requiresConfirmation: false,
		inputSchema: {
			type: "object",
			properties: {
				account_id: { type: "string", description: "The mail account, from mail.accounts.list." },
			},
			additionalProperties: false,
		},
		handler: async (args) => threads.countDrafts(args.account_id !== undefined ? String(args.account_id) : undefined),
	},
	{
		name: "mail.threads.get",
		title: "Read a thread",
		description:
			"A thread with every message's headers, flags and attachment list, oldest first, without " +
			"bodies; mail.threads.get_full includes them. `outgoing` lists what Juno sent into the thread that the " +
			"Sent folder has not returned yet, with its body; it empties by itself after the next sync.",
		readOnly: true,
		requiresConfirmation: false,
		inputSchema: {
			type: "object",
			properties: { id: { type: "string" } },
			required: ["id"],
			additionalProperties: false,
		},
		handler: async (args) => threads.getThread(String(args.id)),
	},
	{
		name: "mail.threads.get_full",
		title: "Read a whole conversation",
		description:
			"A conversation in one call: each message's headers, flags, attachments and body (Markdown if it has HTML, else text). Newest first, 10 a page; nextOffset is the next page's offset or null. A body over max_body_chars says truncated; read it with mail.messages.body. Remote pictures are never loaded.",
		readOnly: true,
		requiresConfirmation: false,
		inputSchema: {
			type: "object",
			properties: {
				id: { type: "string", description: "The thread's id, from mail.threads.list." },
				limit: { type: "integer", minimum: 1, maximum: 25, description: "Messages in this page. Default 10." },
				offset: { type: "integer", minimum: 0, description: "Messages to skip. Use nextOffset of the page before." },
				order: { type: "string", enum: ["newest", "oldest"], description: "Default newest." },
				max_body_chars: {
					type: "integer",
					minimum: 1,
					maximum: 40000,
					description: "Characters of each body. Default 8000.",
				},
			},
			required: ["id"],
			additionalProperties: false,
		},
		handler: async (args) =>
			threads.getThreadFull(String(args.id), {
				...(args.limit !== undefined ? { limit: Number(args.limit) } : {}),
				...(args.offset !== undefined ? { offset: Number(args.offset) } : {}),
				...(args.order === "oldest" || args.order === "newest" ? { order: args.order } : {}),
				...(args.max_body_chars !== undefined ? { maxBodyChars: Number(args.max_body_chars) } : {}),
			}),
	},
	{
		name: "mail.threads.link_client",
		title: "Link a thread to a client",
		description:
			"Records that this thread belongs to a client. A link made this way is kept through every " +
			"later sync, unlike the automatic one made from the sender's address.",
		readOnly: false,
		requiresConfirmation: true,
		inputSchema: {
			type: "object",
			properties: { id: { type: "string" }, client_id: { type: "string" } },
			required: ["id", "client_id"],
			additionalProperties: false,
		},
		handler: async (args) => threads.linkClient(String(args.id), String(args.client_id)),
	},
	{
		name: "mail.threads.unlink_client",
		title: "Unlink a thread from its client",
		description: "Removes the client link, and stops the sync from putting it back.",
		readOnly: false,
		requiresConfirmation: true,
		inputSchema: {
			type: "object",
			properties: { id: { type: "string" } },
			required: ["id"],
			additionalProperties: false,
		},
		handler: async (args) => threads.unlinkClient(String(args.id)),
	},
	{
		name: "mail.threads.snooze",
		title: "Snooze a thread",
		description:
			"Hides a conversation from the inbox until a time; new mail brings it back sooner. Local only.",
		readOnly: false,
		requiresConfirmation: true,
		inputSchema: {
			type: "object",
			properties: {
				id: { type: "string", description: "The thread's id, from mail.threads.list." },
				until: { type: "string", description: "ISO 8601 with its zone, in the future." },
			},
			required: ["id", "until"],
			additionalProperties: false,
		},
		handler: async (args) => snoozes.snooze(String(args.id), String(args.until)),
	},
	{
		name: "mail.threads.wake",
		title: "Wake a snoozed thread",
		description: "Returns a snoozed conversation to the inbox now.",
		readOnly: false,
		requiresConfirmation: true,
		inputSchema: {
			type: "object",
			properties: { id: { type: "string", description: "The thread's id." } },
			required: ["id"],
			additionalProperties: false,
		},
		handler: async (args) => snoozes.wake(String(args.id)),
	},
	{
		name: "mail.watches.list",
		title: "List waits for a reply",
		description:
			"Sent mails awaiting a reply, soonest first; unanswered ones become reminders.",
		readOnly: true,
		requiresConfirmation: false,
		inputSchema: { type: "object", properties: {}, additionalProperties: false },
		handler: async () => watches.list(),
	},
	{
		name: "mail.watches.stop",
		title: "Stop waiting for a reply",
		description: "Ends a wait for a reply, with no reminder.",
		readOnly: false,
		requiresConfirmation: true,
		inputSchema: {
			type: "object",
			properties: { id: { type: "string", description: "From mail.watches.list." } },
			required: ["id"],
			additionalProperties: false,
		},
		handler: async (args) => watches.stop(String(args.id)),
	},
	{
		name: "mail.threads.link_project",
		title: "File a thread under a project",
		description:
			"Files a conversation under a project (projects.list). Its client stays, so a supplier's mail about a client's job can go there. Refused when the thread has a client and the project is another's.",
		readOnly: false,
		requiresConfirmation: true,
		inputSchema: {
			type: "object",
			properties: {
				id: { type: "string", description: "The thread's id, from mail.threads.list." },
				project_id: { type: "string", description: "The project's id, from projects.list." },
			},
			required: ["id", "project_id"],
			additionalProperties: false,
		},
		handler: async (args) => threads.linkProject(String(args.id), String(args.project_id)),
	},
	{
		name: "mail.threads.unlink_project",
		title: "Take a thread off its project",
		description: "Removes the project a conversation is filed under. Its client stays.",
		readOnly: false,
		requiresConfirmation: true,
		inputSchema: {
			type: "object",
			properties: { id: { type: "string", description: "The thread's id." } },
			required: ["id"],
			additionalProperties: false,
		},
		handler: async (args) => threads.linkProject(String(args.id), null),
	},
	{
		name: "mail.messages.get",
		title: "Read a message's headers",
		description: "One message: addresses, subject, dates, flags and attachments. Not the body.",
		readOnly: true,
		requiresConfirmation: false,
		inputSchema: {
			type: "object",
			properties: { id: { type: "string" } },
			required: ["id"],
			additionalProperties: false,
		},
		handler: async (args) => threads.getMessage(String(args.id)),
	},
	{
		name: "mail.messages.body",
		title: "Read a message's body",
		description:
			"A message's plain text, plus Markdown of its HTML body (formatting, links with real targets, quotes, tables as lines; no pictures or hidden content; null without HTML), every link's real target and the count of blocked remote images. Null text: not fetched yet. ids reads several: { items } in order, one body each (Markdown, else text), truncated at max_chars, found false for unknown ids.",
		readOnly: true,
		requiresConfirmation: false,
		inputSchema: {
			type: "object",
			properties: {
				id: { type: "string", description: "One message, for its whole body." },
				ids: {
					type: "array",
					items: { type: "string" },
					minItems: 1,
					maxItems: 20,
					description: "Several messages, at most 20, for a brief of each.",
				},
				max_chars: {
					type: "integer",
					minimum: 1,
					maximum: 40000,
					description: "With ids: characters of each body. Default 8000.",
				},
			},
			additionalProperties: false,
		},
		handler: async (args) =>
			threads.readBodies({
				...(args.id !== undefined ? { id: String(args.id) } : {}),
				...(Array.isArray(args.ids) ? { ids: args.ids as string[] } : {}),
				...(args.max_chars !== undefined ? { maxChars: Number(args.max_chars) } : {}),
			}),
	},
];
