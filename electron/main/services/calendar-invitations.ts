/**
 * Guests and invitations (decision 112). An invitation is an ordinary mail
 * with a calendar part (iMIP, RFC 6047), so nothing has to be registered with
 * any provider, and the answers are read back from the mailbox.
 *
 * There is no second way to send. An invitation is a draft in the outbox that
 * goes through `requestSend` in ./mail-outbox.ts. Nothing here runs by itself:
 * the window calls `invite` and `cancel` when a person presses the button, and
 * an agent's call parks first, with `review` as what the person reads. A reply
 * only changes what a local row says.
 */
import { and, asc, eq, isNull, sql } from "drizzle-orm";
import ICAL from "ical.js";
import { ownerDisplayName } from "../../shared/owner";
import type {
	AttendeeStatus,
	CalendarEvent,
	CalendarInvitationResult,
	EventAttendee,
	EventAttendeeInput,
} from "../../shared/types";
import { getDb, type Db } from "../db";
import { now } from "../db/columns";
import { calendarEvents, eventAttendees } from "../db/schema";
import * as calendar from "./calendar";
import { buildIcs, type IcsEvent, type IcsPerson, type IcsScheduling } from "./calendar-ics";
import { formatLocal, parseLocal, addLocalDays } from "./calendar-time";
import * as accounts from "./mail-accounts";
import * as outbox from "./mail-outbox";
import type { ParsedMessage } from "./mail-parse";
import * as settings from "./settings";

export const MAX_GUESTS = 100;
/** A reply is a few lines. Anything far past that is not parsed. */
const MAX_REPLY_LENGTH = 200_000;
const ADDRESS = /^[^\s@,;<>"':]+@[^\s@,;<>"':]+\.[^\s@,;<>"':]+$/;

export type InvitationErrorCode = "invalid-address" | "too-many" | "no-event" | "nobody" | "no-account" | "changed";

export class InvitationError extends Error {
	constructor(
		readonly code: InvitationErrorCode,
		message: string,
	) {
		super(message);
		this.name = "InvitationError";
	}
}

/* ---------------------------------------------------------------- guests */

type Row = typeof eventAttendees.$inferSelect;

function liveRows(eventId: string, db: Db): Row[] {
	return db
		.select()
		.from(eventAttendees)
		.where(and(eq(eventAttendees.eventId, eventId), isNull(eventAttendees.deletedAt)))
		.orderBy(asc(eventAttendees.createdAt), asc(eventAttendees.id))
		.all();
}

function toAttendee(row: Row): EventAttendee {
	return { ...row, status: row.status as AttendeeStatus };
}

async function requireEvent(eventId: string, db: Db): Promise<CalendarEvent> {
	const event = await calendar.get(eventId, db);
	if (!event) throw new InvitationError("no-event", `No event with id "${eventId}". It does not exist or it was deleted.`);
	return event;
}

/** The guests of an event. A removed event still answers, so a cancellation can name them. */
export async function listAttendees(eventId: string, db: Db = getDb()): Promise<EventAttendee[]> {
	return liveRows(eventId, db).map(toAttendee);
}

function cleanName(name: string | null | undefined): string | null {
	const cleaned = (name ?? "").replace(/[\p{Cc}"]/gu, "").replace(/\s+/g, " ").trim().slice(0, 120);
	return cleaned || null;
}

/**
 * Makes the guest list exactly this. A new address is added, a missing one is
 * removed, and one that stays keeps its answer. Nothing is mailed.
 */
export async function setAttendees(
	eventId: string,
	guests: EventAttendeeInput[],
	db: Db = getDb(),
): Promise<EventAttendee[]> {
	await requireEvent(eventId, db);
	const wanted = new Map<string, string | null>();
	for (const guest of guests) {
		const email = String(guest.email ?? "").trim().toLowerCase();
		if (!ADDRESS.test(email)) {
			throw new InvitationError("invalid-address", `"${String(guest.email)}" is not an email address. Correct it or leave it out.`);
		}
		wanted.set(email, cleanName(guest.name) ?? wanted.get(email) ?? null);
	}
	if (wanted.size > MAX_GUESTS) {
		throw new InvitationError("too-many", `An event takes at most ${MAX_GUESTS} guests. Invite a smaller group.`);
	}

	db.transaction(() => {
		const stamp = now();
		const kept = new Set<string>();
		for (const row of liveRows(eventId, db)) {
			const email = row.email.toLowerCase();
			if (!wanted.has(email)) {
				db.update(eventAttendees).set({ deletedAt: stamp, updatedAt: stamp }).where(eq(eventAttendees.id, row.id)).run();
				continue;
			}
			kept.add(email);
			const name = wanted.get(email) ?? row.name;
			if (name !== row.name) {
				db.update(eventAttendees).set({ name, updatedAt: stamp }).where(eq(eventAttendees.id, row.id)).run();
			}
		}
		for (const [email, name] of wanted) {
			if (!kept.has(email)) db.insert(eventAttendees).values({ eventId, email, name }).run();
		}
	});
	return listAttendees(eventId, db);
}

/* -------------------------------------------------------------- messages */

/** Folded at 75 octets with CRLF, counting the space a continuation starts with. */
function fold(text: string): string {
	const out: string[] = [];
	for (const line of text.replace(/\r\n[ \t]/g, "").split("\r\n")) {
		let current = "";
		let size = 0;
		for (const character of line) {
			const bytes = Buffer.byteLength(character, "utf8");
			if (size + bytes > 75) {
				out.push(current);
				current = " ";
				size = 1;
			}
			current += character;
			size += bytes;
		}
		out.push(current);
	}
	return `${out.join("\r\n").replace(/(\r\n)+$/, "")}\r\n`;
}

/** The event as the calendar writer takes it. The link goes into the text too: not every reader shows URL. */
function icsEventOf(event: CalendarEvent): IcsEvent {
	const withLink = (notes: string | null) =>
		[notes, event.meetingUrl ? `Deelnemen: ${event.meetingUrl}` : null].filter(Boolean).join("\n\n") || null;
	return {
		icalUid: event.icalUid,
		title: event.title,
		notes: withLink(event.notes),
		location: event.location,
		meetingUrl: event.meetingUrl,
		allDay: event.allDay,
		startLocal: event.startLocal,
		endLocal: event.endLocal,
		timezone: event.timezone,
		rrule: event.rrule,
		exceptions: event.exceptions.map((exception) => ({
			occurrenceStartLocal: exception.occurrenceStartLocal,
			cancelled: exception.cancelled,
			title: exception.title,
			notes: exception.notes === null ? null : withLink(exception.notes),
			location: exception.location,
			startLocal: exception.startLocal,
			endLocal: exception.endLocal,
		})),
	};
}

function schedulingOf(
	method: IcsScheduling["method"],
	event: CalendarEvent,
	attendees: IcsPerson[],
	organizer: IcsPerson,
): IcsScheduling {
	return {
		method,
		sequence: event.sequence,
		organizer,
		attendees: attendees.map(({ email, name }) => ({ email, name })),
	};
}

/** The iCalendar text of an invitation. */
export function buildRequest(
	event: CalendarEvent,
	attendees: IcsPerson[],
	organizer: IcsPerson,
	stamp: string = now(),
): string {
	return fold(buildIcs([icsEventOf(event)], stamp, schedulingOf("REQUEST", event, attendees, organizer)));
}

/** The iCalendar text that says an event is off. `event.sequence` is the one it is cancelled at. */
export function buildCancel(
	event: CalendarEvent,
	attendees: IcsPerson[],
	organizer: IcsPerson,
	stamp: string = now(),
): string {
	return fold(buildIcs([icsEventOf(event)], stamp, schedulingOf("CANCEL", event, attendees, organizer)));
}

function dutchDate(local: string): string {
	const { year, month, day } = parseLocal(local);
	return new Intl.DateTimeFormat("nl-BE", {
		weekday: "long",
		day: "numeric",
		month: "long",
		year: "numeric",
		timeZone: "UTC",
	}).format(new Date(Date.UTC(year, month - 1, day)));
}

function whenLines(event: CalendarEvent): string[] {
	const first = event.startLocal.slice(0, 10);
	if (event.allDay) {
		const last = addLocalDays(event.endLocal.slice(0, 10), -1);
		return [`Datum: ${first === last ? dutchDate(first) : `${dutchDate(first)} tot en met ${dutchDate(last)}`}`];
	}
	const clock = (local: string) => formatLocal(parseLocal(local)).slice(11, 16);
	if (event.endLocal.slice(0, 10) === first) {
		return [`Datum: ${dutchDate(first)}`, `Tijd: ${clock(event.startLocal)} tot ${clock(event.endLocal)} (${event.timezone})`];
	}
	return [
		`Van: ${dutchDate(first)} om ${clock(event.startLocal)}`,
		`Tot: ${dutchDate(event.endLocal)} om ${clock(event.endLocal)} (${event.timezone})`,
	];
}

function mailText(
	event: CalendarEvent,
	kind: "new" | "changed" | "cancelled",
	signature: string | null,
): { subject: string; body: string } {
	const opening = {
		new: `U bent uitgenodigd voor "${event.title}".`,
		changed: `De afspraak "${event.title}" is gewijzigd. Dit is de nieuwe uitnodiging.`,
		cancelled: `De afspraak "${event.title}" is geannuleerd.`,
	}[kind];
	const lines = ["Beste,", "", opening, "", ...whenLines(event)];
	if (event.rrule) lines.push("Deze afspraak herhaalt zich.");
	if (event.location) lines.push(`Plaats: ${event.location}`);
	if (event.meetingUrl && kind !== "cancelled") lines.push(`Deelnemen: ${event.meetingUrl}`);
	lines.push("", "Met vriendelijke groeten");
	if (signature) lines.push(signature);
	return { subject: `${kind === "cancelled" ? "Geannuleerd" : "Uitnodiging"}: ${event.title}`, body: lines.join("\n") };
}

/* --------------------------------------------------------------- sending */

type Method = IcsScheduling["method"];

/** Who has not been sent the current version, or for a cancellation, who was ever sent one. */
function recipientsOf(method: Method, event: CalendarEvent, rows: Row[]): Row[] {
	return method === "CANCEL"
		? rows.filter((row) => row.invitedSequence !== null)
		: rows.filter((row) => row.invitedSequence === null || row.invitedSequence < event.sequence);
}

async function prepare(method: Method, eventId: string, accountId: string | undefined, db: Db) {
	// A cancellation is asked for after the event was removed as often as before.
	const event =
		method === "CANCEL"
			? calendar.getIncludingDeleted(eventId, db)
			: await requireEvent(eventId, db);
	if (!event) throw new InvitationError("no-event", `No event with id "${eventId}".`);
	const rows = liveRows(eventId, db);
	const recipients = recipientsOf(method, event, rows);
	if (recipients.length === 0) {
		throw new InvitationError(
			"nobody",
			method === "CANCEL"
				? "Nobody has been invited to this event, so there is nobody to tell."
				: rows.length === 0
					? "This event has no guests. Add them first."
					: "Every guest already has the current version of this event.",
		);
	}
	const account = accountId ? await accounts.get(accountId, db) : ((await accounts.list(db))[0] ?? null);
	if (!account) {
		throw new InvitationError(
			"no-account",
			accountId ? "That mail account does not exist." : "There is no mail account to send from. Add one in settings.",
		);
	}
	if (!account.smtpHost) {
		throw new InvitationError("no-account", `${account.email} has no outgoing server. Add one in account settings.`);
	}
	const name = account.fromName || ownerDisplayName(await settings.getOwner()) || null;
	const organizer: IcsPerson = { email: account.email.toLowerCase(), name };
	const told: CalendarEvent = method === "CANCEL" ? { ...event, sequence: event.sequence + 1 } : event;
	const kind =
		method === "CANCEL" ? "cancelled" : recipients.every((row) => row.invitedSequence !== null) ? "changed" : "new";
	const content =
		method === "CANCEL" ? buildCancel(told, recipients, organizer) : buildRequest(told, rows, organizer);
	return { event: told, rows, recipients, account, content, ...mailText(event, kind, name) };
}

/** Makes the one mail for an event's guests, through the outbox like any mail. */
async function queue(
	method: Method,
	eventId: string,
	accountId: string | undefined,
	db: Db,
): Promise<CalendarInvitationResult> {
	const ready = await prepare(method, eventId, accountId, db);
	const draft = await outbox.createDraft(
		{
			accountId: ready.account.id,
			to: ready.recipients.map((row) => ({ name: row.name, address: row.email })),
			subject: ready.subject,
			bodyText: ready.body,
			...(ready.event.clientId ? { clientId: ready.event.clientId } : {}),
			...(ready.event.projectId ? { projectId: ready.event.projectId } : {}),
		},
		db,
	);
	try {
		outbox.attachCalendar(draft.id, { method, content: ready.content }, db);
		await outbox.requestSend(draft.id, db);
	} catch (cause) {
		await outbox.remove(draft.id, db).catch(() => undefined);
		throw cause;
	}

	db.transaction(() => {
		const stamp = now();
		for (const row of ready.recipients) {
			// An answer was to what they had been sent before, so a new version or a
			// cancellation asks again.
			const answered = row.invitedSequence !== null;
			db.update(eventAttendees)
				.set({
					invitedSequence: method === "CANCEL" ? null : ready.event.sequence,
					...(answered ? { status: "needs-action", respondedAt: null } : {}),
					updatedAt: stamp,
				})
				.where(eq(eventAttendees.id, row.id))
				.run();
		}
		if (method === "CANCEL") {
			db.update(calendarEvents)
				.set({ sequence: ready.event.sequence, updatedAt: stamp })
				.where(eq(calendarEvents.id, eventId))
				.run();
		}
	});

	return { eventId, method, outboxMessageId: draft.id, sentTo: ready.recipients.map((row) => row.email) };
}

/** Invites the guests who have not been sent the current version of the event. */
export async function invite(eventId: string, accountId?: string, db: Db = getDb()): Promise<CalendarInvitationResult> {
	return queue("REQUEST", eventId, accountId, db);
}

/** Tells the guests who were invited that the event is off. Never called by itself. */
export async function cancel(eventId: string, accountId?: string, db: Db = getDb()): Promise<CalendarInvitationResult> {
	return queue("CANCEL", eventId, accountId, db);
}

function sealOf(ready: Awaited<ReturnType<typeof prepare>>): string {
	return JSON.stringify([
		ready.event.updatedAt,
		ready.event.sequence,
		ready.account.id,
		ready.rows.map((row) => row.email),
		ready.recipients.map((row) => row.email),
		ready.subject,
		ready.body,
	]);
}

export interface InvitationReview {
	summary: string;
	preview: string;
	seal: string;
}

/** What a person reads before approving an agent's request, and the refusal of one that could not go. */
export async function review(
	method: Method,
	eventId: string,
	accountId?: string,
	db: Db = getDb(),
): Promise<InvitationReview> {
	const ready = await prepare(method, eventId, accountId, db);
	const count = ready.recipients.length === 1 ? "1 guest" : `${ready.recipients.length} guests`;
	const to = ready.recipients.map((row) => (row.name ? `${row.name} <${row.email}>` : row.email)).join(", ");
	return {
		summary:
			method === "CANCEL"
				? `Tell ${count} that "${ready.event.title}" is off`
				: `Invite ${count} to "${ready.event.title}"`,
		preview: [
			`From: ${ready.account.email}`,
			`To: ${to}`,
			`Subject: ${ready.subject}`,
			"Attached: invite.ics",
			"",
			ready.body,
			...(method === "REQUEST" && ready.event.notes
				? ["", "The invitation also carries the event's notes:", ready.event.notes]
				: []),
		].join("\n"),
		seal: sealOf(ready),
	};
}

export async function verify(
	method: Method,
	eventId: string,
	accountId: string | undefined,
	seal: string | null,
	db: Db = getDb(),
): Promise<void> {
	if (seal === null || sealOf(await prepare(method, eventId, accountId, db)) !== seal) {
		throw new InvitationError(
			"changed",
			"The event or its guests changed after this was asked for, so what was approved is not what would go. Ask again.",
		);
	}
}

/* --------------------------------------------------------------- replies */

const ANSWERS: Record<string, AttendeeStatus> = {
	ACCEPTED: "accepted",
	DECLINED: "declined",
	TENTATIVE: "tentative",
};

function mailtoOf(value: unknown): string {
	return String(value ?? "")
		.replace(/^mailto:/i, "")
		.trim()
		.toLowerCase();
}

function stampOf(component: ICAL.Component): string {
	const value = component.getFirstPropertyValue("dtstamp");
	const at = value instanceof ICAL.Time ? value.toJSDate().getTime() : Number.NaN;
	// A clock that runs ahead must not shut out the next answer.
	return new Date(Number.isNaN(at) ? Date.now() : Math.min(at, Date.now())).toISOString();
}

/**
 * Reads an answer to an invitation. The text is a stranger's: it is parsed and
 * never evaluated, and all it can do is set the answer of the guest who sent
 * it. Ignored: anything but METHOD:REPLY, a UID that is not an event here, a
 * sender who is not a guest, an answer to an older version of the event or to
 * one occurrence of a series, and an answer older than the one already kept.
 * Returns whether a row changed.
 */
export function readReply(icsText: string, fromAddress: string, db: Db = getDb()): boolean {
	if (icsText.length > MAX_REPLY_LENGTH) return false;
	const from = fromAddress.trim().toLowerCase();
	let root: ICAL.Component;
	try {
		root = new ICAL.Component(ICAL.parse(icsText.replace(/\r?\n/g, "\r\n")));
	} catch {
		return false;
	}
	if (root.name !== "vcalendar") return false;
	if (String(root.getFirstPropertyValue("method") ?? "").toUpperCase() !== "REPLY") return false;

	let changed = false;
	for (const component of root.getAllSubcomponents("vevent")) {
		if (component.getFirstProperty("recurrence-id")) continue;
		const uid = String(component.getFirstPropertyValue("uid") ?? "").trim();
		if (!uid) continue;
		const event = db
			.select({ id: calendarEvents.id, sequence: calendarEvents.sequence })
			.from(calendarEvents)
			.where(and(eq(calendarEvents.icalUid, uid), isNull(calendarEvents.deletedAt)))
			.get();
		if (!event) continue;
		if (Number(component.getFirstPropertyValue("sequence") ?? 0) < event.sequence) continue;
		const answer = component
			.getAllProperties("attendee")
			.find((property) => mailtoOf(property.getFirstValue()) === from);
		const status = ANSWERS[String(answer?.getParameter("partstat") ?? "").toUpperCase()];
		if (!status) continue;
		const guest = db
			.select()
			.from(eventAttendees)
			.where(
				and(
					eq(eventAttendees.eventId, event.id),
					sql`lower(${eventAttendees.email}) = ${from}`,
					isNull(eventAttendees.deletedAt),
				),
			)
			.get();
		if (!guest) continue;
		// Bodies are fetched newest first, so an earlier answer can arrive here later.
		const answeredAt = stampOf(component);
		if (guest.respondedAt && answeredAt < guest.respondedAt) continue;
		db.update(eventAttendees)
			.set({ status, respondedAt: answeredAt, updatedAt: now() })
			.where(eq(eventAttendees.id, guest.id))
			.run();
		changed = true;
	}
	return changed;
}

/** Hands every calendar part of a received message to `readReply`. Never fails the sync. */
export function readReplies(message: ParsedMessage, db: Db = getDb()): void {
	if (!message.from) return;
	for (const attachment of message.attachments) {
		const type = attachment.mimeType.toLowerCase();
		if (type !== "text/calendar" && type !== "application/ics" && !/\.ics$/i.test(attachment.filename)) continue;
		try {
			readReply(attachment.content.toString("utf8"), message.from.address, db);
		} catch {
			// An answer that cannot be read leaves the guest as they were.
		}
	}
}
