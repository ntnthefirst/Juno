/**
 * Snoozing a conversation (decision 117): out of the inbox until a time, then
 * back at the top. Local only. Nothing on the mail server changes, and the
 * messages stay in their folders.
 *
 * A conversation comes back when its time passes, when new mail arrives in it,
 * or when a person wakes it. All three go through this file.
 */
import { and, desc, eq, inArray, isNull, notInArray } from "drizzle-orm";
import type { MailSnooze } from "../../shared/types";
import { getDb, type Db } from "../db";
import { now } from "../db/columns";
import { mailAccounts, mailFolders, mailMessages, mailSnoozes, mailThreads } from "../db/schema";
import { notifyChanged } from "./mail-followup-events";
import { ownAddressesFor } from "./mail-store";

type Row = typeof mailSnoozes.$inferSelect;

/** A moment with its zone, as UTC. Anything else is refused: a time with no zone means nothing here. */
export function utcMoment(value: string, what: string): string {
	const at = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:?\d{2})$/.test(value) ? new Date(value) : null;
	if (!at || Number.isNaN(at.getTime())) {
		throw new Error(`${what} needs a date and time with its zone, like 2027-01-04T08:00:00+01:00.`);
	}
	return at.toISOString();
}

function newestMessage(db: Db, threadId: string): typeof mailMessages.$inferSelect | undefined {
	return db
		.select()
		.from(mailMessages)
		.where(and(eq(mailMessages.threadId, threadId), isNull(mailMessages.deletedAt)))
		.orderBy(desc(mailMessages.internalDate), desc(mailMessages.id))
		.get();
}

function current(db: Db, threadId: string): Row | undefined {
	return db
		.select()
		.from(mailSnoozes)
		.where(and(eq(mailSnoozes.threadId, threadId), isNull(mailSnoozes.deletedAt)))
		.get();
}

/** Puts a conversation away until `until`. Snoozing one that is already away moves the time. */
export function snooze(threadId: string, until: string, db: Db = getDb(), at: string = now()): MailSnooze {
	const moment = utcMoment(until, "Snoozing");
	if (moment <= at) throw new Error("That time has already passed. Pick a later one.");
	const thread = db
		.select()
		.from(mailThreads)
		.where(and(eq(mailThreads.id, threadId), isNull(mailThreads.deletedAt)))
		.get();
	const newest = thread ? newestMessage(db, threadId) : undefined;
	if (!thread || !newest) throw new Error("That conversation no longer exists. Refresh the list.");
	const row = db.transaction((tx) => {
		tx.update(mailSnoozes)
			.set({ deletedAt: at, updatedAt: at })
			.where(and(eq(mailSnoozes.threadId, threadId), isNull(mailSnoozes.deletedAt)))
			.run();
		return tx
			.insert(mailSnoozes)
			.values({
				accountId: thread.accountId,
				threadId,
				anchorMessageId: newest.messageId ?? "",
				anchorAt: newest.internalDate,
				snoozedUntil: moment,
				createdAt: at,
				updatedAt: at,
			})
			.returning()
			.get();
	});
	notifyChanged();
	return { id: row.id, threadId, snoozedUntil: moment };
}

/** Brings a snoozed conversation back now. */
export function wake(threadId: string, db: Db = getDb(), at: string = now()): MailSnooze {
	adoptThreads(db);
	const row = current(db, threadId);
	if (!row || row.returnedAt !== null) throw new Error("That conversation is not snoozed.");
	// Woken by hand, so there is nothing to point out.
	db.update(mailSnoozes).set({ returnedAt: at, seenAt: at, updatedAt: at }).where(eq(mailSnoozes.id, row.id)).run();
	notifyChanged();
	return { id: row.id, threadId, snoozedUntil: row.snoozedUntil };
}

/** Takes the "returned" mark off a conversation that has been opened. */
export function markReturnSeen(threadId: string, db: Db = getDb()): void {
	const row = current(db, threadId);
	if (!row || row.returnedAt === null || row.seenAt !== null) return;
	const stamp = now();
	db.update(mailSnoozes).set({ seenAt: stamp, updatedAt: stamp }).where(eq(mailSnoozes.id, row.id)).run();
	notifyChanged();
}

/**
 * Follows a snooze to the conversation its message is in now. A resync can give
 * the messages a new conversation row, and two conversations can become one.
 */
function adoptThreads(db: Db): void {
	const rows = db.select().from(mailSnoozes).where(isNull(mailSnoozes.deletedAt)).all();
	for (const row of rows) {
		if (newestMessage(db, row.threadId) || !row.anchorMessageId) continue;
		const moved = db
			.select({ threadId: mailMessages.threadId })
			.from(mailMessages)
			.where(
				and(
					eq(mailMessages.accountId, row.accountId),
					eq(mailMessages.messageId, row.anchorMessageId),
					isNull(mailMessages.deletedAt),
				),
			)
			.get();
		if (!moved?.threadId) continue;
		db.update(mailSnoozes).set({ threadId: moved.threadId, updatedAt: now() }).where(eq(mailSnoozes.id, row.id)).run();
	}
}

/** Whether mail from somebody else has arrived in the conversation since it was put away. */
function hasNewMail(db: Db, row: Row): boolean {
	const account = db.select().from(mailAccounts).where(eq(mailAccounts.id, row.accountId)).get();
	if (!account) return false;
	const own = ownAddressesFor(account.email, account.username);
	// A reply of your own, a draft of one, and junk are not new mail.
	const ignored = db
		.select({ id: mailFolders.id })
		.from(mailFolders)
		.where(and(eq(mailFolders.accountId, row.accountId), inArray(mailFolders.specialUse, ["drafts", "junk", "trash", "sent"])))
		.all()
		.map((folder) => folder.id);
	return db
		.select({ from: mailMessages.fromAddress, at: mailMessages.internalDate })
		.from(mailMessages)
		.where(
			and(
				eq(mailMessages.threadId, row.threadId),
				isNull(mailMessages.deletedAt),
				...(ignored.length > 0 ? [notInArray(mailMessages.folderId, ignored)] : []),
			),
		)
		.all()
		.some((message) => message.at > row.anchorAt && !own.has((message.from ?? "").toLowerCase()));
}

/** Brings back every conversation whose time has passed or that has new mail. Returns how many. */
export function wakeDue(db: Db = getDb(), at: string = now()): number {
	adoptThreads(db);
	const waiting = db
		.select()
		.from(mailSnoozes)
		.where(and(isNull(mailSnoozes.returnedAt), isNull(mailSnoozes.deletedAt)))
		.all();
	let woken = 0;
	for (const row of waiting) {
		if (row.snoozedUntil > at && !hasNewMail(db, row)) continue;
		db.update(mailSnoozes).set({ returnedAt: at, updatedAt: at }).where(eq(mailSnoozes.id, row.id)).run();
		woken += 1;
	}
	if (woken > 0) notifyChanged();
	return woken;
}
