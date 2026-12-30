/**
 * Keeping connected calendars and their server the same, both ways
 * (decision 118).
 *
 * Each calendar is pushed first and then pulled. A write carries If-Match, so
 * a resource that changed on the server is not overwritten: the server's
 * version is read again and wins, and the event says so once. Nothing is tried
 * twice in one pass, so a refusal can never loop. Nothing runs while Juno is
 * locked.
 */
import { and, eq, isNotNull, isNull } from "drizzle-orm";
import type { CalendarAccount, CalendarAccountInput } from "../../shared/types";
import { getDb, type Db } from "../db";
import { now } from "../db/columns";
import { calendarAccounts, calendarEvents, calendarRemoteCalendars, calendarRemoteDeletions } from "../db/schema";
import { CalDavError, listing, openSession, refusal, send, serverAddress, type CalDavNet, type CalDavSession } from "./caldav-client";
import { readResource, writeResource } from "./caldav-ics";
import { multigetBody, parseMultistatus, propfindBody, propRaw, propText, syncBody } from "./caldav-xml";
import * as accounts from "./calendar-accounts";
import {
	onPendingChange,
	removeRemoteEvents,
	settleDeletion,
	storeRemoteEvent,
	toIcsEvent,
} from "./calendar-remote";
import { systemTimeZone } from "./calendar-time";
import { credentialStore } from "./mail-credentials";

export const CONFLICT_NOTICE = "Changed on the server; your edit was not kept.";
export const REFUSED_NOTICE = "The server did not take your change.";
export const KEPT_LOCAL_NOTICE = "The server did not take this event, so it is kept in Juno only.";

const BATCH = 50;
const MAX_PAGES = 20;

type CalendarRow = typeof calendarRemoteCalendars.$inferSelect;
type EventRow = typeof calendarEvents.$inferSelect;

let paused: () => boolean = () => false;
let changed: () => void = () => {};

export function configureCalDav(options: { isPaused?: () => boolean; onChanged?: () => void }): void {
	paused = options.isPaused ?? (() => false);
	changed = options.onChanged ?? (() => {});
}

/** A 4xx that will say the same thing next time. */
function isFinalRefusal(status: number): boolean {
	return status >= 400 && status < 500 && ![401, 404, 408, 423, 429].includes(status);
}

function etagOf(headers: Headers): string | null {
	const etag = headers.get("etag");
	// A weak validator does not work with If-Match; the next pull fetches the real one.
	return etag && !etag.startsWith("W/") ? etag : null;
}

/** Reads one resource as the server has it now, and stores it. False when it is gone. */
async function takeServerVersion(
	session: CalDavSession,
	calendar: CalendarRow,
	href: string,
	notice: string,
	db: Db,
): Promise<boolean> {
	const response = await send(session, "GET", href);
	if (response.status === 404 || response.status === 410) return false;
	if (response.status !== 200) throw refusal(href, response.status);
	const ics = new TextDecoder().decode(response.bytes);
	const read = readResource(ics, systemTimeZone());
	if (!read) return false;
	storeRemoteEvent(
		{
			calendarId: calendar.id,
			href,
			etag: etagOf(response.headers),
			ics,
			event: read.event,
			readOnly: read.readOnly || calendar.readOnly,
			notice,
		},
		db,
	);
	return true;
}

/* ------------------------------------------------------------------ push */

async function pushDeletions(session: CalDavSession, calendar: CalendarRow, db: Db): Promise<void> {
	const waiting = db
		.select()
		.from(calendarRemoteDeletions)
		.where(and(eq(calendarRemoteDeletions.calendarId, calendar.id), isNull(calendarRemoteDeletions.deletedAt)))
		.all();
	for (const deletion of waiting) {
		if (paused()) return;
		const response = await send(session, "DELETE", deletion.href, {
			headers: deletion.etag ? { "if-match": deletion.etag } : {},
		});
		const { status } = response;
		if ((status >= 200 && status < 300) || status === 404 || status === 410) {
			settleDeletion(deletion.id, db);
			continue;
		}
		if (status !== 412 && !isFinalRefusal(status)) throw refusal(deletion.href, status);
		// The server's version wins, so the event comes back.
		const event = db.select().from(calendarEvents).where(eq(calendarEvents.id, deletion.eventId)).get();
		if (event?.deletedAt && event.remoteCalendarId === calendar.id) {
			db.update(calendarEvents).set({ remoteHref: deletion.href }).where(eq(calendarEvents.id, event.id)).run();
		}
		await takeServerVersion(session, calendar, deletion.href, status === 412 ? CONFLICT_NOTICE : REFUSED_NOTICE, db);
		settleDeletion(deletion.id, db);
	}
}

async function pushOne(session: CalDavSession, calendar: CalendarRow, row: EventRow, db: Db): Promise<void> {
	const href = row.remoteHref ?? `${calendar.href}${row.id}.ics`;
	const ics = writeResource(row.remoteIcs, toIcsEvent(row, db), systemTimeZone());
	const headers: Record<string, string> = { "content-type": "text/calendar; charset=utf-8" };
	if (!row.remoteHref) headers["if-none-match"] = "*";
	else if (row.remoteEtag) headers["if-match"] = row.remoteEtag;
	const response = await send(session, "PUT", href, { body: ics, headers });
	const { status } = response;

	if (status >= 200 && status < 300) {
		const current = db.select().from(calendarEvents).where(eq(calendarEvents.id, row.id)).get();
		// Removed or moved while the request was out: what was just written has to go again.
		if (!current || current.deletedAt || current.remoteCalendarId !== calendar.id) {
			db.insert(calendarRemoteDeletions)
				.values({ calendarId: calendar.id, eventId: row.id, href, etag: etagOf(response.headers) })
				.run();
			return;
		}
		db.update(calendarEvents)
			.set({
				remoteHref: href,
				remoteEtag: etagOf(response.headers),
				remoteIcs: ics,
				// Edited again while the request was out: that edit still has to go.
				...(current.updatedAt === row.updatedAt ? { remotePending: null } : {}),
			})
			.where(eq(calendarEvents.id, row.id))
			.run();
		return;
	}
	if (status !== 412 && !isFinalRefusal(status)) throw refusal(href, status);
	const notice = status === 412 ? CONFLICT_NOTICE : REFUSED_NOTICE;
	if (row.remoteHref || status === 412) {
		if (!row.remoteHref) {
			db.update(calendarEvents).set({ remoteHref: href }).where(eq(calendarEvents.id, row.id)).run();
		}
		if (!(await takeServerVersion(session, calendar, href, notice, db))) removeRemoteEvents([row.id], db);
		return;
	}
	// Never on the server, and it will not have it: the event stays in Juno rather than being lost.
	db.update(calendarEvents)
		.set({ remoteCalendarId: null, remotePending: null, remoteNotice: KEPT_LOCAL_NOTICE, updatedAt: now() })
		.where(eq(calendarEvents.id, row.id))
		.run();
}

async function push(session: CalDavSession, calendar: CalendarRow, db: Db): Promise<void> {
	await pushDeletions(session, calendar, db);
	const waiting = db
		.select()
		.from(calendarEvents)
		.where(
			and(
				eq(calendarEvents.remoteCalendarId, calendar.id),
				isNotNull(calendarEvents.remotePending),
				isNull(calendarEvents.deletedAt),
			),
		)
		.all();
	for (const row of waiting) {
		if (paused()) return;
		await pushOne(session, calendar, row, db);
	}
}

/* ------------------------------------------------------------------ pull */

interface Changes {
	/** Address to etag, for what is there now. */
	present: Map<string, string | null>;
	gone: string[];
	/** `present` is the whole collection, so anything not in it went. */
	complete: boolean;
	syncToken: string | null;
}

/** RFC 6578. Null when the server will not take the token any more. */
async function sinceToken(session: CalDavSession, calendar: CalendarRow, token: string | null): Promise<Changes | null> {
	const changes: Changes = { present: new Map(), gone: [], complete: !token, syncToken: token };
	for (let page = 0; page < MAX_PAGES; page++) {
		const response = await send(session, "REPORT", calendar.href, {
			body: syncBody(changes.syncToken),
			headers: { depth: "0" },
		});
		if (response.status !== 207) {
			if (token && [400, 403, 409, 412].includes(response.status)) return null;
			throw refusal(calendar.href, response.status);
		}
		const found = parseMultistatus(new TextDecoder().decode(response.bytes));
		let truncated = false;
		for (const item of found.responses) {
			const href = new URL(item.href, response.url).href;
			if (item.status === 507) truncated = true;
			else if (item.status === 404) changes.gone.push(href);
			else if (href !== calendar.href) changes.present.set(href, propText(item, "getetag"));
		}
		changes.syncToken = found.syncToken;
		if (!truncated) break;
	}
	return changes;
}

async function everything(session: CalDavSession, calendar: CalendarRow): Promise<Changes> {
	const found = await listing(session, "PROPFIND", calendar.href, "1", propfindBody(["d:getetag"]));
	const present = new Map<string, string | null>();
	for (const item of found.responses) {
		const href = new URL(item.href, found.url).href;
		const etag = propText(item, "getetag");
		if (href !== calendar.href && etag) present.set(href, etag);
	}
	return { present, gone: [], complete: true, syncToken: null };
}

async function pull(session: CalDavSession, calendar: CalendarRow, db: Db): Promise<void> {
	const state = await listing(
		session,
		"PROPFIND",
		calendar.href,
		"0",
		propfindBody(["d:sync-token", "cs:getctag"]),
	);
	const offered = state.responses.map((r) => propText(r, "sync-token")).find((t) => t) ?? null;
	const ctag = state.responses.map((r) => propText(r, "getctag")).find((t) => t) ?? null;

	let changes: Changes;
	if (offered) {
		changes =
			(await sinceToken(session, calendar, calendar.syncToken)) ??
			(await sinceToken(session, calendar, null))!;
	} else {
		if (ctag && ctag === calendar.ctag) return;
		changes = await everything(session, calendar);
	}

	const rows = db
		.select()
		.from(calendarEvents)
		.where(and(eq(calendarEvents.remoteCalendarId, calendar.id), isNotNull(calendarEvents.remoteHref)))
		.all();
	const known = new Map(rows.filter((row) => !row.deletedAt).map((row) => [row.remoteHref!, row]));
	// What is still on its way out is left alone: its write finds out what the server has.
	const leaving = new Set(
		db
			.select({ href: calendarRemoteDeletions.href })
			.from(calendarRemoteDeletions)
			.where(and(eq(calendarRemoteDeletions.calendarId, calendar.id), isNull(calendarRemoteDeletions.deletedAt)))
			.all()
			.map((row) => row.href),
	);

	const wanted: string[] = [];
	for (const [href, etag] of changes.present) {
		const row = known.get(href);
		if (leaving.has(href) || row?.remotePending) continue;
		if (row && etag !== null && row.remoteEtag === etag) continue;
		wanted.push(href);
	}

	for (let start = 0; start < wanted.length; start += BATCH) {
		if (paused()) return;
		const paths = wanted.slice(start, start + BATCH).map((href) => new URL(href).pathname);
		const found = await listing(session, "REPORT", calendar.href, "1", multigetBody(paths));
		for (const item of found.responses) {
			const ics = propRaw(item, "calendar-data");
			if (!ics) continue;
			const read = readResource(ics, systemTimeZone());
			if (!read) continue;
			storeRemoteEvent(
				{
					calendarId: calendar.id,
					href: new URL(item.href, found.url).href,
					etag: propText(item, "getetag"),
					ics,
					event: read.event,
					readOnly: read.readOnly || calendar.readOnly,
				},
				db,
			);
		}
	}

	const gone = changes.complete
		? [...known.keys()].filter((href) => !changes.present.has(href))
		: changes.gone;
	removeRemoteEvents(
		gone.flatMap((href) => {
			const row = known.get(href);
			return row && !row.remotePending ? [row.id] : [];
		}),
		db,
	);

	db.update(calendarRemoteCalendars)
		.set({ syncToken: changes.syncToken, ctag, updatedAt: now() })
		.where(eq(calendarRemoteCalendars.id, calendar.id))
		.run();
}

/* ------------------------------------------------------------- accounts */

function plain(cause: unknown, host: string): string {
	return cause instanceof CalDavError ? cause.message : `Juno could not sync ${host}. Try again later.`;
}

async function syncNow(id: string, db: Db, net: CalDavNet): Promise<CalendarAccount> {
	const account = accounts.requireAccount(id, db);
	if (paused()) return accounts.toAccount(account, db);
	const attempt = now();
	let error: string | null = null;
	try {
		let password: string | null;
		try {
			password = credentialStore().get(account.credentialKey);
		} catch {
			password = null;
		}
		if (!password) {
			throw new CalDavError(`The password for ${account.host} is no longer kept on this computer. Enter it again.`);
		}
		const session = openSession(serverAddress(account.serverUrl), account.username, password, net);
		for (const calendar of accounts.calendarRows(id, db)) {
			if (paused()) break;
			if (!calendar.synced) continue;
			await push(session, calendar, db);
			await pull(session, calendar, db);
		}
	} catch (cause) {
		error = plain(cause, account.host);
	}
	db.update(calendarAccounts)
		.set({
			lastAttemptAt: attempt,
			lastError: error,
			...(error || paused() ? {} : { lastSyncedAt: now() }),
			updatedAt: now(),
		})
		.where(and(eq(calendarAccounts.id, id), isNull(calendarAccounts.deletedAt)))
		.run();
	changed();
	const row = db.select().from(calendarAccounts).where(eq(calendarAccounts.id, id)).get()!;
	return accounts.toAccount(row, db);
}

const running = new Map<string, Promise<CalendarAccount>>();

/** Syncs one account. A failure is written on its row in plain words, not thrown. */
export function syncAccount(id: string, db: Db = getDb(), net: CalDavNet = {}): Promise<CalendarAccount> {
	const current = running.get(id);
	// Something may have changed since that pass looked, so one more follows it.
	if (current) return current.then(() => syncAccount(id, db, net));
	const work = syncNow(id, db, net).finally(() => running.delete(id));
	running.set(id, work);
	return work;
}

/** Connects an account and brings its events in straight away. */
export async function connectAccount(
	input: CalendarAccountInput,
	ticked: string[],
	db: Db = getDb(),
	net: CalDavNet = {},
): Promise<CalendarAccount> {
	const account = await accounts.connect(input, ticked, db, net);
	return syncAccount(account.id, db, net);
}

export async function setCalendarSynced(
	calendarId: string,
	synced: boolean,
	db: Db = getDb(),
	net: CalDavNet = {},
): Promise<CalendarAccount> {
	const account = await accounts.setSynced(calendarId, synced, db);
	return syncAccount(account.id, db, net);
}

export async function changeAccountPassword(
	id: string,
	password: string,
	db: Db = getDb(),
	net: CalDavNet = {},
): Promise<CalendarAccount> {
	await accounts.changePassword(id, password, db, net);
	return syncAccount(id, db, net);
}

export async function syncAll(db: Db = getDb(), net: CalDavNet = {}): Promise<void> {
	for (const account of accounts.accountRows(db)) {
		if (paused()) return;
		await syncAccount(account.id, db, net);
	}
}

/* ------------------------------------------------------------- schedule */

const TICK_MS = 60_000;
const INTERVAL_MS = 15 * 60_000;
const FIRST_RUN_DELAY_MS = 25_000;
const AFTER_EDIT_MS = 2_000;
let timer: NodeJS.Timeout | null = null;
let soon: NodeJS.Timeout | null = null;
/** Accounts synced since Juno started: the others go at the first unlocked tick. */
const seen = new Set<string>();

async function runDue(db: Db): Promise<void> {
	for (const account of accounts.accountRows(db)) {
		if (paused()) return;
		const last = account.lastAttemptAt ? Date.parse(account.lastAttemptAt) : 0;
		if (seen.has(account.id) && Date.now() - last < INTERVAL_MS) continue;
		seen.add(account.id);
		await syncAccount(account.id, db);
	}
}

export function startScheduler(): void {
	if (timer) return;
	const tick = () => {
		if (!paused()) void runDue(getDb()).catch(() => undefined);
	};
	setTimeout(tick, FIRST_RUN_DELAY_MS).unref();
	timer = setInterval(tick, TICK_MS);
	timer.unref();
	// An edit goes up shortly after it is made, and a few edits in one go.
	onPendingChange(() => {
		if (soon) clearTimeout(soon);
		soon = setTimeout(() => {
			if (!paused()) void syncAll().catch(() => undefined);
		}, AFTER_EDIT_MS);
		soon.unref();
	});
}

export function stopScheduler(): void {
	if (timer) clearInterval(timer);
	if (soon) clearTimeout(soon);
	timer = null;
	soon = null;
	onPendingChange(null);
}
