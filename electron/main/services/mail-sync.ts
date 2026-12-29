/**
 * The sync loop: pulls each enabled folder of each account into SQLite,
 * headers first and bodies second, resumably.
 *
 * Every run is bounded. A folder with forty thousand messages is pulled a few
 * thousand headers and a few hundred bodies at a time, and the next run picks
 * up where this one stopped, because "what is missing" is recomputed from the
 * rows rather than remembered in a cursor that can go stale. UIDVALIDITY is
 * checked on every open, and a change throws the folder's local state away.
 *
 * Nothing in here writes to the server. The source interface has no method
 * that could. The one thing that does act on the server after a pass is the
 * mailbox rules, and they are not called from here: the app hands this module a
 * hook (`afterInbox`), so the sync keeps no import of the filing code. Read
 * states set offline reach the server the same way, through `afterPass`.
 */
import type { MailSyncStatus } from "../../shared/types";
import { getDb, type Db } from "../db";
import { now } from "../db/columns";
import { eq } from "drizzle-orm";
import { mailFolders } from "../db/schema";
import * as accounts from "./mail-accounts";
import * as invitations from "./calendar-invitations";
import { MAX_SOURCE_BYTES, parseMessage } from "./mail-parse";
import { describeMailError, openMailbox, type MailboxSource } from "./mail-source";
import * as store from "./mail-store";

/** Headers pulled per folder per run. */
const HEADER_BATCH = 2000;
const MIN_HEADER_BATCH = 1;
/** Bodies pulled per folder per run. Each is a round trip, so this is the slow part. */
const BODY_BATCH = 150;
/** How many of the newest local messages get their flags refreshed per run. */
const FLAG_REFRESH = 1000;
/** Headers stored per transaction. */
const STORE_CHUNK = 250;

const SCHEDULER_TICK_MS = 60 * 1000;
const FIRST_RUN_DELAY_MS = 8 * 1000;
/**
 * How soon a run that left work behind is followed by another.
 *
 * One run pulls a bounded number of headers and bodies, so a mailbox of any
 * size needs several. Waiting the account's whole interval between them means a
 * first sync of forty thousand messages finishes next week, and in the meantime
 * the list is a fraction of the mailbox with no explanation. Coming straight
 * back drains it in minutes and stops on its own when nothing is left.
 */
const FOLLOW_UP_MS = 10 * 1000;

type Listener = (status: MailSyncStatus) => void;

interface SyncConfig {
	mailDir: string;
	/** True while the app is locked. No sync starts, and a running one stops early. */
	isPaused?: () => boolean;
	/**
	 * Headers pulled per folder per run. Only a test sets this, so the resume
	 * across several runs can be exercised without two thousand fake messages.
	 */
	headerBatch?: number;
	/**
	 * Runs after the inbox of an account has been pulled, with that account. The
	 * mailbox rules are this (decision 64). It is awaited so that the folder
	 * counts written at the end of the pass include what it moved, and an error
	 * from it never fails the sync.
	 */
	afterInbox?: (accountId: string, db: Db) => Promise<unknown>;
	/**
	 * Runs after every folder of an account has been pulled, with that account.
	 * The read states set while the server could not be reached are written to
	 * it here, because a pass that got this far has reached it. Awaited, and an
	 * error from it never fails the sync: the states stay pending for the next.
	 */
	afterPass?: (accountId: string, db: Db) => Promise<unknown>;
}

let config: SyncConfig | null = null;
const listeners = new Set<Listener>();
const statuses = new Map<string, MailSyncStatus>();
const running = new Set<string>();
let schedulerTimer: NodeJS.Timeout | null = null;
const followUps = new Map<string, NodeJS.Timeout>();

export function configureMailSync(next: SyncConfig): void {
	config = next;
}

function mailDir(): string {
	if (!config) throw new Error("Mail sync was used before the app configured it.");
	return config.mailDir;
}

function paused(): boolean {
	return config?.isPaused?.() ?? false;
}

function headerBatch(): number {
	return Math.max(MIN_HEADER_BATCH, config?.headerBatch ?? HEADER_BATCH);
}

function idle(accountId: string): MailSyncStatus {
	return {
		accountId,
		phase: "idle",
		folderPath: null,
		done: 0,
		total: 0,
		startedAt: null,
		finishedAt: null,
		error: null,
		newMessages: 0,
		fetchedBodies: 0,
		pending: 0,
	};
}

function publish(status: MailSyncStatus): void {
	statuses.set(status.accountId, status);
	for (const listener of listeners) listener(status);
}

export function onChange(listener: Listener): () => void {
	listeners.add(listener);
	return () => listeners.delete(listener);
}

/** The last known state of every account that has been synced this session. */
export function status(): MailSyncStatus[] {
	return [...statuses.values()];
}

export function statusFor(accountId: string): MailSyncStatus {
	return statuses.get(accountId) ?? idle(accountId);
}

export function isRunning(accountId?: string): boolean {
	return accountId ? running.has(accountId) : running.size > 0;
}

function horizonDate(days: number): string {
	const date = new Date();
	date.setUTCDate(date.getUTCDate() - days);
	return date.toISOString().slice(0, 10);
}

class SyncStopped extends Error {
	constructor() {
		super("Sync stopped because Juno was locked.");
		this.name = "SyncStopped";
	}
}

function checkPaused(): void {
	if (paused()) throw new SyncStopped();
}

async function syncFolder(
	db: Db,
	source: MailboxSource,
	account: { id: string; email: string; username: string; horizonDays: number },
	folder: store.FolderRow,
	progress: MailSyncStatus,
): Promise<void> {
	const step = (patch: Partial<MailSyncStatus>) => publish({ ...progress, ...patch, folderPath: folder.path });

	checkPaused();
	const mailbox = await source.openFolder(folder.path);

	if (folder.uidValidity !== null && folder.uidValidity !== mailbox.uidValidity) {
		store.resetFolder(db, folder.id, mailbox.uidValidity);
		folder = { ...folder, uidValidity: mailbox.uidValidity, syncedHorizonDays: null };
	}

	const local = store.localUids(db, folder.id);
	const minLocal = local[0];
	const needsListing = local.length === 0 || folder.syncedHorizonDays !== account.horizonDays;

	// Everything the server has from the horizon on, plus everything at or above
	// the oldest local UID, which is what makes deletions detectable: any local
	// message the server no longer lists in that range is gone.
	let serverUids = await source.searchUids({
		...(needsListing ? { since: horizonDate(account.horizonDays) } : {}),
		...(minLocal !== undefined ? { uidFrom: minLocal } : {}),
	});

	// A first sync that finds nothing inside the horizon and a mailbox that is
	// not empty means the horizon missed the account's mail, not that there is
	// none: a business address that goes quiet for a while has its most recent
	// message older than a 30 or 90 day window on the very first sync. Falling
	// back to the newest messages by UID, bounded the same as any other run,
	// is what a person actually wants instead of an account that looks synced
	// and empty. A later run with real local data goes back to the horizon-only
	// listing above; this only fires once, before there is anything local yet.
	if (local.length === 0 && serverUids.length === 0 && mailbox.exists > 0) {
		serverUids = await source.searchUids({ uidFrom: Math.max(1, mailbox.uidNext - headerBatch()) });
	}

	const present = new Set(serverUids);
	const have = new Set(local);

	if (minLocal !== undefined) store.markMissing(db, folder.id, present);

	const outstanding = serverUids.filter((uid) => !have.has(uid)).sort((a, b) => b - a);
	const missing = outstanding.slice(0, headerBatch());
	// One run pulls at most HEADER_BATCH headers, newest first, so a mailbox
	// with more than that inside the horizon finishes over several runs.
	const capped = outstanding.length > missing.length;
	const own = store.ownAddressesFor(account.email, account.username);

	step({ phase: "headers", done: 0, total: missing.length });
	for (let i = 0; i < missing.length; i += STORE_CHUNK) {
		checkPaused();
		const headers = await source.fetchHeaders(missing.slice(i, i + STORE_CHUNK));
		let created = 0;
		db.transaction(() => {
			for (const header of headers) {
				if (store.storeHeader(db, account.id, folder.id, header, own).created) created += 1;
			}
		});
		progress.newMessages += created;
		step({ phase: "headers", done: Math.min(i + STORE_CHUNK, missing.length), total: missing.length });
	}

	// Read and flagged states move on the server without the message changing.
	// The newest thousand cover what a person is likely to be looking at.
	const fetchedSet = new Set(missing);
	const refresh = local.filter((uid) => !fetchedSet.has(uid)).slice(-FLAG_REFRESH);
	if (refresh.length > 0) {
		checkPaused();
		const flags = await source.fetchFlags(refresh);
		db.transaction(() => {
			store.applyFlags(db, folder.id, flags);
		});
	}

	const pending = store.pendingBodies(db, folder.id, BODY_BATCH);
	step({ phase: "bodies", done: 0, total: pending.length });
	for (const [index, message] of pending.entries()) {
		checkPaused();
		try {
			const raw = await source.fetchSource(message.uid, MAX_SOURCE_BYTES);
			if (raw === null) {
				store.storeBodyError(db, message.id, "The server no longer has this message.");
				continue;
			}
			const parsed = await parseMessage(raw);
			store.storeBody(db, message.id, parsed, mailDir());
			// An answer to an invitation changes the guest's row and nothing else.
			invitations.readReplies(parsed, db);
			progress.fetchedBodies += 1;
		} catch (error) {
			// One unparseable message must not stop the rest, and must not be
			// retried on every run either.
			store.storeBodyError(
				db,
				message.id,
				error instanceof Error ? error.message.slice(0, 500) : "Could not read this message.",
			);
		}
		if ((index + 1) % 10 === 0 || index + 1 === pending.length) {
			step({ phase: "bodies", done: index + 1, total: pending.length });
		}
	}

	// What this run knew about and did not reach. A bounded run is the design,
	// but a list that stops early with nothing saying so is the bug this number
	// exists to make visible, and the scheduler uses it to come straight back.
	progress.pending += outstanding.length - missing.length + store.countPendingBodies(db, folder.id);

	// New mail in the inbox is the only thing the mailbox rules look at. A rule
	// that cannot run, or a hook that throws, leaves the mail where it is and
	// the sync going.
	if (folder.specialUse === "inbox" && config?.afterInbox && !paused()) {
		try {
			await config.afterInbox(account.id, db);
		} catch {
			// The rules write their own failures to the history. Nothing to add.
		}
	}

	db.update(mailFolders)
		.set({
			uidValidity: mailbox.uidValidity,
			uidNext: mailbox.uidNext,
			// Only claim the horizon once it has actually been walked. A capped
			// run leaves this null so the next one lists from the horizon again
			// rather than from the oldest uid it happens to hold: that listing
			// starts at the oldest local message, so anything older inside the
			// horizon that this run did not reach would never be asked for again
			// and the folder would sit permanently half synced.
			syncedHorizonDays: capped ? null : account.horizonDays,
			lastSyncAt: now(),
			updatedAt: now(),
		})
		.where(eq(mailFolders.id, folder.id))
		.run();
	store.refreshFolderCounts(db, folder.id);
}

/**
 * One full pass over an account. Returns the final status; the same object is
 * also published to listeners along the way. A second call for an account
 * already running returns that run's current status rather than starting
 * another connection to the same server.
 */
export async function syncAccount(accountId: string, db: Db = getDb()): Promise<MailSyncStatus> {
	if (running.has(accountId)) return statusFor(accountId);
	if (paused()) return statusFor(accountId);

	const account = await accounts.get(accountId, db);
	if (!account) throw new Error("That mail account does not exist.");

	// Before anything is pulled, so what the mailbox already holds counts as
	// history for the rules and never as new mail.
	store.ensureRulesSince(db, accountId);

	running.add(accountId);
	const progress: MailSyncStatus = {
		...idle(accountId),
		phase: "connecting",
		startedAt: now(),
	};
	publish(progress);

	let source: MailboxSource | null = null;
	let connection: { host: string; username: string } = { host: account.imapHost, username: account.username };
	try {
		const details = await accounts.connectionFor(accountId, db);
		connection = { host: details.host, username: details.username };
		source = await openMailbox(details);

		publish({ ...progress, phase: "folders" });
		const folders = store.reconcileFolders(db, accountId, await source.listFolders());

		// Inbox first: it is the folder people are waiting on.
		const enabled = folders
			.filter((f) => f.syncEnabled)
			.sort((a, b) => (a.specialUse === "inbox" ? -1 : b.specialUse === "inbox" ? 1 : a.path.localeCompare(b.path)));

		for (const folder of enabled) {
			await syncFolder(db, source, account, folder, progress);
		}

		if (config?.afterPass && !paused()) {
			await config.afterPass(accountId, db).catch(() => undefined);
		}

		await accounts.recordSync(accountId, { error: null }, db);
		const finished: MailSyncStatus = { ...progress, phase: "done", folderPath: null, finishedAt: now() };
		publish(finished);
		if (finished.pending > 0) followUp(accountId);
		return finished;
	} catch (error) {
		const message =
			error instanceof SyncStopped
				? error.message
				: describeMailError(error, connection);
		if (!(error instanceof SyncStopped)) {
			await accounts.recordSync(accountId, { error: message }, db);
		}
		const failed: MailSyncStatus = {
			...progress,
			phase: "failed",
			folderPath: null,
			finishedAt: now(),
			error: message,
		};
		publish(failed);
		return failed;
	} finally {
		running.delete(accountId);
		// Logged out on every path. A leaked connection is a locked-out account.
		await source?.close().catch(() => undefined);
	}
}

/**
 * Pulls one folder now, on its own connection, without waiting for a whole
 * account pass. A move or a delete uses it to show a message in the folder it
 * went to when the server did not say where it landed.
 *
 * It does nothing when the account is already syncing, because that run is
 * either about to reach the folder or has just left it, and a second connection
 * to the same server is how an account gets locked out. A failure is returned
 * to the caller to ignore: the message is already where it was moved to.
 */
export async function syncOneFolder(accountId: string, folderId: string, db: Db = getDb()): Promise<void> {
	if (running.has(accountId) || paused()) return;
	const account = await accounts.get(accountId, db);
	if (!account) return;
	const folder = db.select().from(mailFolders).where(eq(mailFolders.id, folderId)).get();
	if (!folder || folder.accountId !== accountId || folder.deletedAt || !folder.syncEnabled) return;

	running.add(accountId);
	const progress: MailSyncStatus = { ...idle(accountId), phase: "headers", startedAt: now() };
	let source: MailboxSource | null = null;
	try {
		const details = await accounts.connectionFor(accountId, db);
		source = await openMailbox(details);
		await syncFolder(db, source, account, folder, progress);
		publish({ ...progress, phase: "done", folderPath: null, finishedAt: now() });
	} finally {
		running.delete(accountId);
		await source?.close().catch(() => undefined);
	}
}

/** Every enabled account, one after another. Two servers at once is fine; one server twice is not. */
export async function syncAll(db: Db = getDb()): Promise<MailSyncStatus[]> {
	const all = await accounts.list(db);
	const results: MailSyncStatus[] = [];
	for (const account of all) {
		if (!account.syncEnabled) continue;
		results.push(await syncAccount(account.id, db));
	}
	return results;
}

function due(account: { id: string; syncEnabled: boolean; syncIntervalMinutes: number; lastSyncAt: string | null; lastSyncError: string | null }): boolean {
	if (!account.syncEnabled || running.has(account.id)) return false;
	const last = statuses.get(account.id)?.finishedAt ?? account.lastSyncAt;
	if (!last) return true;
	// A failing account is retried at the same interval, not hammered.
	return Date.now() - Date.parse(last) >= account.syncIntervalMinutes * 60 * 1000;
}

async function tick(): Promise<void> {
	if (paused()) return;
	const all = await accounts.list();
	for (const account of all) {
		if (due(account)) await syncAccount(account.id);
	}
}

/** Starts the background schedule: shortly after launch, then per account interval. */
export function startScheduler(): void {
	if (schedulerTimer) return;
	setTimeout(() => void tick().catch(() => undefined), FIRST_RUN_DELAY_MS).unref();
	schedulerTimer = setInterval(() => void tick().catch(() => undefined), SCHEDULER_TICK_MS);
	schedulerTimer.unref();
}

/**
 * Comes back to an account that has more to pull, soon rather than at its
 * interval. Only while the schedule is running: a test that calls syncAccount
 * directly gets one run and no timers.
 */
function followUp(accountId: string): void {
	if (!schedulerTimer || followUps.has(accountId)) return;
	const timer = setTimeout(() => {
		followUps.delete(accountId);
		if (paused()) return;
		void syncAccount(accountId).catch(() => undefined);
	}, FOLLOW_UP_MS);
	timer.unref();
	followUps.set(accountId, timer);
}

export function stopScheduler(): void {
	if (schedulerTimer) clearInterval(schedulerTimer);
	schedulerTimer = null;
	for (const timer of followUps.values()) clearTimeout(timer);
	followUps.clear();
}

/** Test seam. Never called by application code. */
export function resetForTests(): void {
	statuses.clear();
	running.clear();
	listeners.clear();
	stopScheduler();
}
