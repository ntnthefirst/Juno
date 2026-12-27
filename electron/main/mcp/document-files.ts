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
			"Keeps several documents under another client or project in one go, by the same rule as " +
			"documents.move, as one request listing every document by its title. All of them move or none " +
			"does: a title the new place already has refuses the call. One already there is left alone. " +
			"Every id must be a document's. Returns the ones it moved, without their bodies.",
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
			"What a file says, without opening it: its name, size, type and date, and its words (a PDF, a Word " +
			"file, text, a DXF drawing, a Pages, Numbers or Keynote file) or its cells per sheet (a spreadsheet or a CSV), cut at " +
			"a limit. An iWork file's words come in the order the file keeps them. A 3D model gives its measures. A picture or any other " +
			"file gives its details only; documents.view shows it. Name one file, or up to 10 with the " +
			"plural lists: that returns { items } in the order document_ids, version_ids, attachment_ids, " +
			"asset_ids, each shorter (the text is shared out over the files and a sheet stops at 100 rows), " +
			"and a file that cannot be read comes back as { source, error }.",
		readOnly: true,
		requiresConfirmation: false,
		inputSchema: { type: "object", properties: FILE_PROPERTIES, additionalProperties: false },
		handler: async (args) => preview.readForAgent(fileRequest(args)),
	},
	{
		name: "documents.view",
		title: "Look at a file",
		description:
			"Shows a file as pictures you can see: a photo or a drawing (a mail attachment, an inline picture " +
			"of a message, a document or a project file) or pages of a PDF, such as a scan that has no words " +
			"for documents.preview. A Word file or a deck is shown only when Juno already has a PDF preview of it. " +
			"A 3D model and a DXF drawing are drawn. " +
			"A saved message, a calendar file, a file of contact cards, a Markdown file or a font is drawn as its " +
			"preview page (the first screenful). A ZIP, a sheet, audio and video have words or cells in documents.preview. " +
			"One file gives one picture, or up to 3 pages of a PDF from page on; a list of up to 3 files gives " +
			"one picture each. Every picture is scaled to at most 1568 pixels on its longer edge and encoded " +
			"again, so it is for reading and not a copy of the file. Nothing is fetched: a picture a mail only " +
			"links to is not shown. The words of the reply list each file with its pages and sizes.",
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
			"Which words two files share and which the second adds or leaves out, word by word, as runs of same, " +
			"added and removed, with the counts. Use it to see why documents.find_matches says a file is nearly the " +
			"same as a document. Compares a version (version_id, from documents.list_versions) with another version " +
			"(other_version_id) or with a file on this machine (source_path). Reads PDF, Word, spreadsheet and text " +
			"files; unreadable names the side with no words to read, such as a scan. Writes nothing.",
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
			"Converts the newest version of a document that is not a PDF (a Word file, a spreadsheet, text, a " +
			"picture) and keeps the PDF as its next version; the original stays. Microsoft Word does it when it " +
			"is installed and keeps the layout; otherwise Juno does, and via is juno, which means the layout may " +
			"differ. A document must be a PDF to be signed.",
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
			"Keeps one received message as a PDF document: its From, To, Cc, Date and Subject, then its body " +
			"as it reads, with the pictures that came inside it. Pictures it only links to are not loaded, and " +
			"the result says how many. Without a place it goes where the conversation is filed: its project, " +
			"or else its client, or else Files. The title is the subject and the date unless you give one. With " +
			"include_attachments its attachments are kept as documents of their own in the same place, each " +
			"checked as documents.import_from_thread checks them. link_conversation works as it does there.",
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
			"Keeps the attachments of a received conversation as documents in one call. Without a place they go " +
			"to the project the conversation is filed under, or else its client; a conversation filed under " +
			"neither needs a place. Each file is checked like a drop: one whose bytes are already a version " +
			"comes back skipped, one that looks like a document already kept (its words or its name) comes " +
			"back as review with that document and is not saved, so decide it with documents.import_from_mail " +
			"(with or without version_of), and anything else is saved. With link_conversation the conversation " +
			"is filed under that project, or linked to that client, in the same call.",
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
