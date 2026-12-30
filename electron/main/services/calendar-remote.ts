/**
 * The rows behind a connected calendar: which events live in one, what still
 * has to reach the server, and what the server said (decision 118).
 *
 * No network here. ./calendar.ts calls the small functions at the top when it
 * writes an event, and ./caldav-sync.ts does the talking and stores what comes
 * back through the rest.
 */
import { and, eq, inArray, isNull } from "drizzle-orm";
import type { CalendarColour } from "../../shared/types";
import type { Db } from "../db";
import { LOCAL_OWNER_ID, now, uuidv7 } from "../db/columns";
import {
	calendarAccounts,
	calendarEventExceptions,
	calendarEvents,
	calendarRemoteCalendars,
	calendarRemoteDeletions,
} from "../db/schema";
import type { IcsEvent } from "./calendar-ics";
import { seriesEndUtc } from "./calendar-recurrence";
import { localDateStartUtc, localToUtc } from "./calendar-time";

export type EventRow = typeof calendarEvents.$inferSelect;

/* ------------------------------------------------------------- listening */

let listener: (() => void) | null = null;

/** Told when something is waiting to reach a server. The sync decides when to go. */
export function onPendingChange(next: (() => void) | null): void {
	listener = next;
}

/* --------------------------------------------------- what calendar.ts uses */

export function calendarsById(db: Db): Map<string, { name: string; colour: CalendarColour }> {
	const rows = db.select().from(calendarRemoteCalendars).where(isNull(calendarRemoteCalendars.deletedAt)).all();
	return new Map(rows.map((row) => [row.id, { name: row.name, colour: row.colour as CalendarColour }]));
}

/** Refuses a calendar an event cannot be put in. */
export function requireWritableCalendar(id: string, db: Db): void {
	const found = db
		.select({ readOnly: calendarRemoteCalendars.readOnly, synced: calendarRemoteCalendars.synced })
		.from(calendarRemoteCalendars)
		.innerJoin(calendarAccounts, eq(calendarRemoteCalendars.accountId, calendarAccounts.id))
		.where(
			and(eq(calendarRemoteCalendars.id, id), isNull(calendarRemoteCalendars.deletedAt), isNull(calendarAccounts.deletedAt)),
		)
		.get();
	if (!found || !found.synced) throw new Error(`No connected calendar with id "${id}" that Juno syncs.`);
	if (found.readOnly) throw new Error("That calendar is read only on the server, so an event cannot be put in it.");
}

/** Marks an event in a connected calendar as not yet on the server. */
export function changedRemotely(eventId: string, db: Db): void {
	const row = db.select().from(calendarEvents).where(eq(calendarEvents.id, eventId)).get();
	if (!row || !row.remoteCalendarId || row.deletedAt || row.remoteReadOnly) {
		// A removal or a move away leaves a deletion behind, which also has to go.
		listener?.();
		return;
	}
	db.update(calendarEvents)
		.set({ remotePending: "put", remoteNotice: null, updatedAt: now() })
		.where(eq(calendarEvents.id, eventId))
		.run();
	listener?.();
}

/** Remembers that the server still holds a resource this event no longer is. */
export function queueRemoteDeletion(row: EventRow, db: Db): void {
	if (!row.remoteCalendarId || !row.remoteHref) return;
	db.insert(calendarRemoteDeletions)
		.values({ calendarId: row.remoteCalendarId, eventId: row.id, href: row.remoteHref, etag: row.remoteEtag })
		.run();
}

/** A restored event takes back its resource, when the server was not told yet. */
export function takeBackRemoteDeletion(eventId: string, db: Db): void {
	const row = db.select().from(calendarEvents).where(eq(calendarEvents.id, eventId)).get();
	const waiting = db
		.select()
		.from(calendarRemoteDeletions)
		.where(and(eq(calendarRemoteDeletions.eventId, eventId), isNull(calendarRemoteDeletions.deletedAt)))
		.get();
	if (!row || !waiting || waiting.calendarId !== row.remoteCalendarId) return;
	db.update(calendarEvents)
		.set({ remoteHref: waiting.href, remoteEtag: waiting.etag })
		.where(eq(calendarEvents.id, eventId))
		.run();
	settleDeletion(waiting.id, db);
}

export function settleDeletion(id: string, db: Db): void {
	db.update(calendarRemoteDeletions)
		.set({ deletedAt: now(), updatedAt: now() })
		.where(eq(calendarRemoteDeletions.id, id))
		.run();
}

/** Clears the line an event's detail showed, once it has been seen. */
export function clearNotice(eventId: string, db: Db): void {
	db.update(calendarEvents).set({ remoteNotice: null }).where(eq(calendarEvents.id, eventId)).run();
}

/* -------------------------------------------------------- what sync uses */

export function exceptionsOf(eventId: string, db: Db): IcsEvent["exceptions"] {
	return db
		.select()
		.from(calendarEventExceptions)
		.where(and(eq(calendarEventExceptions.eventId, eventId), isNull(calendarEventExceptions.deletedAt)))
		.orderBy(calendarEventExceptions.occurrenceStartLocal)
		.all()
		.map((e) => ({
			occurrenceStartLocal: e.occurrenceStartLocal,
			cancelled: e.cancelled,
			title: e.title,
			notes: e.notes,
			location: e.location,
			startLocal: e.startLocal,
			endLocal: e.endLocal,
		}));
}

export function toIcsEvent(row: EventRow, db: Db): IcsEvent {
	return {
		icalUid: row.icalUid,
		title: row.title,
		notes: row.notes,
		location: row.location,
		meetingUrl: row.meetingUrl,
		allDay: row.allDay,
		startLocal: row.startLocal,
		endLocal: row.endLocal,
		timezone: row.timezone,
		rrule: row.rrule,
		exceptions: exceptionsOf(row.id, db),
		createdAt: row.createdAt,
		updatedAt: row.updatedAt,
	};
}

export interface RemoteResource {
	calendarId: string;
	href: string;
	etag: string | null;
	ics: string;
	event: IcsEvent;
	readOnly: boolean;
	notice?: string;
}

/** The row a resource belongs to: by its address, or a local event with the same UID that is taken up. */
function rowFor(resource: RemoteResource, db: Db): EventRow | undefined {
	const known = db
		.select()
		.from(calendarEvents)
		.where(and(eq(calendarEvents.remoteCalendarId, resource.calendarId), eq(calendarEvents.remoteHref, resource.href)))
		.all();
	const found = known.find((row) => !row.deletedAt) ?? known[0];
	if (found) return found;
	// Kept in Juno after the account was removed, or imported from a file: the
	// same event, so it is not shown twice.
	return db
		.select()
		.from(calendarEvents)
		.where(and(eq(calendarEvents.icalUid, resource.event.icalUid), isNull(calendarEvents.deletedAt)))
		.all()
		.find((row) => !row.remoteCalendarId);
}

/**
 * Stores what the server says an event is, replacing what was here. The
 * client, the project and the guests are Juno's own and stay.
 */
export function storeRemoteEvent(resource: RemoteResource, db: Db): void {
	const { event } = resource;
	const shape = {
		startLocal: event.startLocal,
		endLocal: event.endLocal,
		allDay: event.allDay,
		timezone: event.timezone,
		rrule: event.rrule,
	};
	const instant = (local: string) =>
		event.allDay ? localDateStartUtc(local, event.timezone) : localToUtc(local, event.timezone);
	let end: string | null;
	let readOnly = resource.readOnly;
	try {
		end = seriesEndUtc(shape);
	} catch {
		shape.rrule = null;
		end = instant(event.endLocal);
		readOnly = true;
	}

	const stamp = now();
	const values = {
		title: event.title,
		notes: event.notes,
		location: event.location,
		meetingUrl: event.meetingUrl ?? null,
		...shape,
		startUtc: instant(event.startLocal),
		endUtc: instant(event.endLocal),
		seriesEndUtc: end,
		icalUid: event.icalUid,
		remoteCalendarId: resource.calendarId,
		remoteHref: resource.href,
		remoteEtag: resource.etag,
		remoteIcs: resource.ics,
		remoteReadOnly: readOnly,
		remotePending: null,
		remoteNotice: resource.notice ?? null,
		deletedAt: null,
		updatedAt: stamp,
	};

	db.transaction(() => {
		const row = rowFor(resource, db);
		const id = row?.id ?? uuidv7();
		if (row) db.update(calendarEvents).set(values).where(eq(calendarEvents.id, id)).run();
		else db.insert(calendarEvents).values({ ...values, id, ownerId: LOCAL_OWNER_ID, createdAt: stamp }).run();

		db.update(calendarEventExceptions)
			.set({ deletedAt: stamp, updatedAt: stamp })
			.where(and(eq(calendarEventExceptions.eventId, id), isNull(calendarEventExceptions.deletedAt)))
			.run();
		if (!shape.rrule) return;
		for (const exception of event.exceptions) {
			db.insert(calendarEventExceptions)
				.values({ eventId: id, ...exception })
				.run();
		}
	});
}

/** Takes events off the calendar because the server no longer has them. */
export function removeRemoteEvents(ids: string[], db: Db): void {
	if (ids.length === 0) return;
	const stamp = now();
	db.update(calendarEvents)
		.set({ deletedAt: stamp, updatedAt: stamp, remotePending: null })
		.where(inArray(calendarEvents.id, ids))
		.run();
}
