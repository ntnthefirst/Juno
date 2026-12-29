import type { DocumentMoveInput, FilePreviewRequest, FilePreviewSource } from "../../shared/types";
import * as pictures from "../services/agent-pictures";
import * as compare from "../services/document-compare";
import * as convert from "../services/document-convert";
import * as imports from "../services/document-import";
import * as fromMail from "../services/document-mail";
import * as organise from "../services/document-organise";
import * as preview from "../services/file-preview";
import * as mailDocument from "../services/mail-document";
import type { ToolDescriptor } from "./types";

/**
 * Tools for documents as files (decisions 75 to 77 and 81): moving and copying
 * to another client or project, one at a time or several, renaming, a preview
 * as words and cells, a look at a picture or a page (decision 87), converting
 * to PDF, and keeping a mail attachment or a whole mail (decision 88). There
 * are no folders.
 *
 * Opening a file in another app has no tool. The agent operates the business,
 * not the window (mcp.md section 7).
 */

function optionalId(value: unknown): string | null | undefined {
	if (value === undefined) return undefined;
	return value === null ? null : String(value);
}

function placeArgs(args: Record<string, unknown>): DocumentMoveInput {
	return {
		...(args.client_id !== undefined ? { clientId: optionalId(args.client_id) } : {}),
		...(args.project_id !== undefined ? { projectId: optionalId(args.project_id) } : {}),
	};
}

const PLACE_PROPERTIES = {
	client_id: { type: ["string", "null"], description: "The client to keep it under, or null." },
	project_id: {
		type: ["string", "null"],
		description: "The project to keep it under, or null. A project that has a client brings that client.",
	},
};

const DOCUMENT_IDS = {
	type: "array",
	items: { type: "string" },
	minItems: 1,
	maxItems: 500,
	description: "The documents' ids, from documents.list. At most 500.",
};

function ids(value: unknown): string[] {
	return Array.isArray(value) ? value.map(String) : [];
}

/** The file or files a call names, as the service takes them. Which is valid is the service's to say. */
function fileRequest(args: Record<string, unknown>): FilePreviewRequest {
	const source: FilePreviewSource | null = args.version_id
		? { kind: "version", versionId: String(args.version_id) }
		: args.document_id
			? { kind: "document", documentId: String(args.document_id) }
			: args.attachment_id
				? { kind: "attachment", attachmentId: String(args.attachment_id) }
				: args.asset_id
					? { kind: "asset", assetId: String(args.asset_id) }
					: null;
	return {
		source,
		sources: [
			...ids(args.document_ids).map((documentId): FilePreviewSource => ({ kind: "document", documentId })),
			...ids(args.version_ids).map((versionId): FilePreviewSource => ({ kind: "version", versionId })),
			...ids(args.attachment_ids).map((attachmentId): FilePreviewSource => ({ kind: "attachment", attachmentId })),
			...ids(args.asset_ids).map((assetId): FilePreviewSource => ({ kind: "asset", assetId })),
		],
	};
}

const ID_LIST = (what: string): Record<string, unknown> => ({
	type: "array",
	items: { type: "string" },
	description: `Several ${what}, instead of one.`,
});

const FILE_PROPERTIES = {
	document_id: { type: "string", description: "A document, for its newest version." },
	version_id: { type: "string", description: "From documents.list_versions." },
	attachment_id: { type: "string", description: "A mail attachment's id." },
	asset_id: { type: "string", description: "A project file's id." },
	document_ids: ID_LIST("documents"),
	version_ids: ID_LIST("versions"),
	attachment_ids: ID_LIST("mail attachments"),
	asset_ids: ID_LIST("project files"),
};

export const documentFileTools: ToolDescriptor[] = [
	{
		name: "documents.move",
		title: "Move a document",
		description:
			"Keeps a document under another client or project, by the same rule as documents.link, and refuses " +
			"a title the new place already has. Only where it is kept changes.",
		readOnly: false,
		requiresConfirmation: true,
		inputSchema: {
			type: "object",
			properties: { id: { type: "string", description: "Document id." }, ...PLACE_PROPERTIES },
			required: ["id"],
			additionalProperties: false,
		},
		handler: async (args) => organise.move(String(args.id), placeArgs(args)),
	},
	{
		name: "documents.move_many",
		title: "Move several documents",
		description:
			"documents.move for several, one request listing each title. All or none: a title the place already has refuses it. Ones already there are left. Returns those moved, without bodies.",
		readOnly: false,
		requiresConfirmation: true,
		inputSchema: {
			type: "object",
			properties: { document_ids: DOCUMENT_IDS, ...PLACE_PROPERTIES },
			required: ["document_ids"],
			additionalProperties: false,
		},
		prepare: async (args) => organise.reviewMany({ action: "move", place: placeArgs(args) }, args.document_ids as string[]),
		handler: async (args) => organise.moveMany(args.document_ids as string[], placeArgs(args)),
	},
	{
		name: "documents.remove_many",
		title: "Delete several documents",
		description:
			"Soft deletes several documents in one go, as one request listing every document by its title. " +
			"One already deleted is left alone. Every id must be a document's, or nothing is removed. Returns " +
			"the ones it removed, without their bodies.",
		readOnly: false,
		requiresConfirmation: true,
		inputSchema: {
			type: "object",
			properties: { document_ids: DOCUMENT_IDS },
			required: ["document_ids"],
			additionalProperties: false,
		},
		prepare: async (args) => organise.reviewMany({ action: "remove" }, args.document_ids as string[]),
		handler: async (args) => organise.removeMany(args.document_ids as string[]),
	},
	{
		name: "documents.rename",
		title: "Rename a document",
		description:
			"Changes a document's title and nothing else; the files keep their names. Refused when another " +
			"document in the same place has that title.",
		readOnly: false,
		requiresConfirmation: true,
		inputSchema: {
			type: "object",
			properties: { id: { type: "string" }, title: { type: "string", description: "The new title." } },
			required: ["id", "title"],
			additionalProperties: false,
		},
		handler: async (args) => organise.rename(String(args.id), String(args.title)),
	},
	{
		name: "documents.duplicate",
		title: "Duplicate a document",
		description:
			"Makes a new document from the newest version, in the same place, named '<title> (copy)', then " +
			"'<title> (copy 2)' and on. The copy has one version and none of the original's signatures. A page " +
			"is copied with its blocks and its own copies of its pictures.",
		readOnly: false,
		requiresConfirmation: true,
		inputSchema: {
			type: "object",
			properties: { id: { type: "string" } },
			required: ["id"],
			additionalProperties: false,
		},
		handler: async (args) => organise.duplicate(String(args.id)),
	},
	{
		name: "documents.copy",
		title: "Copy a document to another place",
		description:
			"Makes a new document from the newest version under another client or project, or in Files with " +
			"neither. It keeps its title when that is free there, and is named '<title> (copy)' otherwise. " +
			"A page is copied with its own copies of its pictures.",
		readOnly: false,
		requiresConfirmation: true,
		inputSchema: {
			type: "object",
			properties: { id: { type: "string", description: "Document id." }, ...PLACE_PROPERTIES },
			required: ["id"],
			additionalProperties: false,
		},
		handler: async (args) => organise.copyTo(String(args.id), placeArgs(args)),
	},
	{
		name: "documents.preview",
		title: "Read a file's content",
		description:
			"A file's name, size, type, date and words (PDF, Word, text, DXF, Pages, Numbers, Keynote) or cells per sheet (spreadsheet, CSV), cut at a limit. iWork words come in file order. A 3D model gives measures; a picture or other file only details (documents.view shows it). One file, or up to 10 with the plural lists: { items } in order document_ids, version_ids, attachment_ids, asset_ids, each shorter (text shared, sheets stop at 100 rows), unreadable ones as { source, error }.",
		readOnly: true,
		requiresConfirmation: false,
		inputSchema: { type: "object", properties: FILE_PROPERTIES, additionalProperties: false },
		handler: async (args) => preview.readForAgent(fileRequest(args)),
	},
	{
		name: "documents.view",
		title: "Look at a file",
		description:
			"Shows a file as pictures: a photo or drawing (attachment, inline picture, document or project file) or PDF pages, such as a scan documents.preview finds no words in. Word files and decks only when Juno has a PDF preview. 3D models and DXF are drawn; saved mail, calendar, contact, Markdown and font files as their preview page (first screenful). ZIPs, sheets, audio and video are for documents.preview. One file gives one picture, or up to 3 PDF pages from page on; a list of up to 3 files gives one each. At most 1568 pixels on the longer edge, re-encoded, so not a copy of the file. Linked remote pictures are not fetched. The reply lists each file's pages and sizes.",
		readOnly: true,
		requiresConfirmation: false,
		inputSchema: {
			type: "object",
			properties: {
				...FILE_PROPERTIES,
				page: { type: "integer", minimum: 1, description: "For a PDF: the first page to show. Default 1." },
				pages: { type: "integer", minimum: 1, maximum: 3, description: "For one PDF: how many pages. Default 1." },
			},
			additionalProperties: false,
		},
		handler: async (args) =>
			pictures.view({
				...fileRequest(args),
				...(args.page !== undefined ? { page: Number(args.page) } : {}),
				...(args.pages !== undefined ? { pages: Number(args.pages) } : {}),
			}),
	},
	{
		name: "documents.compare",
		title: "Compare a version with another file",
		description:
			"Word by word runs of same, added and removed between a version (version_id) and another (other_version_id) or a file on this machine (source_path), with counts: why find_matches calls them nearly the same. Reads PDF, Word, sheets and text; unreadable names a side without words, such as a scan.",
		readOnly: true,
		requiresConfirmation: false,
		inputSchema: {
			type: "object",
			properties: {
				version_id: { type: "string", description: "The version kept in Juno. Removed words are in it." },
				other_version_id: { type: "string", description: "Another version to compare with. Added words are in it." },
				source_path: { type: "string", description: "Instead of other_version_id: absolute path to a file on this machine." },
			},
			required: ["version_id"],
			additionalProperties: false,
		},
		handler: async (args) =>
			compare.compareForAgent({
				versionId: String(args.version_id),
				...(typeof args.other_version_id === "string" ? { otherVersionId: args.other_version_id } : {}),
				...(typeof args.source_path === "string" ? { sourcePath: args.source_path } : {}),
			}),
	},
	{
		name: "documents.convert_pdf",
		title: "Make a PDF of a document",
		description:
			"Makes a PDF of the newest version of a non-PDF (Word, sheet, text, picture) as its next version. Word does it when installed; otherwise Juno (via is juno, layout may differ). Signing needs a PDF.",
		readOnly: false,
		requiresConfirmation: true,
		inputSchema: {
			type: "object",
			properties: { id: { type: "string", description: "Document id." } },
			required: ["id"],
			additionalProperties: false,
		},
		handler: async (args) => convert.convertToPdf(String(args.id)),
	},
	{
		name: "documents.import_from_mail",
		title: "Keep a mail attachment as a document",
		description:
			"Keeps an attachment of a received mail, any kind of file, as a document. With version_of it is " +
			"added as the next version of that document instead. Call documents.find_matches_in_mail first to " +
			"see whether it looks like a document already kept. Without a place it is kept under the client the " +
			"conversation is linked to.",
		readOnly: false,
		requiresConfirmation: true,
		inputSchema: {
			type: "object",
			properties: {
				attachment_id: { type: "string", description: "The attachment's id, from mail.messages.get." },
				version_of: { type: ["string", "null"], description: "A document to add it to as a version." },
				title: { type: "string", description: "Defaults to the file's name without its extension." },
				...PLACE_PROPERTIES,
			},
			required: ["attachment_id"],
			additionalProperties: false,
		},
		handler: async (args) =>
			imports.importFromMail({
				attachmentId: String(args.attachment_id),
				versionOf: optionalId(args.version_of) ?? null,
				...(args.title !== undefined ? { title: String(args.title) } : {}),
				...placeArgs(args),
			}),
	},
	{
		name: "documents.import_message",
		title: "Keep a whole mail as a document",
		description:
			"Keeps a received message as a PDF document: From, To, Cc, Date, Subject and body with its inline pictures (linked ones are not loaded; the result counts them). Without a place: the conversation's project, else client, else Files. Title defaults to subject and date. include_attachments keeps its attachments too, checked as documents.import_from_thread does; link_conversation works as there.",
		readOnly: false,
		requiresConfirmation: true,
		inputSchema: {
			type: "object",
			properties: {
				message_id: { type: "string", description: "The message's id, from mail.threads.get." },
				title: { type: "string", description: "Defaults to the subject and the day it was sent." },
				include_attachments: { type: "boolean", description: "Default false." },
				link_conversation: { type: "boolean", description: "Default false." },
				...PLACE_PROPERTIES,
			},
			required: ["message_id"],
			additionalProperties: false,
		},
		handler: async (args) =>
			mailDocument.keepMessage({
				messageId: String(args.message_id),
				...(args.title !== undefined ? { title: String(args.title) } : {}),
				...(args.include_attachments !== undefined ? { includeAttachments: args.include_attachments === true } : {}),
				...(args.link_conversation !== undefined ? { linkThread: args.link_conversation === true } : {}),
				...placeArgs(args),
			}),
	},
	{
		name: "documents.import_from_thread",
		title: "Keep a conversation's attachments as documents",
		description:
			"Keeps a conversation's attachments as documents. Without a place: its project, else its client; with neither, give one. Checked like a drop: identical bytes are skipped, one that looks like a kept document (words or name) comes back as review, unsaved (decide with documents.import_from_mail, with or without version_of), the rest are saved. link_conversation also files the conversation under that project or client.",
		readOnly: false,
		requiresConfirmation: true,
		inputSchema: {
			type: "object",
			properties: {
				thread_id: { type: "string", description: "The conversation's id, from mail.threads.list." },
				attachment_ids: {
					type: "array",
					items: { type: "string" },
					description:
						"Some of its attachments, from mail.threads.get. Left out, every attachment that is not a document yet.",
				},
				link_conversation: {
					type: "boolean",
					description: "Also file the conversation under the project (or link it to the client) the files go to.",
				},
				...PLACE_PROPERTIES,
			},
			required: ["thread_id"],
			additionalProperties: false,
		},
		handler: async (args) =>
			fromMail.saveFromThread({
				threadId: String(args.thread_id),
				...(Array.isArray(args.attachment_ids) ? { attachmentIds: args.attachment_ids.map(String) } : {}),
				...(args.link_conversation !== undefined ? { linkThread: args.link_conversation === true } : {}),
				...placeArgs(args),
			}),
	},
	{
		name: "documents.list_from_thread",
		title: "List a conversation's attachments and the documents they are",
		description:
			"Every attachment of a conversation, each with the document it already is (by its bytes) or null, and " +
			"place: where documents.import_from_thread would put the rest. place.linked is false when the " +
			"conversation is filed under nothing and the place is only the project the mail suggestions point " +
			"at; place is null when there is not even that. Writes nothing.",
		readOnly: true,
		requiresConfirmation: false,
		inputSchema: {
			type: "object",
			properties: { thread_id: { type: "string", description: "The conversation's id, from mail.threads.list." } },
			required: ["thread_id"],
			additionalProperties: false,
		},
		handler: async (args) => fromMail.forThread(String(args.thread_id)),
	},
	{
		name: "documents.find_matches_in_mail",
		title: "Find documents a mail attachment matches",
		description:
			"Reads a mail attachment and lists the documents it looks like, each with its reason: the same bytes, " +
			"the same words (a signed or re-saved copy), or the same name in the place it is going to. Writes " +
			"nothing. Use it before documents.import_from_mail to decide between a new version and a new document.",
		readOnly: true,
		requiresConfirmation: false,
		inputSchema: {
			type: "object",
			properties: { attachment_id: { type: "string" }, ...PLACE_PROPERTIES },
			required: ["attachment_id"],
			additionalProperties: false,
		},
		handler: async (args) =>
			imports.analyseImport({
				source: { kind: "attachment", attachmentId: String(args.attachment_id) },
				...placeArgs(args),
			}),
	},
];
