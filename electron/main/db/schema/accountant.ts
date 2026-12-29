import { index, sqliteTable, text } from "drizzle-orm/sqlite-core";
import { standardColumns } from "../columns";
import { documents, documentVersions } from "./documents";

/**
 * A file handed to the accountant: which one, to what address, in which
 * message, and when that message went.
 *
 * The outbox message and the received attachment are held by id without a
 * foreign key, because removing a mail account deletes those rows for good
 * (services/mail-purge.ts) and the record that a file was sent has to stay.
 */
export const accountantHandoffs = sqliteTable(
	"accountant_handoffs",
	{
		...standardColumns,
		/** Null for a file that came straight from a mail and is not a document. */
		documentId: text("document_id").references(() => documents.id),
		versionId: text("version_id").references(() => documentVersions.id),
		mailAttachmentId: text("mail_attachment_id"),
		/** The name the accountant received. */
		fileName: text("file_name").notNull(),
		address: text("address").notNull(),
		outboxMessageId: text("outbox_message_id").notNull(),
		/** Set when the message is marked sent. Null while it waits, or never went. */
		sentAt: text("sent_at"),
	},
	(t) => [
		index("accountant_handoffs_document_idx").on(t.documentId),
		index("accountant_handoffs_version_idx").on(t.versionId),
		index("accountant_handoffs_attachment_idx").on(t.mailAttachmentId),
		index("accountant_handoffs_outbox_idx").on(t.outboxMessageId),
		index("accountant_handoffs_owner_idx").on(t.ownerId),
		index("accountant_handoffs_deleted_idx").on(t.deletedAt),
	],
);
