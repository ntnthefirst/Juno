import type {
	CalendarEvent,
	CalendarEventPatch,
	CalendarOccurrence,
	CalendarScope,
	EventAttendee,
	NewRecordPrefill,
} from "@shared/types";
import {
	addDays,
	dateOf,
	formatTime,
	joinLocal,
	localDateOfInstant,
	machineTimeZone,
	timeOf,
} from "../calendar/dates";
import { buildRule, parseRule } from "../calendar/recurrence";
import type { RecurrenceValue } from "../calendar/RecurrenceEditor";

/** What the event form holds, for a new event and for one being edited. */
export type EventValues = {
	title: string;
	allDay: boolean;
	startDate: string;
	startTime: string;
	endDate: string;
	endTime: string;
	recurrence: RecurrenceValue;
	location: string;
	meetingUrl: string;
	notes: string;
	clientId: string | null;
	projectId: string | null;
	/** The connected calendar it is kept in, or null for Juno. */
	remoteCalendarId: string | null;
};

/** The stored event, which part of it is being edited, and what the form starts from. */
export type EditedEvent = {
	event: CalendarEvent;
	occurrence: CalendarOccurrence | null;
	scope: CalendarScope;
	values: EventValues;
	/** The guest list as it was read. Left out by a test that has none. */
	guests?: EventAttendee[];
};

/** An instant as a wall-clock string on this computer's clock. */
function machineLocalOf(utcIso: string): string {
	return joinLocal(localDateOfInstant(utcIso), formatTime(utcIso));
}

function recurrenceOf(rrule: string | null, startLocal: string): RecurrenceValue {
	if (!rrule) return { mode: "none" };
	const state = parseRule(rrule, startLocal);
	return state ? { mode: "builder", state } : { mode: "custom", rrule };
}

export function ruleOf(recurrence: RecurrenceValue, startLocal: string, allDay: boolean): string | null {
	if (recurrence.mode === "none") return null;
	if (recurrence.mode === "custom") return recurrence.rrule.trim() || null;
	return buildRule(recurrence.state, startLocal, allDay);
}

export function eventValues(event: CalendarEvent, occurrence: CalendarOccurrence | null, scope: CalendarScope): EventValues {
	// For one occurrence, or this and following, the times come from the
	// occurrence being looked at rather than from the series' first one.
	const timed = scope !== "all" && occurrence ? occurrence : event;
	const allDay = timed.allDay;
	// There is no zone on the form and a save writes the computer's, so an event
	// made in another zone shows its times as they fall here. One occurrence of
	// a series keeps the series' zone, so its times stay as they were written.
	const moveToHere = !allDay && timed.timezone !== machineTimeZone() && !(scope === "this" && event.rrule !== null);
	const startLocal = moveToHere ? machineLocalOf(timed.startUtc) : timed.startLocal;
	const endLocal = moveToHere ? machineLocalOf(timed.endUtc) : timed.endLocal;
	const source = scope === "this" && occurrence ? occurrence : event;
	return {
		title: source.title,
		allDay,
		startDate: dateOf(startLocal),
		startTime: allDay ? "09:00" : timeOf(startLocal),
		// An all-day end is exclusive in storage and inclusive on the form.
		endDate: allDay && endLocal ? addDays(dateOf(endLocal), -1) : dateOf(endLocal),
		endTime: allDay ? "10:00" : timeOf(endLocal),
		recurrence: recurrenceOf(event.rrule, startLocal),
		location: source.location ?? "",
		meetingUrl: event.meetingUrl ?? "",
		notes: source.notes ?? "",
		clientId: event.clientId,
		projectId: event.projectId,
		remoteCalendarId: event.remoteCalendarId,
	};
}

/**
 * Saves what the form holds over the event, for the scope that was asked for.
 * `startLocal` and `endLocal` are the form's dates and times as storage takes
 * them: an all-day end is exclusive.
 */
export async function saveEventEdit(
	edited: EditedEvent,
	values: EventValues,
	startLocal: string,
	endLocal: string,
): Promise<CalendarEvent> {
	const { event, occurrence, scope } = edited;
	const shared: CalendarEventPatch = {
		title: values.title.trim(),
		startLocal,
		endLocal,
		location: values.location.trim() || null,
		notes: values.notes.trim() || null,
	};

	if (scope === "this") {
		return window.juno.calendar.update(event.id, shared, {
			scope,
			occurrenceStartLocal: occurrence?.occurrenceStartLocal,
		});
	}

	const rrule = ruleOf(values.recurrence, startLocal, values.allDay);
	// Compared against the untouched rule built the same way, so a start that
	// moved without the repeat being touched does not count as a change.
	const ruleChanged = rrule !== ruleOf(edited.values.recurrence, startLocal, values.allDay);
	const patch: CalendarEventPatch = {
		...shared,
		allDay: values.allDay,
		// Saved in the computer's zone, whatever zone it was made in: there is
		// no zone to pick, so the times on the form are this machine's.
		timezone: machineTimeZone(),
		clientId: values.clientId,
		projectId: values.projectId,
		meetingUrl: values.meetingUrl.trim() || null,
		...(values.remoteCalendarId !== edited.values.remoteCalendarId ? { remoteCalendarId: values.remoteCalendarId } : {}),
		// Sent only when it changed, so the service can keep a COUNT counting
		// down across a split and follow a moved start.
		...(ruleChanged ? { rrule } : {}),
	};
	return window.juno.calendar.update(event.id, patch, {
		scope,
		...(scope === "following" ? { occurrenceStartLocal: occurrence?.occurrenceStartLocal } : {}),
	});
}

/** The occurrence a key names, looked up where it falls now: one that was moved is elsewhere. */
async function findOccurrence(event: CalendarEvent, key: string): Promise<CalendarOccurrence> {
	const moved = event.exceptions.find((exception) => exception.occurrenceStartLocal === key)?.startLocal;
	const day = dateOf(moved ?? key);
	// A couple of days either way, for an event kept in another time zone.
	const items = await window.juno.calendar.list({
		from: addDays(day, -2),
		to: addDays(day, 2),
		includeReminders: false,
		includeDeadlines: false,
	});
	const found = items.find(
		(item): item is CalendarOccurrence =>
			item.kind === "event" && item.eventId === event.id && item.occurrenceStartLocal === key,
	);
	if (!found) throw new Error("That occurrence is no longer on the calendar.");
	return found;
}

/** Reads what the window was opened on, fresh, so an edit never starts from a stale copy. */
export async function readEditedEvent(prefill: NewRecordPrefill): Promise<EditedEvent> {
	const event = await window.juno.calendar.get(prefill.editId ?? "");
	if (!event) throw new Error("That event no longer exists.");
	// An event that does not repeat has nothing to ask about.
	const scope: CalendarScope = event.rrule ? (prefill.scope ?? "all") : "all";
	let occurrence: CalendarOccurrence | null = null;
	if (scope !== "all") {
		if (!prefill.occurrence) throw new Error("That occurrence is no longer on the calendar.");
		occurrence = await findOccurrence(event, prefill.occurrence);
	}
	const guests = await window.juno.calendar.attendees.list(event.id);
	return { event, occurrence, scope, values: eventValues(event, occurrence, scope), guests };
}
