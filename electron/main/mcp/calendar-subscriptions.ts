import type { CalendarColour, CalendarRefreshMinutes, CalendarSubscriptionPatch } from "../../shared/types";
import * as subscriptions from "../services/calendar-subscriptions";
import type { ToolDescriptor } from "./types";

/**
 * Calendar subscriptions: calendars Juno reads from an https address and keeps
 * up to date by itself. Their events are read only, on the calendar and here.
 *
 * Reading the list is free. Everything that makes Juno fetch an address
 * (preview, create, update, refresh) waits for the owner whatever the
 * permission levels say, because a subscription is a standing instruction to
 * go and fetch something, and the owner reads the address before it is
 * fetched. Removing one is in the Delete row. No tool returns an address:
 * a subscription shows its host only.
 */

const COLOUR = {
	type: "string",
	enum: subscriptions.COLOURS,
	description: "Token name: accent is iris, seal is brass, tone-N-ink are muted.",
};

const REFRESH = {
	type: "integer",
	enum: subscriptions.REFRESH_MINUTES,
	description: "Fetch interval in minutes.",
};

const URL_FIELD = {
	type: "string",
	description:
		"iCal address, https:// or webcal://. For Google, its secret address in iCal format.",
};

function patchOf(args: Record<string, unknown>): CalendarSubscriptionPatch {
	return {
		...(args.name !== undefined ? { name: String(args.name) } : {}),
		...(args.colour !== undefined ? { colour: args.colour as CalendarColour } : {}),
		...(args.refresh_minutes !== undefined ? { refreshMinutes: Number(args.refresh_minutes) as CalendarRefreshMinutes } : {}),
		...(args.shown !== undefined ? { shown: Boolean(args.shown) } : {}),
		...(args.url !== undefined ? { url: String(args.url) } : {}),
	};
}

function createInput(args: Record<string, unknown>) {
	return {
		url: String(args.url ?? ""),
		name: String(args.name ?? ""),
		...(args.colour !== undefined ? { colour: args.colour as CalendarColour } : {}),
		...(args.refresh_minutes !== undefined ? { refreshMinutes: Number(args.refresh_minutes) as CalendarRefreshMinutes } : {}),
		...(args.mail_account_id !== undefined ? { mailAccountId: String(args.mail_account_id) } : {}),
	};
}

const ID = {
	type: "object",
	properties: { id: { type: "string", description: "A subscription id from calendar.subscriptions.list." } },
	required: ["id"],
	additionalProperties: false,
};

export const calendarSubscriptionTools: ToolDescriptor[] = [
	{
		name: "calendar.subscriptions.list",
		title: "List calendar subscriptions",
		description:
			"Calendars Juno reads from an address: host, settings, last fetch and error. Their events are in " +
			"calendar.list_events with include_subscriptions.",
		readOnly: true,
		requiresConfirmation: false,
		inputSchema: { type: "object", properties: {}, additionalProperties: false },
		handler: async () => subscriptions.list(),
	},
	{
		name: "calendar.subscriptions.get",
		title: "Read a calendar subscription",
		description: "One subscription by id, or null when there is none.",
		readOnly: true,
		requiresConfirmation: false,
		inputSchema: ID,
		handler: async (args) => subscriptions.get(String(args.id)),
	},
	{
		name: "calendar.subscriptions.preview",
		title: "Look at a calendar address",
		description:
			"Fetches an address once and says what calendar it is. Saves nothing. Needs approval.",
		readOnly: false,
		requiresConfirmation: true,
		inputSchema: {
			type: "object",
			properties: { url: URL_FIELD },
			required: ["url"],
			additionalProperties: false,
		},
		prepare: async (args) => subscriptions.reviewPreview(String(args.url ?? "")),
		handler: async (args) => subscriptions.preview(String(args.url)),
	},
	{
		name: "calendar.subscriptions.create",
		title: "Subscribe to a calendar",
		description:
			"Subscribes to an address, fetched now and on its interval, events read only. Nothing is saved when the " +
			"first fetch fails. Needs approval.",
		readOnly: false,
		requiresConfirmation: true,
		inputSchema: {
			type: "object",
			properties: {
				url: URL_FIELD,
				name: { type: "string", description: "What the calendar is called in Juno, like Belgian public holidays." },
				colour: COLOUR,
				refresh_minutes: REFRESH,
				mail_account_id: {
					type: "string",
					description: "The mail account it belongs with, from mail.accounts.list. Leave out for a calendar of its own.",
				},
			},
			required: ["url", "name"],
			additionalProperties: false,
		},
		prepare: async (args) => subscriptions.reviewCreate(createInput(args)),
		handler: async (args) => subscriptions.create(createInput(args)),
	},
	{
		name: "calendar.subscriptions.update",
		title: "Change a calendar subscription",
		description:
			"Changes name, colour, interval, visibility or address (fetched at once). Needs approval.",
		readOnly: false,
		requiresConfirmation: true,
		inputSchema: {
			type: "object",
			properties: {
				id: { type: "string", description: "A subscription id from calendar.subscriptions.list." },
				name: { type: "string" },
				colour: COLOUR,
				refresh_minutes: REFRESH,
				shown: { type: "boolean", description: "False hides its events from the calendar and keeps fetching it." },
				url: URL_FIELD,
			},
			required: ["id"],
			additionalProperties: false,
		},
		prepare: async (args) => subscriptions.reviewUpdate(String(args.id), patchOf(args)),
		handler: async (args) => subscriptions.update(String(args.id), patchOf(args)),
	},
	{
		name: "calendar.subscriptions.refresh",
		title: "Fetch a calendar subscription again",
		description:
			"Fetches it now. A failure keeps the last events and is returned as lastError. Needs approval.",
		readOnly: false,
		requiresConfirmation: true,
		inputSchema: ID,
		prepare: async (args) => subscriptions.reviewRefresh(String(args.id)),
		handler: async (args) => subscriptions.refresh(String(args.id)),
	},
	{
		name: "calendar.subscriptions.remove",
		title: "Remove a calendar subscription",
		description:
			"Stops fetching it, removes its events and forgets the address. Needs approval.",
		readOnly: false,
		requiresConfirmation: true,
		inputSchema: ID,
		prepare: async (args) => subscriptions.reviewRemove(String(args.id)),
		handler: async (args) => subscriptions.remove(String(args.id)),
	},
];
