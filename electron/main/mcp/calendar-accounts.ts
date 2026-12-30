import { syncAccount } from "../services/caldav-sync";
import * as accounts from "../services/calendar-accounts";
import type { ToolDescriptor } from "./types";

/**
 * Connected calendar accounts (decision 118). Connecting and removing one are
 * done by the owner in Settings, as typing a mail password is, so there is no
 * tool for either.
 */
export const calendarAccountTools: ToolDescriptor[] = [
	{
		name: "calendar.accounts.list",
		title: "List connected calendars",
		description: "Connected CalDAV accounts, their calendars and last sync.",
		readOnly: true,
		requiresConfirmation: false,
		inputSchema: { type: "object", properties: {}, additionalProperties: false },
		handler: async () => accounts.summaries(),
	},
	{
		name: "calendar.accounts.sync",
		title: "Sync a connected calendar",
		description: "Syncs one account now, both ways.",
		readOnly: false,
		requiresConfirmation: true,
		inputSchema: {
			type: "object",
			properties: { id: { type: "string" } },
			required: ["id"],
			additionalProperties: false,
		},
		prepare: async (args) => accounts.reviewSync(String(args.id)),
		handler: async (args) => {
			const { id, host, lastSyncedAt, lastError } = await syncAccount(String(args.id));
			return { id, host, lastSyncedAt, lastError };
		},
	},
];
