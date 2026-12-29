/**
 * The record of what was handed to the accountant.
 *
 * Only the table. The sending is services/accountant.ts, and this file imports
 * neither it nor the outbox, so the outbox can mark a hand-off sent in the
 * same step it marks the message sent.
 */
import { and, desc, eq, isNotNull, isNull, or } from "drizzle-orm";
import type { AccountantHandoff } from "../../shared/types";
import { getDb, type Db } from "../db";
import { now } from "../db/columns";
import { accountantHandoffs, mailOutbox } from "../db/schema";

export type NewHandoff = Pick<
	AccountantHandoff,
	"documentId" | "versionId" | "mailAttachmentId" | "fileName" | "address" | "outboxMessageId"
>;

export function record(input: NewHandoff, db: Db = getDb()): AccountantHandoff {
	const stamp = now();
	return db
		.insert(accountantHandoffs)
		.values({ ...input, createdAt: stamp, updatedAt: stamp })
		.returning()
		.get();
}

/** Takes back the record of a message that was never queued. */
export function forget(outboxMessageId: string, db: Db = getDb()): void {
	const stamp = now();
	db.update(accountantHandoffs)
		.set({ deletedAt: stamp, updatedAt: stamp })
		.where(and(eq(accountantHandoffs.outboxMessageId, outboxMessageId), isNull(accountantHandoffs.deletedAt)))
		.run();
}

/**
 * The message has gone. Only a hand-off whose address it actually went to is
 * marked: a queued message can be taken back, addressed to somebody else and
 * sent, and that one did not reach the accountant.
 */
export function markSent(outboxMessageId: string, recipients: string[], sentAt: string, db: Db = getDb()): void {
	const to = new Set(recipients.map((address) => address.toLowerCase()));
	const waiting = db
		.select({ id: accountantHandoffs.id, address: accountantHandoffs.address })
		.from(accountantHandoffs)
		.where(
			and(
				eq(accountantHandoffs.outboxMessageId, outboxMessageId),
				isNull(accountantHandoffs.sentAt),
				isNull(accountantHandoffs.deletedAt),
			),
		)
		.all();
	for (const row of waiting) {
		if (!to.has(row.address.toLowerCase())) continue;
		db.update(accountantHandoffs)
			.set({ sentAt, updatedAt: sentAt })
			.where(eq(accountantHandoffs.id, row.id))
			.run();
	}
}

/**
 * What happened to one document, newest first: each time it went, and each time
 * it is still on its way. One whose message was deleted before it went is left out.
 */
export function listForDocument(documentId: string, db: Db = getDb()): AccountantHandoff[] {
	return db
		.select({ handoff: accountantHandoffs })
		.from(accountantHandoffs)
		.leftJoin(mailOutbox, eq(mailOutbox.id, accountantHandoffs.outboxMessageId))
		.where(
			and(
				eq(accountantHandoffs.documentId, documentId),
				isNull(accountantHandoffs.deletedAt),
				or(isNotNull(accountantHandoffs.sentAt), and(isNotNull(mailOutbox.id), isNull(mailOutbox.deletedAt))),
			),
		)
		.orderBy(desc(accountantHandoffs.createdAt), desc(accountantHandoffs.id))
		.all()
		.map((row) => row.handoff);
}

/** The last time each of these documents went, for the ones that did. */
export function lastSentAt(documentIds: string[], db: Db = getDb()): Map<string, string> {
	const wanted = new Set(documentIds);
	const out = new Map<string, string>();
	const rows = db
		.select({ documentId: accountantHandoffs.documentId, sentAt: accountantHandoffs.sentAt })
		.from(accountantHandoffs)
		.where(and(isNotNull(accountantHandoffs.sentAt), isNull(accountantHandoffs.deletedAt)))
		.all();
	for (const row of rows) {
		if (!row.documentId || !wanted.has(row.documentId)) continue;
		if (row.sentAt! > (out.get(row.documentId) ?? "")) out.set(row.documentId, row.sentAt!);
	}
	return out;
}
