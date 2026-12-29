import type { MailOutboxMessage, MailThreadSummary } from "@shared/types";

/** One row of the mail list: a conversation, or a message Juno has not sent yet. */
export type ThreadEntry =
	| { kind: "thread"; id: string; at: string; thread: MailThreadSummary }
	| { kind: "outbox"; id: string; at: string; message: MailOutboxMessage };

/**
 * Newest first, and by id when two share an instant. A thread sorts by its
 * last message and an outbox row by when it was last saved, which is what the
 * outbox list itself is ordered by.
 *
 * The list draws this order and the selection walks it, so both read it from
 * here.
 */
export function mergeEntries(threads: MailThreadSummary[], messages: MailOutboxMessage[] | null): ThreadEntry[] {
	const entries: ThreadEntry[] = threads.map((thread): ThreadEntry => ({ kind: "thread", id: thread.id, at: thread.returnedAt ?? thread.lastMessageAt, thread }));
	// Without the outbox the threads keep the order they came in, which in a
	// search is by relevance and not by date.
	if (messages === null) return entries;
	entries.push(...messages.map((message): ThreadEntry => ({ kind: "outbox", id: message.id, at: message.updatedAt, message })));
	return entries.sort((x, y) => (x.at === y.at ? y.id.localeCompare(x.id) : y.at.localeCompare(x.at)));
}
