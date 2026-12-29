/**
 * "Remind me if no reply" (decision 117). A message that has gone is watched
 * until somebody answers, the person stops it, or its time passes, when it
 * becomes an ordinary reminder. Nothing is ever sent from here.
 */
import { and, asc, eq, gt, inArray, isNull, like, ne, or, type SQL } from "drizzle-orm";
import type { MailAddress, MailWatch } from "../../shared/types";
import { getDb, type Db } from "../db";
import { now } from "../db/columns";
import { clients, mailAccounts, mailFolders, mailMessages, mailOutbox, mailThreads, mailWatches, projects } from "../db/schema";
import { todayIsoDate } from "./document-context";
import { notifyChanged } from "./mail-followup-events";
import { ownAddressesFor } from "./mail-store";
import * as reminders from "./reminders";

type Row = typeof mailWatches.$inferSelect;

const DAY_MS = 24 * 60 * 60 * 1000;

function toWatch(row: Row): MailWatch {
	return {
		id: row.id,
		accountId: row.accountId,
		threadId: row.threadId,
		recipient: row.recipient,
		subject: row.subject,
		sentAt: row.sentAt,
		deadline: row.deadline,
	};
}

function firstRecipient(toJson: string): string {
	try {
		const list = JSON.parse(toJson) as MailAddress[];
		return list[0]?.name?.trim() || list[0]?.address || "the recipient";
	} catch {
		return "the recipient";
	}
}

/**
 * Starts the watch a sent message asked for, if it asked for one. Called by the
 * sender once the server has taken the message, and by nothing earlier.
 */
export function startForSent(outboxId: string, db: Db = getDb()): void {
	const sent = db.select().from(mailOutbox).where(eq(mailOutbox.id, outboxId)).get();
	if (!sent || sent.state !== "sent" || !sent.sentAt) return;
	if (sent.replyWatchDays === null && sent.replyWatchUntil === null) return;

	const sentMs = new Date(sent.sentAt).getTime();
	const chosen =
		sent.replyWatchDays !== null
			? new Date(sentMs + sent.replyWatchDays * DAY_MS).toISOString()
			: sent.replyWatchUntil!;
	// A message sent later than the chosen moment still gets a day to be answered in.
	const deadline = chosen > sent.sentAt ? chosen : new Date(sentMs + DAY_MS).toISOString();
	const stamp = now();
	db.transaction((tx) => {
		// The newest choice in a conversation stands, so it never ends in two reminders.
		if (sent.threadId) {
			tx.update(mailWatches)
				.set({ state: "stopped", updatedAt: stamp })
				.where(and(eq(mailWatches.threadId, sent.threadId), eq(mailWatches.state, "waiting")))
				.run();
		}
		tx.insert(mailWatches)
			.values({
				accountId: sent.accountId,
				outboxId: sent.id,
				messageId: sent.messageId,
				threadId: sent.threadId,
				recipient: firstRecipient(sent.toJson),
				subject: sent.subject,
				clientId: sent.clientId,
				projectId: sent.projectId,
				sentAt: sent.sentAt!,
				deadline,
			})
			.run();
	});
	notifyChanged();
}

function references(messageId: string): SQL {
	return or(
		eq(mailMessages.inReplyTo, messageId),
		like(mailMessages.referencesJson, `%${JSON.stringify(messageId).slice(1, -1)}%`),
	)!;
}

/** The conversation the sent message is in, once a folder holding it or an answer to it has synced. */
function threadOf(db: Db, row: Row): string | null {
	const found = db
		.select({ threadId: mailMessages.threadId })
		.from(mailMessages)
		.where(
			and(
				eq(mailMessages.accountId, row.accountId),
				isNull(mailMessages.deletedAt),
				or(eq(mailMessages.messageId, row.messageId), references(row.messageId)),
			),
		)
		.get();
	return found?.threadId ?? row.threadId;
}

/**
 * Whether somebody other than you has answered: a message naming the one that
 * went, or one arriving in its conversation afterwards. A follow-up of your own
 * is not an answer. Deleted rows count, because an answer that was read and
 * thrown away was still an answer.
 */
function hasReply(db: Db, row: Row, threadId: string | null): boolean {
	const own = new Set<string>();
	for (const account of db.select().from(mailAccounts).all()) {
		for (const address of ownAddressesFor(account.email, account.username)) own.add(address);
	}
	const drafts = new Set(
		db
			.select({ id: mailFolders.id })
			.from(mailFolders)
			.where(and(eq(mailFolders.accountId, row.accountId), eq(mailFolders.specialUse, "drafts")))
			.all()
			.map((folder) => folder.id),
	);
	const later = threadId ? and(eq(mailMessages.threadId, threadId), gt(mailMessages.internalDate, row.sentAt)) : undefined;
	return db
		.select({ from: mailMessages.fromAddress, folderId: mailMessages.folderId })
		.from(mailMessages)
		.where(
			and(
				eq(mailMessages.accountId, row.accountId),
				or(isNull(mailMessages.messageId), ne(mailMessages.messageId, row.messageId)),
				or(references(row.messageId), later),
			),
		)
		.all()
		.some((message) => !drafts.has(message.folderId) && !own.has((message.from ?? "").toLowerCase()));
}

/**
 * Silence only counts once the mailbox has been read since the deadline, or
 * Juno would remind someone about an answer that is waiting on the server.
 */
function hasLookedSince(db: Db, accountId: string, deadline: string): boolean {
	const account = db.select().from(mailAccounts).where(eq(mailAccounts.id, accountId)).get();
	if (!account || account.deletedAt || !account.syncEnabled) return true;
	return account.lastSyncAt !== null && account.lastSyncAt >= deadline;
}

/** Moves a waiting watch on. False when something else got there first. */
function settle(db: Db, id: string, state: "replied" | "reminded" | "stopped"): boolean {
	const changed = db
		.update(mailWatches)
		.set({ state, updatedAt: now() })
		.where(and(eq(mailWatches.id, id), eq(mailWatches.state, "waiting")))
		.returning({ id: mailWatches.id })
		.all();
	return changed.length > 0;
}

async function remind(db: Db, row: Row, threadId: string | null, today: string): Promise<void> {
	// Claimed first, so two passes can never make two reminders.
	if (!settle(db, row.id, "reminded")) return;
	try {
		const thread = threadId ? db.select().from(mailThreads).where(eq(mailThreads.id, threadId)).get() : undefined;
		const clientId = thread?.clientId ?? row.clientId;
		const projectId = thread?.projectId ?? row.projectId;
		const client = clientId
			? db.select({ id: clients.id }).from(clients).where(and(eq(clients.id, clientId), isNull(clients.deletedAt))).get()
			: undefined;
		const project = projectId
			? db.select({ id: projects.id }).from(projects).where(and(eq(projects.id, projectId), isNull(projects.deletedAt))).get()
			: undefined;
		const reminder = await reminders.create(
			{
				title: `No reply from ${row.recipient}: ${row.subject}`,
				dueOn: today,
				...(client ? { clientId: client.id } : {}),
				...(project ? { projectId: project.id } : {}),
			},
			db,
			today,
		);
		db.update(mailWatches).set({ reminderId: reminder.id, updatedAt: now() }).where(eq(mailWatches.id, row.id)).run();
	} catch (error) {
		// Waiting again, so the next pass tries once more.
		db.update(mailWatches).set({ state: "waiting", updatedAt: now() }).where(eq(mailWatches.id, row.id)).run();
		throw error;
	}
}

/** Ends the watches that were answered, and turns the overdue ones into reminders. */
export async function checkDue(db: Db = getDb(), at: string = now(), today: string = todayIsoDate()): Promise<void> {
	const waiting = db
		.select()
		.from(mailWatches)
		.where(and(eq(mailWatches.state, "waiting"), isNull(mailWatches.deletedAt)))
		.orderBy(asc(mailWatches.deadline), asc(mailWatches.id))
		.all();
	let changed = false;
	for (const row of waiting) {
		const threadId = threadOf(db, row);
		if (threadId !== row.threadId) {
			db.update(mailWatches).set({ threadId, updatedAt: now() }).where(eq(mailWatches.id, row.id)).run();
		}
		if (hasReply(db, row, threadId)) {
			changed = settle(db, row.id, "replied") || changed;
		} else if (row.deadline <= at && hasLookedSince(db, row.accountId, row.deadline)) {
			await remind(db, row, threadId, today);
			changed = true;
		}
	}
	if (changed) notifyChanged();
}

/** Everything still being waited on, the soonest deadline first. */
export function list(db: Db = getDb()): MailWatch[] {
	return db
		.select()
		.from(mailWatches)
		.where(and(eq(mailWatches.state, "waiting"), isNull(mailWatches.deletedAt)))
		.orderBy(asc(mailWatches.deadline), asc(mailWatches.id))
		.all()
		.map(toWatch);
}

/** The watch on a conversation, found by the conversation or by a message in it. */
export function forThread(db: Db, threadId: string, messageIds: string[]): MailWatch | null {
	const row = db
		.select()
		.from(mailWatches)
		.where(
			and(
				eq(mailWatches.state, "waiting"),
				isNull(mailWatches.deletedAt),
				or(eq(mailWatches.threadId, threadId), inArray(mailWatches.messageId, messageIds)),
			),
		)
		.orderBy(asc(mailWatches.deadline))
		.get();
	return row ? toWatch(row) : null;
}

export function stop(id: string, db: Db = getDb()): MailWatch {
	const row = db.select().from(mailWatches).where(eq(mailWatches.id, id)).get();
	if (!row || !settle(db, id, "stopped")) throw new Error("Juno is not waiting on that message any more.");
	notifyChanged();
	return toWatch(row);
}
