import { index, sqliteTable, text } from "drizzle-orm/sqlite-core";
import { standardColumns } from "../columns";
import { clients, projects } from "./clients";
import { mailAccounts, mailThreads } from "./mail";
import { mailOutbox } from "./outbox";
import { reminders } from "./reminders";

/**
 * A conversation put away until a time (decision 117). Local only: nothing on
 * the mail server changes.
 *
 * A table of its own and not a column on the conversation, because a resync can
 * give a conversation a new row, and two can be merged into one. The
 * Message-ID of its newest message at the time is how it is found again.
 */
export const mailSnoozes = sqliteTable(
	"mail_snoozes",
	{
		...standardColumns,
		accountId: text("account_id")
			.notNull()
			.references(() => mailAccounts.id),
		threadId: text("thread_id")
			.notNull()
			.references(() => mailThreads.id),
		anchorMessageId: text("anchor_message_id").notNull(),
		/** When the newest message seen at the time arrived. Anything later is new mail. */
		anchorAt: text("anchor_at").notNull(),
		snoozedUntil: text("snoozed_until").notNull(),
		/** Set when it came back. Null while it is away. */
		returnedAt: text("returned_at"),
		/** Set when the person opened it after it came back, which takes the mark off. */
		seenAt: text("seen_at"),
	},
	(t) => [
		index("mail_snoozes_account_idx").on(t.accountId),
		index("mail_snoozes_thread_idx").on(t.threadId),
		index("mail_snoozes_waiting_idx").on(t.returnedAt, t.snoozedUntil),
		index("mail_snoozes_deleted_idx").on(t.deletedAt),
	],
);

/**
 * "Remind me if no reply", for a message that has gone (decision 117). It ends
 * when somebody answers, when the person stops it, or in an ordinary reminder.
 */
export const mailWatches = sqliteTable(
	"mail_watches",
	{
		...standardColumns,
		accountId: text("account_id")
			.notNull()
			.references(() => mailAccounts.id),
		outboxId: text("outbox_id")
			.notNull()
			.references(() => mailOutbox.id),
		/** The Message-ID that went out, which a reply names. */
		messageId: text("message_id").notNull(),
		threadId: text("thread_id").references(() => mailThreads.id),
		recipient: text("recipient").notNull(),
		subject: text("subject").notNull(),
		clientId: text("client_id").references(() => clients.id),
		projectId: text("project_id").references(() => projects.id),
		sentAt: text("sent_at").notNull(),
		deadline: text("deadline").notNull(),
		state: text("state").notNull().default("waiting"),
		reminderId: text("reminder_id").references(() => reminders.id),
	},
	(t) => [
		index("mail_watches_account_idx").on(t.accountId),
		index("mail_watches_outbox_idx").on(t.outboxId),
		index("mail_watches_thread_idx").on(t.threadId),
		index("mail_watches_client_idx").on(t.clientId),
		index("mail_watches_project_idx").on(t.projectId),
		index("mail_watches_reminder_idx").on(t.reminderId),
		index("mail_watches_state_idx").on(t.state, t.deadline),
		index("mail_watches_deleted_idx").on(t.deletedAt),
	],
);
