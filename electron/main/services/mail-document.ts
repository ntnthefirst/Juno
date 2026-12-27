/**
 * A whole mail kept as a document (decision 88): one received message printed
 * to a PDF, its headers above its body, and filed under a client, a project or
 * neither, like any other file.
 *
 * - **The page is the reader's, made safe the same way.** The body goes
 *   through the sanitiser (services/mail-sanitise.ts): no script, no remote
 *   picture, no link that navigates. Pictures that came inside the message are
 *   in it, because they are on this machine. A picture the message only points
 *   at is left out, and the header says how many were.
 * - **It is a change to local records**, in the same permission row as keeping
 *   an attachment (`documents.import_from_mail`): an agent's call asks first
 *   unless the owner allowed changes, and nothing leaves the machine.
 * - **The attachments are separate.** With `includeAttachments` each goes
 *   through `saveFromThread`, the same check a drop gets, to the same place.
 *
 * Printing needs a window, so it is handed in at startup
 * (`configureMailDocuments`, from services/document-pdf.ts) and this module
 * stays testable with a printer that is not one.
 */
import type { KeepMessageInput, KeepMessageResult } from "../../shared/types";
import { getDb, type Db } from "../db";
import { todayIsoDate } from "./document-context";
import { createDocument, validDate } from "./document-import";
import { fileConversation, saveFromThread } from "./document-mail";
import { availableTitle, resolvePlace } from "./document-place";
import { toListRow } from "./documents";
import { isPdfBytes, readableFileName } from "./file-kind";
import * as threads from "./mail-threads";

type Hooks = {
	/** Prints a whole page of HTML to PDF bytes, in a window that runs nothing and fetches nothing. */
	printPage: (html: string) => Promise<Buffer>;
};

let hooks: Hooks | null = null;

export function configureMailDocuments(next: Hooks | null): void {
	hooks = next;
}

const MAX_TITLE = 200;

/** "Offerte keuken (2026-10-02)": the subject and the day it was sent, as the owner's own calendar has it. */
function titleFor(subject: string, sentAt: string): string {
	const clean = subject.replace(/\s+/g, " ").trim() || "Mail";
	const date = new Date(sentAt);
	const day = Number.isNaN(date.getTime()) ? "" : ` (${todayIsoDate(date)})`;
	return `${clean.slice(0, MAX_TITLE - day.length)}${day}`;
}

/**
 * Keeps one received message as a PDF document. With no place given it goes
 * where its conversation is filed: the project, or else the client, or else
 * Files. A title that is taken in the place gets a number after it. With
 * `linkThread` the conversation is filed under the place too, once the page is
 * printed, so a mail that cannot be printed changes nothing.
 */
export async function keepMessage(input: KeepMessageInput, db: Db = getDb()): Promise<KeepMessageResult> {
	const printer = hooks;
	if (!printer) throw new Error("configureMailDocuments() was not called before a mail was kept.");
	const messageId = String(input.messageId ?? "");
	const page = threads.printable(messageId, db);
	if (!page) throw new Error("That message does not exist.");
	const { message, summary } = page;

	// A place named at all, even none (both null), is the place; none named is the conversation's own.
	const asked = input.clientId !== undefined || input.projectId !== undefined;
	const place = resolvePlace(
		asked
			? { clientId: input.clientId ?? null, projectId: input.projectId ?? null }
			: summary.projectId
				? { projectId: summary.projectId }
				: { clientId: summary.clientId },
		db,
	);
	const sentAt = message.sentAt ?? message.internalDate;
	const wanted = typeof input.title === "string" && input.title.trim() ? input.title.trim().slice(0, MAX_TITLE) : titleFor(message.subject, sentAt);
	const title = availableTitle(place, wanted, db);

	const pdf = await printer.printPage(page.html);
	if (!isPdfBytes(pdf)) throw new Error("The mail could not be printed to a PDF. Nothing was kept.");
	const thread = input.linkThread === true ? await fileConversation(summary, place, db) : summary;

	const { record } = await createDocument(
		{
			bytes: pdf,
			fileName: readableFileName(title, "pdf"),
			fileDate: validDate(sentAt, new Date().toISOString()),
			mediaType: "application/pdf",
			source: "mail",
			mailAttachmentId: null,
			threadClientId: summary.clientId,
		},
		{ clientId: place.clientId, projectId: place.projectId, title, issuedOn: todayIsoDate(new Date(sentAt)) },
		db,
	);

	const own = message.attachments.filter((attachment) => !attachment.isInline).map((attachment) => attachment.id);
	const attachments =
		input.includeAttachments === true && own.length > 0
			? await saveFromThread(
					{ threadId: message.threadId, attachmentIds: own, clientId: place.clientId, projectId: place.projectId },
					db,
				)
			: null;

	return {
		document: toListRow(record),
		thread,
		attachments,
		attachmentsLeftOut: input.includeAttachments === true ? 0 : own.length,
		remoteImagesLeftOut: page.remoteImages,
	};
}
