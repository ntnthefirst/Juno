/**
 * The agent's way to hand files to the accountant.
 *
 * `accountant.send` is a send like `mail.send`: it parks under Agent with the
 * address and every file named, and goes out only when a person approves it.
 * Saving the files of a period as a ZIP has no tool, because it needs a folder
 * and no tool takes a path.
 */
import type { AccountantSettingsPatch, AccountantSources } from "../../shared/types";
import * as accountant from "../services/accountant";
import * as handoffs from "../services/accountant-handoffs";
import type { ToolDescriptor } from "./types";

const idList = (description: string) => ({ type: "array", items: { type: "string" }, description });

function sourcesOf(args: Record<string, unknown>): AccountantSources {
	return {
		documentIds: args.document_ids as string[] | undefined,
		versionIds: args.version_ids as string[] | undefined,
		attachmentIds: args.attachment_ids as string[] | undefined,
	};
}

function patchOf(args: Record<string, unknown>): AccountantSettingsPatch {
	return {
		...(args.email !== undefined ? { email: String(args.email) } : {}),
		...(args.label !== undefined ? { label: String(args.label) } : {}),
		...(args.account_id !== undefined ? { accountId: args.account_id as string | null } : {}),
	};
}

export const accountantTools: ToolDescriptor[] = [
	{
		name: "accountant.get_settings",
		title: "Read the accountant settings",
		description:
			"The accountant's email address, what the owner calls it, and the mail account files are sent from " +
			"(null for the first account). An empty email means none is set.",
		readOnly: true,
		requiresConfirmation: false,
		inputSchema: { type: "object", properties: {}, additionalProperties: false },
		handler: () => accountant.getSettings(),
	},
	{
		name: "accountant.set_settings",
		title: "Change the accountant settings",
		description:
			"Sets where files for the accountant go. Fields left out keep their value. This sends nothing.",
		readOnly: false,
		requiresConfirmation: true,
		inputSchema: {
			type: "object",
			properties: {
				email: { type: "string", description: "One inbox address. Empty to remove it." },
				label: { type: "string", description: "What it is called, for example Yuki or Octopus." },
				account_id: {
					type: ["string", "null"],
					description: "The account to send from, from mail.accounts.list. Null for the first.",
				},
			},
			additionalProperties: false,
		},
		prepare: (args) => accountant.reviewSettings(patchOf(args)),
		handler: (args) => accountant.setSettings(patchOf(args)),
	},
	{
		name: "accountant.send",
		title: "Ask to send files to the accountant",
		description:
			"Asks to mail files to the accountant's address, one mail for each file, the file name as subject. " +
			"It does not send: a person approves it in Juno, then each goes through the outbox like any mail. " +
			"Pass at least one of the three lists; a document means its newest file. Refused when no address " +
			"is set or a file is over 20 MB. Juno sends no invoice and keeps no books.",
		readOnly: false,
		requiresConfirmation: true,
		inputSchema: {
			type: "object",
			properties: {
				document_ids: idList("Documents, from documents.list."),
				version_ids: idList("One version of a document, from documents.list_versions."),
				attachment_ids: idList("Files of received mail, from mail.messages.get."),
			},
			additionalProperties: false,
		},
		prepare: (args) => accountant.review(sourcesOf(args)),
		verify: (args, seal) => accountant.verify(sourcesOf(args), seal),
		handler: (args) => accountant.send(sourcesOf(args)),
	},
	{
		name: "accountant.list_handoffs",
		title: "List when a document went to the accountant",
		description:
			"Every time one document was sent to the accountant, newest first, with the address and sentAt. " +
			"sentAt is null while the mail still waits in the outbox. For documents never sent in a period, " +
			"use documents.list with not_sent_from and not_sent_to.",
		readOnly: true,
		requiresConfirmation: false,
		inputSchema: {
			type: "object",
			properties: { document_id: { type: "string" } },
			required: ["document_id"],
			additionalProperties: false,
		},
		handler: async (args) => handoffs.listForDocument(String(args.document_id)),
	},
];
