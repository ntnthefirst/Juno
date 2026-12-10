/**
 * Which files of a received message go along when it is forwarded. One reading,
 * used by the agent's forward, by the composer's forward and by the seed that
 * lists the files before the draft exists, so the three can never disagree.
 *
 * No import of the outbox, so the outbox can use it for the seed.
 */
import { and, asc, eq, isNull } from "drizzle-orm";
import type { MailOriginalFile } from "../../shared/types";
import type { Db } from "../db";
import { mailAttachments } from "../db/schema";

type AttachmentRow = typeof mailAttachments.$inferSelect;

/** The live attachments of a message, in the order they came in. */
export function attachmentsOf(messageId: string, db: Db): AttachmentRow[] {
	return db
		.select()
		.from(mailAttachments)
		.where(and(eq(mailAttachments.messageId, messageId), isNull(mailAttachments.deletedAt)))
		.orderBy(asc(mailAttachments.createdAt), asc(mailAttachments.id))
		.all();
}

/** The same reading of inline the reader uses: only a picture is ever inline. */
function isInlinePicture(row: Pick<AttachmentRow, "isInline" | "mimeType">): boolean {
	return row.isInline && row.mimeType.toLowerCase().startsWith("image/");
}

/** What a forward carries when nobody names the files: every attachment but the inline pictures. */
export function forwardedAttachments(messageId: string, db: Db): AttachmentRow[] {
	return attachmentsOf(messageId, db).filter((row) => !isInlinePicture(row));
}

/** The same files as the composer lists them. */
export function originalFilesOf(messageId: string, db: Db): MailOriginalFile[] {
	return forwardedAttachments(messageId, db).map((row) => ({
		id: row.id,
		name: row.filename,
		mimeType: row.mimeType,
		size: row.size,
	}));
}
