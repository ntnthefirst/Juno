/**
 * Calendar accounts over CalDAV: connecting one, which of its calendars are
 * synced, and taking it away (decision 118).
 *
 * - **Connecting and removing are a person's acts in the window.** There is no
 *   tool for either, as there is none for typing a mail password.
 * - **The password goes to the credential store** and comes out only inside
 *   this file and ./caldav-sync.ts, to sign a request. It is never returned,
 *   logged or put in an error.
 */
import { and, asc, eq, inArray, isNull } from "drizzle-orm";
import type {
	CalendarAccount,
	CalendarAccountInput,
	CalendarColour,
	CalendarDiscovery,
	CalendarRemoteCalendar,
} from "../../shared/types";
import { getDb, type Db } from "../db";
import { LOCAL_OWNER_ID, now, uuidv7 } from "../db/columns";
import { calendarAccounts, calendarEvents, calendarRemoteCalendars, calendarRemoteDeletions } from "../db/schema";
import { CalDavError, discover, openSession, serverAddress, type CalDavNet } from "./caldav-client";
import { clearNotice } from "./calendar-remote";
import { credentialStore } from "./mail-credentials";

type AccountRow = typeof calendarAccounts.$inferSelect;
type CalendarRow = typeof calendarRemoteCalendars.$inferSelect;

/** Handed out in turn, so two calendars of one account are told apart. */
const COLOURS: CalendarColour[] = ["tone-1-ink", "tone-3-ink", "tone-5-ink", "tone-7-ink", "tone-2-ink", "tone-4-ink"];

export class CalendarAccountError extends Error {
	constructor(message: string) {
		super(message);
		this.name = "CalendarAccountError";
	}
}

function alive() {
	return and(eq(calendarAccounts.ownerId, LOCAL_OWNER_ID), isNull(calendarAccounts.deletedAt));
}

function toCalendar(row: CalendarRow): CalendarRemoteCalendar {
	return {
		id: row.id,
		name: row.name,
		colour: row.colour as CalendarColour,
		synced: row.synced,
		readOnly: row.readOnly,
	};
}

export function calendarRows(accountId: string, db: Db): CalendarRow[] {
	return db
		.select()
		.from(calendarRemoteCalendars)
		.where(and(eq(calendarRemoteCalendars.accountId, accountId), isNull(calendarRemoteCalendars.deletedAt)))
		.orderBy(asc(calendarRemoteCalendars.createdAt), asc(calendarRemoteCalendars.id))
		.all();
}

export function toAccount(row: AccountRow, db: Db): CalendarAccount {
	return {
		id: row.id,
		ownerId: row.ownerId,
		createdAt: row.createdAt,
		updatedAt: row.updatedAt,
		deletedAt: row.deletedAt,
		host: row.host,
		username: row.username,
		lastSyncedAt: row.lastSyncedAt,
		lastAttemptAt: row.lastAttemptAt,
		lastError: row.lastError,
		calendars: calendarRows(row.id, db).map(toCalendar),
	};
}

export function requireAccount(id: string, db: Db): AccountRow {
	const row = db.select().from(calendarAccounts).where(and(alive(), eq(calendarAccounts.id, id))).get();
	if (!row) throw new CalendarAccountError(`No calendar account with id "${id}". It does not exist or it was removed.`);
	return row;
}

export function accountRows(db: Db): AccountRow[] {
	return db
		.select()
		.from(calendarAccounts)
		.where(alive())
		.orderBy(asc(calendarAccounts.createdAt), asc(calendarAccounts.id))
		.all();
}

export async function list(db: Db = getDb()): Promise<CalendarAccount[]> {
	return accountRows(db).map((row) => toAccount(row, db));
}

export async function get(id: string, db: Db = getDb()): Promise<CalendarAccount> {
	return toAccount(requireAccount(id, db), db);
}

function checkLogin(input: CalendarAccountInput) {
	const server = serverAddress(input.server);
	const username = input.username.trim();
	if (!username) throw new CalendarAccountError("A calendar account needs a user name.");
	if (!input.password) throw new CalendarAccountError("A calendar account needs an app password.");
	return { server, username, password: input.password };
}

function requireStore() {
	const store = credentialStore();
	if (!store.isAvailable()) {
		throw new CalendarAccountError(
			"This computer cannot keep the password safe right now, so nothing was saved. Try again after signing in to your computer again.",
		);
	}
	return store;
}

async function found(input: CalendarAccountInput, net: CalDavNet) {
	const login = checkLogin(input);
	const calendars = await discover(openSession(login.server, login.username, login.password, net));
	if (calendars.length === 0) throw new CalDavError(`${login.server.host} has no calendar with events for this login.`);
	return { ...login, calendars };
}

/** What the account holds, saving nothing. */
export async function find(input: CalendarAccountInput, net: CalDavNet = {}): Promise<CalendarDiscovery> {
	const { server, calendars } = await found(input, net);
	return {
		host: server.host,
		calendars: calendars.map(({ href, name, readOnly }) => ({ href, name, readOnly })),
	};
}

/** Saves the account with the ticked calendars. The first sync is the caller's next step. */
export async function connect(
	input: CalendarAccountInput,
	ticked: string[],
	db: Db = getDb(),
	net: CalDavNet = {},
): Promise<CalendarAccount> {
	const { server, username, password, calendars } = await found(input, net);
	const wanted = new Set(ticked);
	if (!calendars.some((calendar) => wanted.has(calendar.href))) {
		throw new CalendarAccountError("Tick at least one calendar to sync.");
	}
	if (accountRows(db).some((row) => row.host === server.host && row.username === username)) {
		throw new CalendarAccountError(`This account on ${server.host} is already connected.`);
	}
	const store = requireStore();
	const id = uuidv7();
	const key = `calendar-account:${id}`;
	store.set(key, password);
	try {
		db.transaction(() => {
			db.insert(calendarAccounts)
				.values({ id, serverUrl: server.href, host: server.host, username, credentialKey: key })
				.run();
			calendars.forEach((calendar, index) => {
				db.insert(calendarRemoteCalendars)
					.values({
						accountId: id,
						href: calendar.href,
						name: calendar.name,
						colour: COLOURS[index % COLOURS.length]!,
						synced: wanted.has(calendar.href),
						readOnly: calendar.readOnly,
					})
					.run();
			});
		});
	} catch (cause) {
		store.delete(key);
		throw cause;
	}
	return get(id, db);
}

/** A new app password, checked against the server before it replaces the old one. */
export async function changePassword(
	id: string,
	password: string,
	db: Db = getDb(),
	net: CalDavNet = {},
): Promise<CalendarAccount> {
	const row = requireAccount(id, db);
	await found({ server: row.serverUrl, username: row.username, password }, net);
	requireStore().set(row.credentialKey, password);
	db.update(calendarAccounts).set({ lastError: null, updatedAt: now() }).where(eq(calendarAccounts.id, id)).run();
	return get(id, db);
}

/** Takes the events of calendars out of Juno, or keeps them as Juno's own. Nothing changes on the server. */
function detach(calendarIds: string[], keep: boolean, db: Db): void {
	if (calendarIds.length === 0) return;
	const stamp = now();
	db.update(calendarRemoteDeletions)
		.set({ deletedAt: stamp, updatedAt: stamp })
		.where(and(inArray(calendarRemoteDeletions.calendarId, calendarIds), isNull(calendarRemoteDeletions.deletedAt)))
		.run();
	db.update(calendarEvents)
		.set({
			...(keep ? {} : { deletedAt: stamp }),
			remoteCalendarId: null,
			remoteHref: null,
			remoteEtag: null,
			remoteIcs: null,
			remoteReadOnly: false,
			remotePending: null,
			remoteNotice: null,
			updatedAt: stamp,
		})
		.where(and(inArray(calendarEvents.remoteCalendarId, calendarIds), isNull(calendarEvents.deletedAt)))
		.run();
}

/** Ticks or unticks one calendar. Unticking takes its events out of Juno, and leaves the server alone. */
export async function setSynced(calendarId: string, synced: boolean, db: Db = getDb()): Promise<CalendarAccount> {
	const calendar = db
		.select()
		.from(calendarRemoteCalendars)
		.where(and(eq(calendarRemoteCalendars.id, calendarId), isNull(calendarRemoteCalendars.deletedAt)))
		.get();
	if (!calendar) throw new CalendarAccountError(`No calendar with id "${calendarId}".`);
	requireAccount(calendar.accountId, db);
	db.transaction(() => {
		if (!synced) detach([calendarId], false, db);
		db.update(calendarRemoteCalendars)
			.set({ synced, syncToken: null, ctag: null, updatedAt: now() })
			.where(eq(calendarRemoteCalendars.id, calendarId))
			.run();
	});
	return get(calendar.accountId, db);
}

/**
 * Removes the account and forgets its password. `keepEvents` leaves what was
 * synced in Juno as ordinary events; otherwise they go. The server is not
 * touched either way.
 */
export async function remove(id: string, options: { keepEvents: boolean }, db: Db = getDb()): Promise<void> {
	const row = requireAccount(id, db);
	const calendars = calendarRows(id, db).map((calendar) => calendar.id);
	const stamp = now();
	db.transaction(() => {
		detach(calendars, options.keepEvents, db);
		db.update(calendarRemoteCalendars)
			.set({ deletedAt: stamp, updatedAt: stamp })
			.where(eq(calendarRemoteCalendars.accountId, id))
			.run();
		db.update(calendarAccounts).set({ deletedAt: stamp, updatedAt: stamp }).where(eq(calendarAccounts.id, id)).run();
	});
	try {
		credentialStore().delete(row.credentialKey);
	} catch {
		// The row is gone either way.
	}
}

/** What an agent is told: the host and the calendars, never the login. */
export async function summaries(db: Db = getDb()) {
	return accountRows(db).map((row) => ({
		id: row.id,
		host: row.host,
		lastSyncedAt: row.lastSyncedAt,
		lastError: row.lastError,
		calendars: calendarRows(row.id, db).map(toCalendar),
	}));
}

/** The line about a lost edit has been read. */
export async function seenNotice(eventId: string, db: Db = getDb()): Promise<void> {
	clearNotice(eventId, db);
}

/** What the owner reads before approving an agent's request to sync. */
export function reviewSync(id: string, db: Db = getDb()): { summary: string; preview: string } {
	const row = requireAccount(id, db);
	return {
		summary: `Sync the calendars on ${row.host}`,
		preview: `Juno will sign in to ${row.host}, send the changes waiting here and fetch what changed there.`,
	};
}
