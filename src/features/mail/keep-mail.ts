import type { KeepMessageResult, MailMessage, ThreadDocumentPlace } from "@shared/types";

/** A mail waiting to be told where it goes, because its conversation is filed under nothing. */
export type KeepMailQuestion = {
	threadId: string;
	messageId: string;
	/** The mail in one line, under the question. */
	line: string;
	/** Where its words point, when they point anywhere. */
	place: ThreadDocumentPlace | null;
};

/** "Planning offsite, from Bodhi studio": which mail the question is about. */
export function mailLine(message: Pick<MailMessage, "subject" | "from">): string {
	const subject = message.subject.trim() || "(no subject)";
	const sender = message.from?.name?.trim() || message.from?.address;
	return sender ? `${subject}, from ${sender}` : subject;
}

/**
 * What is said once a mail is kept: its name, where it went, and what is not
 * in it. A PDF of a mail that silently lacks its attachment is found out
 * about when the attachment is needed.
 */
export function keptSentence(result: Pick<KeepMessageResult, "document" | "attachmentsLeftOut">): string {
	const { document, attachmentsLeftOut: left } = result;
	const where = document.projectName ?? document.clientName ?? "Files";
	const kept = `Kept ${document.title} in ${where}.`;
	if (left === 0) return kept;
	return `${kept} ${left === 1 ? "Its attachment is" : `Its ${left} attachments are`} not in the PDF.`;
}
