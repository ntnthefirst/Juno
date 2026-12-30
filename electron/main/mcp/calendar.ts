import type { CalendarEditTarget, CalendarEventPatch, CalendarScope } from "../../shared/types";
import * as calendar from "../services/calendar";
import type { ToolDescriptor } from "./types";

/**
 * Calendar tools. Phase 5.
 *
 * Times cross this boundary as a wall clock plus an IANA zone, never as a
 * bare instant, because "10:00 in Brussels every Tuesday" is what a recurring
 * event means and what survives a DST change. A range query returns both
 * forms, so a caller can show one and reason about the other.
 *
 * Nothing here sends an invitation: invitations are ./calendar-invitations.ts.
 * Import and export are files. An event in a connected calendar is edited by
 * these same tools, and the sync takes it to the server (decision 118).
 */

const SCOPES: CalendarScope[] = ["this", "following", "all"];

const LOCAL_TIME = {
	type: "string",
	description:
		"Wall clock, no zone: 2026-03-14T10:00, or 2026-03-14 for all day.",
};

const CALENDAR_ID = { type: ["string", "null"], description: "From calendar.accounts.list; null is Juno." };

const MEETING_URL = { type: ["string", "null"], description: "https meeting link." };

const TARGET_PROPERTIES = {
	scope: {
		type: "string",
		enum: SCOPES,
		description:
			"For a recurring event: this occurrence only, this and every following one, or all. A single event ignores it.",
	},
	occurrence_start_local: {
		type: "string",
		description:
			"For scope this or following: the occurrence_start_local of the occurrence in question, as calendar.list_events returned it.",
	},
};

function targetOf(args: Record<string, unknown>): CalendarEditTarget {
	return {
		scope: (args.scope as CalendarScope | undefined) ?? "all",
		...(args.occurrence_start_local !== undefined
			? { occurrenceStartLocal: String(args.occurrence_start_local) }
			: {}),
	};
}

export const calendarTools: ToolDescriptor[] = [
	{
		name: "calendar.list_events",
		title: "List what is on the calendar",
		description:
			"Every occurrence between two dates, expanded from recurring rules with exceptions applied, " +
			"in order. Each item has start_utc and end_utc as instants and start_local and end_local as " +
			"the wall clock in the event's own zone. Reminders and project deadlines can be overlaid as " +
			"read-only items. At most 400 days at a time.",
		readOnly: true,
		requiresConfirmation: false,
		inputSchema: {
			type: "object",
			properties: {
				from: { type: "string", description: "First date of the range, YYYY-MM-DD, inclusive." },
				to: { type: "string", description: "Last date of the range, YYYY-MM-DD, inclusive." },
				timezone: {
					type: "string",
					description: "IANA zone the dates are read in. Leave out for the machine's zone.",
				},
				include_reminders: { type: "boolean", description: "Overlay open reminders due in the range." },
				include_deadlines: { type: "boolean", description: "Overlay project due dates in the range." },
				include_subscriptions: {
					type: "boolean",
					description:
						"Overlay shown subscriptions' events (kind subscription, read only). Not with client_id or project_id.",
				},
				client_id: { type: "string" },
				project_id: { type: "string" },
			},
			required: ["from", "to"],
			additionalProperties: false,
		},
		handler: async (args) =>
			calendar.listRange({
				from: String(args.from),
				to: String(args.to),
				...(args.timezone ? { timezone: String(args.timezone) } : {}),
				includeReminders: args.include_reminders === true,
				includeDeadlines: args.include_deadlines === true,
				includeSubscriptions: args.include_subscriptions === true,
				...(args.client_id ? { clientId: String(args.client_id) } : {}),
				...(args.project_id ? { projectId: String(args.project_id) } : {}),
			}),
	},
	{
		name: "calendar.upcoming",
		title: "What is coming up",
		description:
			"Events, open reminders and project deadlines from today, in order, in one call. Give " +
			"client_id or project_id to see only that client's or that project's dates and reminders. " +
			"Default 14 days, at most 366.",
		readOnly: true,
		requiresConfirmation: false,
		inputSchema: {
			type: "object",
			properties: {
				days: { type: "integer", minimum: 1, maximum: 366, description: "How many days ahead, today included." },
				client_id: { type: "string" },
				project_id: { type: "string" },
			},
			additionalProperties: false,
		},
		handler: async (args) =>
			calendar.upcoming({
				...(args.days !== undefined ? { days: Number(args.days) } : {}),
				...(args.client_id ? { clientId: String(args.client_id) } : {}),
				...(args.project_id ? { projectId: String(args.project_id) } : {}),
			}),
	},
	{
		name: "calendar.get_event",
		title: "Read an event",
		description:
			"One event as stored: the master of a series with its rule and its exceptions, or a single " +
			"event. For what actually lands on a given day, use calendar.list_events.",
		readOnly: true,
		requiresConfirmation: false,
		inputSchema: {
			type: "object",
			properties: { id: { type: "string" } },
			required: ["id"],
			additionalProperties: false,
		},
		handler: async (args) => calendar.get(String(args.id)),
	},
	{
		name: "calendar.create_event",
		title: "Create an event",
		description:
			"Adds an event, or a recurring series when rrule is given. Times are a wall clock in the " +
			"event's zone. The end defaults to an hour after the start, or one day for an all-day event.",
		readOnly: false,
		requiresConfirmation: true,
		inputSchema: {
			type: "object",
			properties: {
				title: { type: "string" },
				start_local: LOCAL_TIME,
				end_local: { ...LOCAL_TIME, description: `Exclusive. ${LOCAL_TIME.description}` },
				all_day: { type: "boolean" },
				timezone: {
					type: "string",
					description: "IANA zone, like Europe/Brussels. Leave out for the machine's zone.",
				},
				rrule: {
					type: ["string", "null"],
					description:
						"RFC 5545 recurrence rule without the RRULE: prefix, like FREQ=WEEKLY;BYDAY=TU or " +
						"FREQ=MONTHLY;BYMONTHDAY=1;COUNT=12. Daily, weekly, monthly or yearly only.",
				},
				notes: { type: ["string", "null"] },
				location: { type: ["string", "null"] },
				meeting_url: MEETING_URL,
				calendar_id: CALENDAR_ID,
				client_id: { type: ["string", "null"] },
				project_id: {
					type: ["string", "null"],
					description: "Also sets the client, which has to be the project's own.",
				},
			},
			required: ["title", "start_local"],
			additionalProperties: false,
		},
		handler: async (args) =>
			calendar.create({
				title: String(args.title),
				startLocal: String(args.start_local),
				...(args.end_local !== undefined ? { endLocal: String(args.end_local) } : {}),
				...(args.all_day !== undefined ? { allDay: args.all_day === true } : {}),
				...(args.timezone ? { timezone: String(args.timezone) } : {}),
				...(args.rrule !== undefined ? { rrule: args.rrule as string | null } : {}),
				notes: (args.notes as string | null) ?? null,
				location: (args.location as string | null) ?? null,
				meetingUrl: (args.meeting_url as string | null) ?? null,
				remoteCalendarId: (args.calendar_id as string | null) ?? null,
				clientId: (args.client_id as string | null) ?? null,
				projectId: (args.project_id as string | null) ?? null,
			}),
	},
	{
		name: "calendar.update_event",
		title: "Edit an event",
		description:
			"Changes an event. For a series pick the scope: this (one exception), following (splits there) or all (the master and its exceptions). Moving only the start keeps the length. Returns the event now holding the edit; following gives a new series.",
		readOnly: false,
		requiresConfirmation: true,
		inputSchema: {
			type: "object",
			properties: {
				id: { type: "string" },
				...TARGET_PROPERTIES,
				title: { type: "string" },
				start_local: LOCAL_TIME,
				end_local: LOCAL_TIME,
				all_day: { type: "boolean", description: "Whole series only." },
				timezone: { type: "string", description: "Whole series only." },
				rrule: { type: ["string", "null"], description: "Whole series only. Null stops it repeating." },
				notes: { type: ["string", "null"] },
				location: { type: ["string", "null"] },
				meeting_url: { ...MEETING_URL, description: "Whole series only." },
				calendar_id: { ...CALENDAR_ID, description: "Moves the whole series." },
				client_id: { type: ["string", "null"], description: "Whole series only." },
				project_id: { type: ["string", "null"], description: "Whole series only." },
			},
			required: ["id"],
			additionalProperties: false,
		},
		handler: async (args) => {
			const patch: CalendarEventPatch = {
				...(args.title !== undefined ? { title: String(args.title) } : {}),
				...(args.start_local !== undefined ? { startLocal: String(args.start_local) } : {}),
				...(args.end_local !== undefined ? { endLocal: String(args.end_local) } : {}),
				...(args.all_day !== undefined ? { allDay: args.all_day === true } : {}),
				...(args.timezone !== undefined ? { timezone: String(args.timezone) } : {}),
				...(args.rrule !== undefined ? { rrule: args.rrule as string | null } : {}),
				...(args.notes !== undefined ? { notes: args.notes as string | null } : {}),
				...(args.location !== undefined ? { location: args.location as string | null } : {}),
				...(args.meeting_url !== undefined ? { meetingUrl: args.meeting_url as string | null } : {}),
				...(args.calendar_id !== undefined ? { remoteCalendarId: args.calendar_id as string | null } : {}),
				...(args.client_id !== undefined ? { clientId: args.client_id as string | null } : {}),
				...(args.project_id !== undefined ? { projectId: args.project_id as string | null } : {}),
			};
			return calendar.update(String(args.id), patch, targetOf(args));
		},
	},
	{
		name: "calendar.remove_event",
		title: "Remove an event",
		description:
			"Removes an event or part of a series. Scope this cancels one occurrence, following ends " +
			"the series before that occurrence, all removes the whole event. Only all is reversible, " +
			"with calendar.restore_event.",
		readOnly: false,
		requiresConfirmation: true,
		inputSchema: {
			type: "object",
			properties: { id: { type: "string" }, ...TARGET_PROPERTIES },
			required: ["id"],
			additionalProperties: false,
		},
		handler: async (args) => calendar.remove(String(args.id), targetOf(args)),
	},
	{
		name: "calendar.restore_event",
		title: "Restore a removed event",
		description: "Brings back an event removed with scope all.",
		readOnly: false,
		requiresConfirmation: true,
		inputSchema: {
			type: "object",
			properties: { id: { type: "string" } },
			required: ["id"],
			additionalProperties: false,
		},
		handler: async (args) => calendar.restore(String(args.id)),
	},
	{
		name: "calendar.export_ics",
		title: "Export a date range as iCalendar text",
		description:
			"The .ics text for every event with an occurrence between two dates. A series is written " +
			"whole, with its rule and exceptions, and timed events carry their zone. Nothing is written " +
			"to disk; the caller decides where the text goes.",
		readOnly: true,
		requiresConfirmation: false,
		inputSchema: {
			type: "object",
			properties: {
				from: { type: "string", description: "YYYY-MM-DD, inclusive." },
				to: { type: "string", description: "YYYY-MM-DD, inclusive." },
				timezone: { type: "string", description: "IANA zone the dates are read in." },
			},
			required: ["from", "to"],
			additionalProperties: false,
		},
		handler: async (args) =>
			calendar.exportIcs({
				from: String(args.from),
				to: String(args.to),
				...(args.timezone ? { timezone: String(args.timezone) } : {}),
			}),
	},
	{
		name: "calendar.import_ics",
		title: "Import iCalendar text",
		description:
			"Reads .ics text into the calendar. An event whose UID is already here is updated in place, " +
			"so the same file twice changes nothing. Returns counts and any warnings about times that " +
			"could not be kept exactly.",
		readOnly: false,
		requiresConfirmation: true,
		inputSchema: {
			type: "object",
			properties: {
				ics: { type: "string", description: "The whole file, as text." },
				timezone: {
					type: "string",
					description: "Zone for times the file leaves floating or in UTC. Leave out for the machine's zone.",
				},
			},
			required: ["ics"],
			additionalProperties: false,
		},
		handler: async (args) =>
			calendar.importIcs(String(args.ics), undefined, args.timezone ? String(args.timezone) : undefined),
	},
];
