import type { ImportDocumentInput, SignatureSuggestionInput } from "../../shared/types";
import * as actions from "../services/document-actions";
import * as fill from "../services/document-fill";
import * as imports from "../services/document-import";
import * as timeline from "../services/document-timeline";
import * as versions from "../services/document-versions";
import * as working from "../services/document-working";
import * as documents from "../services/documents";
import * as signatureSuggestions from "../services/signature-suggestions";
import type { ToolDescriptor } from "./types";

/**
 * Tools for documents.
 *
 * **Nothing signs, and nothing touches the certificate.** `documents.sign` and
 * the signing certificate exist in the interface only. The service refuses a
 * specimen regardless, but signing is a person's act: placing the stamp and
 * typing the certificate passphrase are things somebody at the keyboard does.
 * `documents.suggest_signature` only asks the owner to open the signing page.
 */

const OWNER_RULE =
	"A document belongs to a client, a project, both, or neither. A project that has a client brings " +
	"that client along; naming a different client is refused.";

function suggestionOf(args: Record<string, unknown>): SignatureSuggestionInput {
	return {
		documentId: String(args.document_id),
		...(args.note !== undefined ? { note: String(args.note) } : {}),
		...(args.page !== undefined ? { page: Number(args.page) } : {}),
		...(args.position !== undefined ? { position: String(args.position) } : {}),
	};
}

export const documentTools: ToolDescriptor[] = [
	{
		name: "documents.list",
		title: "List documents",
		description:
			"Documents, newest first, optionally for one client or one project. A row has no body; documents.get " +
			"returns it and documents.preview reads what a file says. not_sent_from with not_sent_to keeps those " +
			"created in that period and never sent to the accountant.",
		readOnly: true,
		requiresConfirmation: false,
		inputSchema: {
			type: "object",
			properties: {
				client_id: { type: "string", description: "Limit to one client." },
				project_id: { type: "string", description: "Limit to one project." },
				not_sent_from: { type: "string", description: "YYYY-MM-DD, with not_sent_to." },
				not_sent_to: { type: "string", description: "YYYY-MM-DD, included." },
			},
			additionalProperties: false,
		},
		handler: async (args) =>
			documents.list({
				...(args.client_id ? { clientId: String(args.client_id) } : {}),
				...(args.project_id ? { projectId: String(args.project_id) } : {}),
				...(args.not_sent_from || args.not_sent_to
					? { notSentToAccountant: { from: String(args.not_sent_from ?? ""), to: String(args.not_sent_to ?? "") } }
					: {}),
				withBody: false,
			}),
	},
	{
		name: "documents.list_unfiled",
		title: "List the owner's own files",
		description:
			"Documents kept under no client and no project, newest first: the owner's own files, listed in Files " +
			"on the rail (a spreadsheet, the terms and conditions, a logo). Give one a client or a project with " +
			"documents.link or documents.move.",
		readOnly: true,
		requiresConfirmation: false,
		inputSchema: { type: "object", properties: {}, additionalProperties: false },
		handler: async () => documents.listUnfiled(undefined, { withBody: false }),
	},
	{
		name: "documents.link",
		title: "Keep a document under a client or a project",
		description:
			"Changes what a document belongs to: a client, a project, both, or neither (pass null for both). " +
			"A project that has a client brings that client along, and naming a different client is refused. " +
			"Only where it is kept changes; the file, its versions and its signatures stay as they are.",
		readOnly: false,
		requiresConfirmation: true,
		inputSchema: {
			type: "object",
			properties: {
				id: { type: "string" },
				client_id: { type: ["string", "null"], description: "Null for no client." },
				project_id: { type: ["string", "null"], description: "Null for no project." },
			},
			required: ["id", "client_id", "project_id"],
			additionalProperties: false,
		},
		handler: async (args) =>
			documents.link(String(args.id), {
				clientId: (args.client_id as string | null) ?? null,
				projectId: (args.project_id as string | null) ?? null,
			}),
	},
	{
		name: "documents.get",
		title: "Read a document",
		description: "One document, including the body as it was rendered.",
		readOnly: true,
		requiresConfirmation: false,
		inputSchema: {
			type: "object",
			properties: { id: { type: "string" } },
			required: ["id"],
			additionalProperties: false,
		},
		handler: async (args) => working.getChecked(String(args.id)),
	},
	{
		name: "documents.import",
		title: "Import a file as a document",
		description:
			"Copies an existing file of any kind on this machine (a PDF, a Word file, a spreadsheet, a picture) " +
			"into Juno and records it under a client, a project or both, the Documents tab it is listed on. One " +
			"kept under neither is listed in Files, the owner's own. It has no body " +
			"and cannot be rendered again, because it did not come from a template. A PDF can be signed; any " +
			"other kind is converted with documents.convert_pdf first. " +
			"Refused when the same client, or project when there is no client, already has a document with the " +
			"same title: check documents.find_matches first.",
		readOnly: false,
		requiresConfirmation: true,
		inputSchema: {
			type: "object",
			properties: {
				source_path: { type: "string", description: "Absolute path to the file on this machine." },
				client_id: { type: ["string", "null"], description: "Optional. " + OWNER_RULE },
				title: { type: "string", description: "Defaults to the file's own name without its extension." },
				project_id: { type: ["string", "null"], description: "Optional. Must belong to the client when both are given." },
				issued_on: { type: "string", description: "YYYY-MM-DD. Defaults to today." },
			},
			required: ["source_path"],
			additionalProperties: false,
		},
		handler: async (args) => {
			const input: ImportDocumentInput = {
				sourcePath: String(args.source_path),
				clientId: (args.client_id as string | null) ?? null,
				...(args.title !== undefined ? { title: String(args.title) } : {}),
				...(args.project_id !== undefined ? { projectId: args.project_id as string | null } : {}),
				...(args.issued_on !== undefined ? { issuedOn: String(args.issued_on) } : {}),
			};
			return imports.importPath(input);
		},
	},
	{
		name: "documents.create_file",
		title: "Keep text or a picture as a document",
		description:
			"Makes a document from contents rather than from a file on this machine: text (a .txt, .csv or .md " +
			"file) or the bytes of any file in base64 (a PNG picture, a PDF). Kept under a client, a project, " +
			"both, or neither, which is Files, the owner's own. The owner's paste of text or a picture makes the " +
			"same kind of document. Refused when the place already has a document with the same title: check " +
			"documents.find_matches first.",
		readOnly: false,
		requiresConfirmation: true,
		inputSchema: {
			type: "object",
			properties: {
				file_name: { type: "string", description: "The name with its extension, such as Afspraken.txt or Logo.png. The title is the name without it." },
				text: { type: "string", description: "The contents as text. Give this or data_base64." },
				data_base64: { type: "string", description: "The contents as base64 bytes. Give this or text." },
				client_id: { type: ["string", "null"], description: "Optional. " + OWNER_RULE },
				project_id: { type: ["string", "null"], description: "Optional. Must belong to the client when both are given." },
			},
			required: ["file_name"],
			additionalProperties: false,
		},
		handler: async (args) =>
			imports.createFile({
				fileName: String(args.file_name),
				...(args.text !== undefined ? { text: String(args.text) } : {}),
				...(args.data_base64 !== undefined ? { dataBase64: String(args.data_base64) } : {}),
				clientId: (args.client_id as string | null | undefined) ?? null,
				projectId: (args.project_id as string | null | undefined) ?? null,
			}),
	},
	{
		name: "documents.list_versions",
		title: "List a document's versions",
		description:
			"Every file a document has been, newest first: generated, imported, stamped, signed digitally. " +
			"The newest is the one the document opens as. Numbered from the oldest.",
		readOnly: true,
		requiresConfirmation: false,
		inputSchema: {
			type: "object",
			properties: { document_id: { type: "string", description: "Document id." } },
			required: ["document_id"],
			additionalProperties: false,
		},
		handler: async (args) => versions.list(String(args.document_id)),
	},
	{
		name: "documents.find_matches",
		title: "Find documents a file matches",
		description:
			"Reads a file on this machine and lists the existing documents it looks like, each with its reason: " +
			"bytes (the same file), text (the same words with a signature or stamp added; PDF, Word, spreadsheet " +
			"and text files only), or name (the same title for the given client). Writes nothing. " +
			"Use it before documents.import to decide whether the file is a new version instead.",
		readOnly: true,
		requiresConfirmation: false,
		inputSchema: {
			type: "object",
			properties: {
				source_path: { type: "string", description: "Absolute path to the file on this machine." },
				client_id: { type: ["string", "null"], description: "The client the file is for, when known." },
			},
			required: ["source_path"],
			additionalProperties: false,
		},
		handler: async (args) =>
			imports.analysePath({
				sourcePath: String(args.source_path),
				clientId: (args.client_id as string | null) ?? null,
			}),
	},
	{
		name: "documents.add_version",
		title: "Add a file as a version of a document",
		description:
			"Copies a file on this machine into Juno as a new version of an existing document, such as the copy a " +
			"client signed and sent back. Its place among the versions follows the file's own modified date. " +
			"Refused when the same file is already one of the document's versions.",
		readOnly: false,
		requiresConfirmation: true,
		inputSchema: {
			type: "object",
			properties: {
				document_id: { type: "string", description: "The document the file is a version of." },
				source_path: { type: "string", description: "Absolute path to the file on this machine." },
			},
			required: ["document_id", "source_path"],
			additionalProperties: false,
		},
		handler: async (args) =>
			imports.addVersionFromPath({
				documentId: String(args.document_id),
				sourcePath: String(args.source_path),
			}),
	},
	{
		name: "documents.add_version_from_content",
		title: "Add text or bytes as a version of a document",
		description:
			"Keeps contents you have, not a file on this machine, as a new version of an existing document: text, " +
			"or any file's bytes in base64. Refused when the same contents are already one of its versions.",
		readOnly: false,
		requiresConfirmation: true,
		inputSchema: {
			type: "object",
			properties: {
				document_id: { type: "string", description: "The document the contents are a version of." },
				file_name: { type: "string", description: "The name with its extension, such as Afspraken.txt or Contract.pdf." },
				text: { type: "string", description: "The contents as text. Give this or data_base64." },
				data_base64: { type: "string", description: "The contents as base64 bytes. Give this or text." },
			},
			required: ["document_id", "file_name"],
			additionalProperties: false,
		},
		handler: async (args) =>
			imports.addVersionFromContent({
				documentId: String(args.document_id),
				fileName: String(args.file_name),
				...(args.text !== undefined ? { text: String(args.text) } : {}),
				...(args.data_base64 !== undefined ? { dataBase64: String(args.data_base64) } : {}),
			}),
	},
	{
		name: "documents.list_placeholders",
		title: "List the places to fill in a Word file",
		description:
			"The {{name}} places in the newest version of a document, when it is a .docx: an invoice or a contract " +
			"written with blanks. Fill them with documents.fill.",
		readOnly: true,
		requiresConfirmation: false,
		inputSchema: {
			type: "object",
			properties: { document_id: { type: "string", description: "Document id." } },
			required: ["document_id"],
			additionalProperties: false,
		},
		handler: async (args) => fill.listPlaceholders(String(args.document_id)),
	},
	{
		name: "documents.fill",
		title: "Fill in a Word file",
		description:
			"Replaces {{name}} places in the newest .docx version of a document and keeps the result as a new " +
			"version; the earlier file stays. Returns what was filled and which places had no value. It does not sign.",
		readOnly: false,
		requiresConfirmation: true,
		inputSchema: {
			type: "object",
			properties: {
				document_id: { type: "string", description: "Document id." },
				values: {
					type: "object",
					description: "Each place's name, without braces, with the text to put there. Names come from documents.list_placeholders.",
					additionalProperties: { type: "string" },
				},
			},
			required: ["document_id", "values"],
			additionalProperties: false,
		},
		handler: async (args) => fill.fillDocument(String(args.document_id), args.values),
		prepare: async (args) => fill.reviewFill(String(args.document_id), args.values),
		verify: async (args, seal) => fill.verifyFill(String(args.document_id), seal),
	},
	{
		name: "documents.suggest_signature",
		title: "Suggest a signature",
		description:
			"Asks the owner to sign a document. Only the owner signs, on the signing page in Juno: this signs " +
			"nothing. The request waits under Agent with your note; page and position are hints the owner reads, " +
			"they place the stamp themselves. Check documents.signatures to learn whether it was signed.",
		readOnly: false,
		requiresConfirmation: true,
		inputSchema: {
			type: "object",
			properties: {
				document_id: { type: "string", description: "Document id." },
				note: { type: "string", description: "Why it needs signing, in a sentence the owner reads." },
				page: { type: "integer", minimum: 1, description: "The page the signature belongs on." },
				position: { type: "string", description: "Where on the page, in words, such as bottom right." },
			},
			required: ["document_id"],
			additionalProperties: false,
		},
		handler: async (args) => signatureSuggestions.openForSigning(suggestionOf(args)),
		prepare: async (args) => signatureSuggestions.reviewSignature(suggestionOf(args)),
	},
	{
		name: "documents.render_pdf",
		title: "Write a document's PDF",
		description: "Renders the stored body to a PDF file and records it as the document's newest version.",
		readOnly: false,
		requiresConfirmation: true,
		inputSchema: {
			type: "object",
			properties: { id: { type: "string" } },
			required: ["id"],
			additionalProperties: false,
		},
		handler: async (args) => actions.renderPdf(String(args.id)),
	},
	{
		name: "documents.set_status",
		title: "Set a document's status",
		description: "Points a document at an item in the document_status reference set.",
		readOnly: false,
		requiresConfirmation: true,
		inputSchema: {
			type: "object",
			properties: { id: { type: "string" }, status_id: { type: ["string", "null"] } },
			required: ["id"],
			additionalProperties: false,
		},
		handler: async (args) =>
			documents.setStatus(String(args.id), (args.status_id as string | null) ?? null),
	},
	{
		name: "documents.signatures",
		title: "List a document's signatures",
		description:
			"Who signed, when, and the hash of the bytes they signed. Signing itself is not exposed.",
		readOnly: true,
		requiresConfirmation: false,
		inputSchema: {
			type: "object",
			properties: { document_id: { type: "string" } },
			required: ["document_id"],
			additionalProperties: false,
		},
		handler: async (args) => actions.signatures(String(args.document_id)),
	},
	{
		name: "documents.timeline",
		title: "Show what happened to a document",
		description:
			"Newest first: each version that was made (generated, imported, stamped, signed) and each email " +
			"that carried the document. Times are UTC ISO-8601.",
		readOnly: true,
		requiresConfirmation: false,
		inputSchema: {
			type: "object",
			properties: { document_id: { type: "string" } },
			required: ["document_id"],
			additionalProperties: false,
		},
		handler: async (args) => timeline.timeline(String(args.document_id)),
	},
	{
		name: "documents.remove_version",
		title: "Delete one version of a document",
		description:
			"Soft deletes one version. The person is asked in a native dialog and nothing happens until they " +
			"agree; returns deleted false when they decline. Refused for the only version of a document.",
		readOnly: false,
		requiresConfirmation: true,
		inputSchema: {
			type: "object",
			properties: { version_id: { type: "string", description: "Version id, from documents.list_versions." } },
			required: ["version_id"],
			additionalProperties: false,
		},
		handler: async (args) => ({ deleted: await actions.deleteVersion(String(args.version_id)) }),
	},
	{
		name: "documents.remove",
		title: "Delete a document",
		description: "Soft delete. The record can be restored.",
		readOnly: false,
		requiresConfirmation: true,
		inputSchema: {
			type: "object",
			properties: { id: { type: "string" } },
			required: ["id"],
			additionalProperties: false,
		},
		handler: async (args) => documents.remove(String(args.id)),
	},
];
