/**
 * Every file has a preview, made here in the main process and handed to the
 * window as something to draw, never as a path (decision 76).
 *
 * What a file is decides what it becomes: a PDF its bytes, a picture or an
 * SVG an address on `app://preview/`, a Word file sanitised HTML at such an
 * address, a spreadsheet its cells, text its text, an iWork file the picture
 * it carries, and anything else the thumbnail Windows makes for it. Decision
 * 95 adds Markdown, a saved message, a calendar file, contact cards, a ZIP's
 * list, an OpenDocument sheet, audio and video, and a font. A file that has
 * none of these says what it is and still has its name, size and type.
 *
 * An address on `app://preview/` is an opaque token for one preview, held in
 * memory for a while and never a name of a file. `servePreview` is what
 * `main/scheme.ts` asks for a token, and every answer carries its own
 * Content-Security-Policy, so a Word file's HTML never runs anything and an
 * SVG is only ever a picture.
 *
 * The one call that needs Electron, making a thumbnail, is handed in at
 * startup (`configurePreview`), the way documents-folder.ts is, so this module
 * stays testable in plain Node.
 */
import { randomBytes } from "node:crypto";
import { readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import JSZip from "jszip";
import { MAX_DATA_SOURCE, type DataTree } from "../../shared/data-tree";
import { extensionOf } from "../../shared/mime";
import type { DrawingPreview, ModelPreview } from "../../shared/model-preview";
import type {
	FilePreview,
	FilePreviewBatch,
	FilePreviewForAgent,
	FilePreviewRequest,
	FilePreviewMeta,
	FilePreviewOptions,
	FilePreviewSource,
	PreviewSheet,
} from "../../shared/types";
import { getDb, type Db } from "../db";
import * as versions from "./document-versions";
import {
	familyOf,
	isPdfBytes,
	isTextual,
	isZipBytes,
	mediaTypeFor,
	modelFormatOf,
	safeExtensionOf,
	unshownReason,
	ZIP_LIMITS,
	zipEntrySizes,
	zipWithin,
	type FileFamily,
} from "./file-kind";
import {
	calendarAsText,
	calendarBody,
	contactsBody,
	documentPage,
	FONT_PAGE_POLICY,
	fontSpecimen,
	MAX_FONT_BYTES,
	markdownBody,
	messageAsText,
	messageBody,
	PAGE_POLICY,
} from "./file-pages";
import { archiveSheet, listingSheet } from "./archive-list";
import { archiveFormatOf, lockedSentence } from "./archive-read";
import { vcardsAsText } from "./vcard";
import { decodeText, sanitiseDocumentHtml, type PictureResult } from "./file-jobs";
import { DRAWING_REFUSALS, drawingAsText, MODEL_REFUSALS, modelAsText } from "./model-text";
import { pictureFormatOf, type DecodedPicture } from "./picture-decode";
import { FileReadError, readInWorker, type ReadOptions } from "./file-reader";
import { looksBinary, PREVIEW_LIMITS, readableText, readIwork, readSheets } from "./file-text";
import { iworkAppOf } from "./iwork-read";
import { ebookBody, ebookAsText, type EbookRead } from "./epub-read";
import { isMobiBytes, KINDLE_SENTENCES } from "./mobi-read";
import { XLS_PROTECTED, XLS_TOO_OLD } from "./xls-read";
import { MAX_IMPORT_BYTES } from "./document-import";
import { get as getDocument } from "./documents";
import { attachmentPath } from "./mail-threads";
import { officePdf, officePending } from "./office-preview";
import * as previewCache from "./preview-cache";
import * as projectAssets from "./project-assets";

/** A preview reads a file into memory. Past this it shows the file's details and a thumbnail instead. */
const MAX_PREVIEW_BYTES = 60 * 1024 * 1024;
/** A calendar or a file of cards past this is not read. A year of a busy diary is a few hundred kilobytes. */
const MAX_LISTING_BYTES = 8 * 1024 * 1024;
/** A Word file past this is shown by its thumbnail. Mammoth holds the whole document while it reads. */
const MAX_WORD_BYTES = 30 * 1024 * 1024;
/** How many preview addresses are kept at once. The oldest goes first. */
const MAX_TOKENS = 40;
/** How long an address answers. A preview open longer than this is drawn again when it is asked for. */
const TOKEN_LIFETIME_MS = 30 * 60 * 1000;
/** The most bytes the addresses hold in memory at once, together. A file Juno keeps is read when asked and does not count. */
export const MAX_HELD_BYTES = 128 * 1024 * 1024;

type Hooks = {
	/** A PNG of the file as the operating system draws it, or null when it has none. */
	thumbnail: (path: string) => Promise<Buffer | null>;
};

let hooks: Hooks | null = null;

export function configurePreview(next: Hooks | null): void {
	hooks = next;
}

/* --------------------------------------------------------------- tokens */

interface Served {
	contentType: string;
	csp: string;
	/** Held in memory, for HTML made here and bytes the window handed over. */
	body?: Buffer;
	/** Read when asked, for a file Juno keeps. */
	path?: string;
	expires: number;
}

const served = new Map<string, Served>();

const IMAGE_CSP = "default-src 'none'; sandbox";
/** An SVG is a document: styles inside it may apply, and nothing else may run or load. */
const SVG_CSP = "default-src 'none'; style-src 'unsafe-inline'; img-src data:; sandbox";
/**
 * A page made here: a Word file, a message, a calendar, contact cards. The
 * policy is `file-pages.ts`'s. `sandbox` with no allowances makes the page an
 * opaque origin that runs no script, submits no form and cannot navigate the
 * window, so it holds even where the sanitiser let something through. The
 * page repeats the policy in a meta tag, where `sandbox` is not allowed, so it
 * is added to the header only.
 */
const HTML_CSP = `${PAGE_POLICY}; sandbox`;
const FONT_CSP = `${FONT_PAGE_POLICY}; sandbox`;
/** Audio and video are only ever the source of a player; a file that is something else is never a document. */
const MEDIA_CSP = "default-src 'none'; sandbox";

function heldBytes(): number {
	let total = 0;
	for (const value of served.values()) total += value.body?.length ?? 0;
	return total;
}

function issue(entry: Omit<Served, "expires">): string {
	const clock = Date.now();
	for (const [token, value] of served) if (value.expires < clock) served.delete(token);
	// Forty addresses of sixty megabytes each would be gigabytes in the main
	// process, so what is held in memory has a ceiling of its own.
	const incoming = entry.body?.length ?? 0;
	while (served.size > 0 && heldBytes() + incoming > MAX_HELD_BYTES) {
		const oldest = served.keys().next().value;
		if (oldest === undefined) break;
		served.delete(oldest);
	}
	while (served.size >= MAX_TOKENS) {
		const oldest = served.keys().next().value;
		if (oldest === undefined) break;
		served.delete(oldest);
	}
	const token = randomBytes(24).toString("hex");
	served.set(token, { ...entry, expires: clock + TOKEN_LIFETIME_MS });
	return token;
}

function urlFor(token: string): string {
	return `app://preview/${token}`;
}

/**
 * What `app://preview/<token>` answers with, or null for a token that is
 * unknown, expired or malformed. Called by the scheme handler only.
 */
export function servePreview(token: string): { body: Buffer; contentType: string; csp: string } | null {
	if (!/^[a-f0-9]{48}$/.test(token)) return null;
	const entry = served.get(token);
	if (!entry || entry.expires < Date.now()) {
		served.delete(token);
		return null;
	}
	try {
		const body = entry.body ?? (entry.path ? readFileSync(entry.path) : null);
		return body ? { body, contentType: entry.contentType, csp: entry.csp } : null;
	} catch {
		return null;
	}
}

/** Forgets every address, for a lock: a locked window must not be able to read one back. */
export function forgetPreviews(): void {
	served.clear();
}

/* ------------------------------------------------------------- the file */

interface SourceFile {
	name: string;
	mediaType: string;
	size: number;
	modified: string | null;
	/** A file Juno keeps. Null for bytes the window handed over. */
	path: string | null;
	bytes: Buffer | null;
	/** The version of a document the file is, whose bytes never change. Null for anything else. */
	versionId: string | null;
}

function statOf(path: string): { size: number; modified: string | null } {
	try {
		const stat = statSync(path);
		return { size: stat.size, modified: stat.mtime.toISOString() };
	} catch {
		throw new Error("The file is no longer on this machine.");
	}
}

/** The only place a preview source becomes a file. Each kind is resolved from its id. */
async function resolve(source: FilePreviewSource, db: Db): Promise<SourceFile> {
	switch (source.kind) {
		case "document":
		case "version": {
			const file =
				source.kind === "document" ? versions.latestFileOf(source.documentId, db) : versions.fileOf(source.versionId, db);
			// A version outlives its document's soft delete, and what is deleted is
			// not shown, to the window or to an agent (data.md section 6).
			if (!(await getDocument(file.documentId, db))) throw new Error("That document no longer exists.");
			const { size, modified } = statOf(file.path);
			return {
				name: file.fileName,
				mediaType: file.mediaType,
				size,
				modified,
				path: file.path,
				bytes: null,
				versionId: file.versionId,
			};
		}
		case "attachment": {
			const { path, filename } = attachmentPath(source.attachmentId, db);
			const { size, modified } = statOf(path);
			return { name: filename, mediaType: mediaTypeFor(filename), size, modified, path, bytes: null, versionId: null };
		}
		case "asset": {
			const asset = await projectAssets.get(source.assetId, db);
			if (!asset) throw new Error("That file is no longer in this project.");
			const { path } = projectAssets.pathOf(source.assetId, db);
			const { size, modified } = statOf(path);
			return {
				name: asset.fileName,
				mediaType: mediaTypeFor(asset.fileName),
				size,
				modified,
				path,
				bytes: null,
				versionId: null,
			};
		}
		case "bytes": {
			const bytes = Buffer.from(source.data);
			if (bytes.length > MAX_IMPORT_BYTES) throw new Error("That file is larger than 100 MB.");
			const name = basename(String(source.fileName ?? "")).trim() || "File";
			return {
				name,
				mediaType: mediaTypeFor(name),
				size: bytes.length,
				modified: source.fileDate ?? null,
				path: null,
				bytes,
				versionId: null,
			};
		}
		default:
			throw new Error("A preview is made from a document, a version, an attachment or a project file.");
	}
}

function metaOf(file: SourceFile): FilePreviewMeta {
	return {
		name: file.name,
		size: file.size,
		mediaType: file.mediaType,
		extension: extensionOf(file.name),
		modified: file.modified,
	};
}

function bytesOf(file: SourceFile): Buffer {
	return file.bytes ?? readFileSync(file.path!);
}

/**
 * Whether the bytes `bytesOf` hands back are read afresh for the one call,
 * so they can be moved to the file worker rather than copied. Bytes the
 * window handed over are not: a failed preview writes them out again for the
 * system thumbnail.
 */
function ownBytes(file: SourceFile): boolean {
	return file.bytes === null;
}

/**
 * An archive as the sheet of its files, or the sentence for why it has none.
 * A ZIP is read here from its directory; the others may hold a compressed
 * header or a stream to inflate, so the worker does them.
 */
async function archiveSheetOf(file: SourceFile): Promise<PreviewSheet | string> {
	const bytes = bytesOf(file);
	const format = archiveFormatOf(file.name);
	if (format === "zip") {
		return archiveSheet(bytes, file.name, PREVIEW_LIMITS.maxRows) ?? "This ZIP could not be read. Open it to see what is inside.";
	}
	try {
		const listing = await readInWorker({ kind: "archive", fileName: file.name, maxRows: PREVIEW_LIMITS.maxRows }, bytes, {
			fileName: file.name,
			transfer: ownBytes(file),
		});
		if (!listing) return "This archive could not be read. Open it to see what is inside.";
		if (listing.locked) return lockedSentence(file.name);
		return listingSheet(listing, file.name);
	} catch (error) {
		return reasonFor(error, "This archive could not be read. Open it to see what is inside.");
	}
}

/* -------------------------------------------------------- Word as HTML */

/** Lives with the parsing, in the file worker. Exported here too, where it was first written. */
export { sanitiseDocumentHtml };

/**
 * A `.docx` as a page of sanitised HTML, the way decision 76 draws one. Read
 * and sanitised in the file worker; only the size check runs here.
 */
export async function wordToHtml(
	bytes: Uint8Array,
	title: string,
	options: Pick<ReadOptions, "transfer"> = {},
): Promise<string> {
	if (!zipWithin(bytes, ZIP_LIMITS.word)) throw new Error(`"${title}" unpacks to more than Juno reads.`);
	const body = await readInWorker({ kind: "word-html" }, bytes, { fileName: title, transfer: options.transfer });
	return documentPage(title, body);
}

/** What a person is told when a file could not be read: the reader's own sentence, when it has one. */
function reasonFor(error: unknown, otherwise: string): string {
	if (error instanceof FileReadError) return error.message;
	// The sentences a workbook reader writes for a person, which cross from the worker as they are.
	if (error instanceof Error && [XLS_PROTECTED, XLS_TOO_OLD, ...KINDLE_SENTENCES].includes(error.message)) return error.message;
	return otherwise;
}

/* ------------------------------------------- data, models, drawings */

/**
 * The whole text of a JSON or XML file, for the window to lay out as lines
 * that fold, or null when it is another kind, too long or not text. Laying it
 * out takes the window a tenth of a second at most; sending the lines instead
 * would hold this process for longer than that.
 */
function dataOf(file: SourceFile): { format: DataTree["format"]; text: string } | null {
	const format = extensionOf(file.name);
	if ((format !== "json" && format !== "xml") || file.size > MAX_DATA_SOURCE) return null;
	const bytes = bytesOf(file);
	return bytes.length === 0 || looksBinary(bytes) ? null : { format, text: decodeText(bytes) };
}

/** A 3D model's triangles, or the sentence for why there are none. */
async function readModelFile(file: SourceFile): Promise<ModelPreview | string> {
	const format = modelFormatOf(file.name);
	if (!format) return unshownReason(file.name);
	try {
		// What a 3MF unpacks to is counted by its reader, in the worker.
		const read = await readInWorker({ kind: "model", format }, bytesOf(file), { fileName: file.name, transfer: ownBytes(file) });
		return read.ok ? read.model : MODEL_REFUSALS[read.reason];
	} catch (error) {
		return reasonFor(error, MODEL_REFUSALS.unreadable);
	}
}

/** A DXF's lines and words, or the sentence for why there are none. */
async function readDrawingFile(file: SourceFile): Promise<DrawingPreview | string> {
	try {
		const read = await readInWorker({ kind: "drawing" }, bytesOf(file), { fileName: file.name, transfer: ownBytes(file) });
		return read.ok ? read.drawing : DRAWING_REFUSALS[read.reason];
	} catch (error) {
		return reasonFor(error, DRAWING_REFUSALS.unreadable);
	}
}

/** What an agent looks at of a model or a drawing: a picture of it made in the worker, or the sentence for why there is none. */
async function shapeForView(file: SourceFile, family: "model" | "drawing"): Promise<PictureResult<string>> {
	const options = { fileName: file.name, transfer: ownBytes(file) };
	try {
		if (family === "drawing") {
			const drawn = await readInWorker({ kind: "drawing-picture" }, bytesOf(file), options);
			return drawn.ok ? drawn : { ok: false, reason: DRAWING_REFUSALS[drawn.reason] };
		}
		const format = modelFormatOf(file.name);
		if (!format) return { ok: false, reason: unshownReason(file.name) };
		const drawn = await readInWorker({ kind: "model-picture", format }, bytesOf(file), options);
		return drawn.ok ? drawn : { ok: false, reason: MODEL_REFUSALS[drawn.reason] };
	} catch (error) {
		return { ok: false, reason: reasonFor(error, (family === "model" ? MODEL_REFUSALS : DRAWING_REFUSALS).unreadable) };
	}
}

/* ----------------------------------------------------------- e-books */

/** A Kindle book, read by its own reader. An EPUB is a ZIP and is read by another. */
function isKindle(fileName: string): boolean {
	const extension = extensionOf(fileName);
	return extension === "mobi" || extension === "azw";
}

/** An e-book read in the worker, or the sentence for why it could not be. */
async function readBook(file: SourceFile, bytes: Uint8Array): Promise<EbookRead | string> {
	const options = { fileName: file.name, transfer: ownBytes(file) };
	const limit = PREVIEW_LIMITS.maxTextCharacters;
	if (isKindle(file.name)) {
		const unread = "This Kindle book could not be read. Open it in an e-book reader to see it.";
		if (!isMobiBytes(bytes)) return unread;
		try {
			return await readInWorker({ kind: "kindle", limit }, bytes, options);
		} catch (error) {
			return reasonFor(error, unread);
		}
	}
	if (!isZipBytes(bytes) || !zipWithin(bytes, ZIP_LIMITS.ebook)) {
		return "This e-book is larger than Juno reads. Open it in an e-book reader to see it.";
	}
	try {
		return await readInWorker({ kind: "ebook", limit }, bytes, options);
	} catch (error) {
		return reasonFor(error, "This e-book could not be read. Open it in an e-book reader to see it.");
	}
}

/* ------------------------------------------------- pictures in files */

const IWORK_PICTURES = ["preview.jpg", "QuickLook/Preview.jpg", "QuickLook/Thumbnail.jpg", "preview-web.jpg"];

/** The preview picture an iWork file carries in its zip, or null. */
export async function iworkPicture(bytes: Uint8Array): Promise<Buffer | null> {
	if (!isZipBytes(bytes)) return null;
	// The rest of the package can be large (a presentation's films). Only the
	// picture is inflated, so only its size counts.
	const entries = zipEntrySizes(bytes);
	if (!entries || entries.length > ZIP_LIMITS.picture.maxEntries) return null;
	const sizes = new Map(entries.map((entry) => [entry.name, entry.inflated]));
	try {
		const zip = await JSZip.loadAsync(bytes);
		for (const name of IWORK_PICTURES) {
			const entry = zip.file(name);
			if (!entry) continue;
			const size = sizes.get(name);
			if (size === undefined || size > ZIP_LIMITS.picture.maxInflated) return null;
			return Buffer.from(await entry.async("uint8array"));
		}
	} catch {
		// A damaged zip has no picture; the thumbnail below may still.
	}
	return null;
}

async function systemThumbnail(file: SourceFile): Promise<Buffer | null> {
	if (!hooks) return null;
	if (file.path) return hooks.thumbnail(file.path).catch(() => null);
	// Bytes the window handed over have no place on disk, so they get one for
	// as long as the operating system takes to look at them.
	const extension = safeExtensionOf(extensionOf(file.name));
	const temporary = join(tmpdir(), `juno-preview-${randomBytes(8).toString("hex")}${extension ? `.${extension}` : ""}`);
	try {
		writeFileSync(temporary, file.bytes!);
		return await hooks.thumbnail(temporary);
	} catch {
		return null;
	} finally {
		rmSync(temporary, { force: true });
	}
}

/* ------------------------------------------------------------ preview */

const IMAGE_TYPES: Record<string, string> = {
	png: "image/png",
	jpg: "image/jpeg",
	jpeg: "image/jpeg",
	gif: "image/gif",
	webp: "image/webp",
	bmp: "image/bmp",
	ico: "image/x-icon",
	avif: "image/avif",
};

/** What the player is told a file is. Chromium decides from the bytes as well, so a wrong guess still plays. */
const MEDIA_TYPES: Record<string, string> = {
	mp3: "audio/mpeg",
	wav: "audio/wav",
	m4a: "audio/mp4",
	aac: "audio/aac",
	ogg: "audio/ogg",
	oga: "audio/ogg",
	opus: "audio/ogg",
	flac: "audio/flac",
	mp4: "video/mp4",
	m4v: "video/mp4",
	mov: "video/quicktime",
	webm: "video/webm",
	ogv: "video/ogg",
};

/** A page made here, served from its own address with the policy that runs nothing. */
function pageFor(meta: FilePreviewMeta, title: string, body: string, css?: string, csp = HTML_CSP): FilePreview {
	const html = documentPage(title, body, { css, policy: csp === FONT_CSP ? FONT_PAGE_POLICY : PAGE_POLICY });
	const token = issue({ contentType: "text/html; charset=utf-8", csp, body: Buffer.from(html, "utf8") });
	return { kind: "html", meta, url: urlFor(token) };
}

/**
 * A TIFF, Photoshop, HEIC or camera file as a PNG or JPEG, made in the file worker,
 * or null when it is not a kind that reads, is past a limit, or ran out of
 * time. Never throws: the caller falls back to the thumbnail.
 */
async function decodedPicture(file: SourceFile): Promise<DecodedPicture | null> {
	const format = pictureFormatOf(file.name);
	if (!format) return null;
	try {
		return await readInWorker({ kind: "picture", format }, bytesOf(file), { fileName: file.name, transfer: ownBytes(file) });
	} catch {
		return null;
	}
}

async function fallback(file: SourceFile, meta: FilePreviewMeta, reason: string): Promise<FilePreview> {
	const picture = await systemThumbnail(file);
	if (picture && picture.length > 0) {
		return { kind: "thumbnail", meta, from: "system", url: urlFor(issue({ contentType: "image/png", csp: IMAGE_CSP, body: picture })) };
	}
	return { kind: "none", meta, reason };
}

/** A Word file or a deck as Juno shows it with no help from its own program: Word as HTML, a deck as the picture Windows draws. */
async function withoutOffice(file: SourceFile, meta: FilePreviewMeta, family: FileFamily): Promise<FilePreview> {
	if (family === "presentation") return fallback(file, meta, "Juno shows a deck's slides through PowerPoint. Open it to see them.");
	if (family === "legacy-word") return fallback(file, meta, "Juno has no preview for this kind of file. Open it to see it.");
	if (file.size > MAX_WORD_BYTES) return fallback(file, meta, "This Word file is too large to preview. Open it to see it.");
	const word = bytesOf(file);
	if (isZipBytes(word) && !zipWithin(word, ZIP_LIMITS.word)) {
		return fallback(file, meta, "This Word file is too large to preview. Open it to see it.");
	}
	try {
		const html = await wordToHtml(word, file.name, { transfer: ownBytes(file) });
		const token = issue({ contentType: "text/html; charset=utf-8", csp: HTML_CSP, body: Buffer.from(html, "utf8") });
		return { kind: "html", meta, url: urlFor(token) };
	} catch (error) {
		return fallback(file, meta, reasonFor(error, "This Word file could not be read. Open it in Word to see it."));
	}
}

async function previewOf(file: SourceFile, family: FileFamily, options: FilePreviewOptions = {}): Promise<FilePreview> {
	const meta = metaOf(file);
	if (file.size > MAX_PREVIEW_BYTES) {
		return fallback(file, meta, "This file is too large to preview. Open it to see it.");
	}
	switch (family) {
		case "pdf": {
			const bytes = bytesOf(file);
			if (!isPdfBytes(bytes)) return fallback(file, meta, "This file is not a PDF Juno can read. Open it to see it.");
			return { kind: "pdf", meta, data: new Uint8Array(bytes) };
		}
		case "image": {
			const contentType = IMAGE_TYPES[meta.extension] ?? "application/octet-stream";
			const token = issue(
				file.path ? { contentType, csp: IMAGE_CSP, path: file.path } : { contentType, csp: IMAGE_CSP, body: file.bytes! },
			);
			return { kind: "image", meta, url: urlFor(token) };
		}
		case "picture": {
			const decoded = await decodedPicture(file);
			if (!decoded) return fallback(file, meta, unshownReason(file.name));
			const token = issue({ contentType: decoded.mime, csp: IMAGE_CSP, body: Buffer.from(decoded.bytes) });
			return { kind: "image", meta, url: urlFor(token) };
		}
		case "svg": {
			const contentType = "image/svg+xml";
			const token = issue(
				file.path ? { contentType, csp: SVG_CSP, path: file.path } : { contentType, csp: SVG_CSP, body: file.bytes! },
			);
			return { kind: "image", meta, url: urlFor(token) };
		}
		case "word":
		case "legacy-word":
		case "presentation": {
			// Word or PowerPoint lays it out as it prints, when installed (decision 83).
			const office = await officePdf(
				{ name: file.name, path: file.path, bytes: file.bytes, versionId: file.versionId },
				{ convert: options.convert !== false && options.quick !== true },
			);
			if (office) return { kind: "pdf", meta, data: new Uint8Array(office.pdf), via: office.via };
			// Asked without starting the program: what there is to show at once,
			// marked when the pages can still be made, so the window asks again.
			const later =
				options.quick === true
					? await officePending({ name: file.name, path: file.path, bytes: file.bytes, versionId: file.versionId })
					: null;
			const shown = await withoutOffice(file, meta, family);
			return later && (shown.kind === "html" || shown.kind === "thumbnail" || shown.kind === "none") ? { ...shown, later } : shown;
		}
		case "sheet":
		case "legacy-sheet":
		case "csv": {
			try {
				const { sheets, truncatedSheets } = await readSheets(bytesOf(file), file.name, PREVIEW_LIMITS, {
					transfer: ownBytes(file),
				});
				return { kind: "table", meta, sheets, truncatedSheets };
			} catch (error) {
				return fallback(file, meta, reasonFor(error, "This spreadsheet could not be read. Open it to see it."));
			}
		}
		case "text": {
			// A tile draws no text, so nothing is laid out for one.
			const data = options.convert === false ? null : dataOf(file);
			if (data) return { kind: "data", meta, ...data };
			const { text, truncated } = await readableText(bytesOf(file), file.name);
			if (text === null) return fallback(file, meta, "This file has no text Juno can show. Open it to see it.");
			return { kind: "text", meta, text, truncated };
		}
		case "markdown": {
			const { text, truncated } = await readableText(bytesOf(file), file.name);
			if (text === null) return fallback(file, meta, "This file has no text Juno can show. Open it to see it.");
			return { kind: "markdown", meta, text, truncated };
		}
		case "open-sheet": {
			const bytes = bytesOf(file);
			if (!isZipBytes(bytes) || !zipWithin(bytes, ZIP_LIMITS.sheet)) {
				return fallback(file, meta, "This spreadsheet is larger than Juno reads. Open it to see it.");
			}
			try {
				const { sheets, truncatedSheets } = await readInWorker(
					{ kind: "open-sheet", limits: PREVIEW_LIMITS },
					bytes,
					{ fileName: file.name, transfer: ownBytes(file) },
				);
				return { kind: "table", meta, sheets, truncatedSheets };
			} catch (error) {
				return fallback(file, meta, reasonFor(error, "This spreadsheet could not be read. Open it to see it."));
			}
		}
		case "ebook": {
			const book = await readBook(file, bytesOf(file));
			if (typeof book === "string") return fallback(file, meta, book);
			return pageFor(meta, book.title ?? file.name, ebookBody(book));
		}
		case "message": {
			try {
				const message = await readInWorker({ kind: "message" }, bytesOf(file), { fileName: file.name, transfer: ownBytes(file) });
				return pageFor(meta, message.subject ?? file.name, messageBody(message));
			} catch (error) {
				return fallback(file, meta, reasonFor(error, "This message could not be read. Open it in a mail app to see it."));
			}
		}
		case "calendar": {
			const bytes = bytesOf(file);
			if (bytes.length > MAX_LISTING_BYTES) return fallback(file, meta, "This calendar file is larger than Juno reads. Open it to see it.");
			try {
				const read = await readInWorker({ kind: "calendar" }, bytes, { fileName: file.name, transfer: ownBytes(file) });
				return pageFor(meta, file.name, calendarBody(read.events, read.total));
			} catch (error) {
				return fallback(file, meta, reasonFor(error, "This calendar file could not be read. Open it to see it."));
			}
		}
		case "contacts": {
			const bytes = bytesOf(file);
			if (bytes.length > MAX_LISTING_BYTES) return fallback(file, meta, "This file of cards is larger than Juno reads. Open it to see it.");
			try {
				const read = await readInWorker({ kind: "contacts" }, bytes, { fileName: file.name, transfer: ownBytes(file) });
				return pageFor(meta, file.name, contactsBody(read.cards, read.truncated));
			} catch (error) {
				return fallback(file, meta, reasonFor(error, "This file of cards could not be read. Open it to see it."));
			}
		}
		case "archive": {
			// Listed from its headers; nothing in it is inflated to disk, written out or run.
			const listed = await archiveSheetOf(file);
			if (typeof listed === "string") return fallback(file, meta, listed);
			return { kind: "table", meta, sheets: [listed], truncatedSheets: false };
		}
		case "audio":
		case "video": {
			const contentType = MEDIA_TYPES[meta.extension] ?? "application/octet-stream";
			const token = issue(
				file.path ? { contentType, csp: MEDIA_CSP, path: file.path } : { contentType, csp: MEDIA_CSP, body: file.bytes! },
			);
			return { kind: "media", meta, url: urlFor(token), media: family };
		}
		case "font": {
			if (file.size > MAX_FONT_BYTES) return fallback(file, meta, "This font is larger than Juno draws. Open it to see it.");
			const { body, css } = fontSpecimen(file.name, meta.extension, bytesOf(file));
			return pageFor(meta, file.name, body, css, FONT_CSP);
		}
		case "model": {
			// A folder of models is not read for its tiles: each shows what Windows draws, or its icon.
			if (options.convert === false) return fallback(file, meta, unshownReason(file.name));
			const model = await readModelFile(file);
			return typeof model === "string" ? fallback(file, meta, model) : { kind: "model", meta, model };
		}
		case "drawing": {
			if (options.convert === false) return fallback(file, meta, unshownReason(file.name));
			const drawing = await readDrawingFile(file);
			return typeof drawing === "string" ? fallback(file, meta, drawing) : { kind: "drawing", meta, drawing };
		}
		case "iwork": {
			// The picture it carries of its first page, then its words (decision 83).
			const bytes = bytesOf(file);
			const picture = await iworkPicture(bytes);
			const cover = picture ? urlFor(issue({ contentType: "image/jpeg", csp: IMAGE_CSP, body: picture })) : null;
			const app = iworkAppOf(file.name);
			const read = app ? await readIwork(bytes, file.name, PREVIEW_LIMITS.maxTextCharacters, { transfer: ownBytes(file) }) : null;
			if (app && read && read.sections.length > 0) {
				return { kind: "iwork", meta, app, cover, sections: read.sections, truncated: read.truncated };
			}
			if (cover) return { kind: "thumbnail", meta, from: "iwork", url: cover };
			return fallback(file, meta, "This file carries no preview. Open it to see it.");
		}
		default:
			return fallback(file, meta, unshownReason(file.name));
	}
}

/**
 * The bytes of a picture a preview shows, for copying it as a picture
 * (decision 83). A PNG, a JPEG, or another picture the platform can read; an
 * SVG is a document of its own and is refused, as is anything that is not a
 * picture.
 */
export async function pictureOf(source: FilePreviewSource, db: Db = getDb()): Promise<{ name: string; bytes: Buffer }> {
	const file = await resolve(source, db);
	if (familyOf(file.name) === "picture") {
		if (file.size > MAX_PREVIEW_BYTES) throw new Error(`"${file.name}" is too large to copy as a picture.`);
		const decoded = await decodedPicture(file);
		if (!decoded) throw new Error(`"${file.name}" is not a picture Juno can copy. Open it and copy it from its own app.`);
		return { name: file.name, bytes: Buffer.from(decoded.bytes) };
	}
	if (familyOf(file.name) !== "image") {
		throw new Error(`"${file.name}" is not a picture Juno can copy. Open it and copy it from its own app.`);
	}
	if (file.size > MAX_PREVIEW_BYTES) throw new Error(`"${file.name}" is too large to copy as a picture.`);
	return { name: file.name, bytes: bytesOf(file) };
}

/**
 * Drops the cached PDF of every version deleted since the cache was last
 * looked at, and prunes it to its ceiling. Run once after the database opens.
 */
export function tidyPreviewCache(db: Db = getDb()): number {
	return previewCache.forgetDeletedVersions((ids) => versions.aliveIds(ids, db)) + previewCache.prune();
}

/** What the window draws for a file. A tile asks with `convert: false`, which never starts Word or PowerPoint. */
export async function preview(
	source: FilePreviewSource,
	db: Db = getDb(),
	options: FilePreviewOptions = {},
): Promise<FilePreview> {
	const file = await resolve(source, db);
	return previewOf(file, familyOf(file.name), options);
}

/** Which preview a family gets, said to an agent, which reads words and cells and never an address. */
function agentKindOf(family: FileFamily): FilePreview["kind"] {
	switch (family) {
		case "pdf":
			return "pdf";
		case "image":
		case "picture":
		case "svg":
			return "image";
		case "word":
		case "ebook":
		case "message":
		case "calendar":
		case "contacts":
		case "font":
			return "html";
		case "sheet":
		case "legacy-sheet":
		case "csv":
		case "open-sheet":
		case "archive":
			return "table";
		case "text":
			return "text";
		case "markdown":
			return "markdown";
		case "iwork":
			return "iwork";
		case "audio":
		case "video":
			return "media";
		case "model":
			return "model";
		case "drawing":
			return "drawing";
		default:
			return "none";
	}
}

/**
 * The same decision for an agent: the file's details, which kind of preview
 * it has, and its words or cells, never an address (mcp.md section 3).
 */
export async function previewForAgent(source: FilePreviewSource, db: Db = getDb()): Promise<FilePreviewForAgent> {
	const file = await resolve(source, db);
	const meta = metaOf(file);
	const family = familyOf(file.name);
	const kind = agentKindOf(family);
	if (file.size > MAX_PREVIEW_BYTES) return { meta, kind: "none", text: null, truncated: false, sheets: null };
	const none = { meta, kind: "none" as const, text: null, truncated: false, sheets: null };
	if (family === "open-sheet") {
		const bytes = bytesOf(file);
		if (!isZipBytes(bytes) || !zipWithin(bytes, ZIP_LIMITS.sheet)) return none;
		try {
			const { sheets } = await readInWorker({ kind: "open-sheet", limits: PREVIEW_LIMITS }, bytes, {
				fileName: file.name,
				transfer: ownBytes(file),
			});
			return { meta, kind, text: null, truncated: false, sheets };
		} catch {
			return none;
		}
	}
	if (family === "ebook") {
		const book = await readBook(file, bytesOf(file));
		if (typeof book === "string") return none;
		const text = ebookAsText(book);
		return { meta, kind, text: text || null, truncated: book.truncated, sheets: null };
	}
	if (family === "archive") {
		const listed = await archiveSheetOf(file);
		return typeof listed === "string" ? none : { meta, kind, text: null, truncated: false, sheets: [listed] };
	}
	if (family === "message" || family === "calendar" || family === "contacts") {
		const bytes = bytesOf(file);
		if (family !== "message" && bytes.length > MAX_LISTING_BYTES) return none;
		try {
			const options = { fileName: file.name, transfer: ownBytes(file) };
			const text =
				family === "message"
					? messageAsText(await readInWorker({ kind: "message" }, bytes, options))
					: family === "calendar"
						? calendarAsText((await readInWorker({ kind: "calendar" }, bytes, options)).events)
						: vcardsAsText(await readInWorker({ kind: "contacts" }, bytes, options));
			const limit = PREVIEW_LIMITS.maxTextCharacters;
			return { meta, kind, text: text ? text.slice(0, limit) : null, truncated: text.length > limit, sheets: null };
		} catch {
			return none;
		}
	}
	if (family === "model" || family === "drawing") {
		const limit = PREVIEW_LIMITS.maxTextCharacters;
		let text: string;
		if (family === "model") {
			const model = await readModelFile(file);
			if (typeof model === "string") return none;
			text = modelAsText(model);
		} else {
			const drawing = await readDrawingFile(file);
			if (typeof drawing === "string") return none;
			text = drawingAsText(drawing);
		}
		return { meta, kind, text: text.slice(0, limit), truncated: text.length > limit, sheets: null };
	}
	if (family === "iwork") {
		// The same words the window shows under the cover picture (decision 83).
		const read = await readIwork(bytesOf(file), file.name, PREVIEW_LIMITS.maxTextCharacters, { transfer: ownBytes(file) });
		const text = read ? read.sections.map((section) => section.text).join("\n\n") : "";
		return { meta, kind, text: text || null, truncated: read?.truncated ?? false, sheets: null };
	}
	if (family === "sheet" || family === "legacy-sheet" || family === "csv") {
		try {
			const { sheets } = await readSheets(bytesOf(file), file.name, PREVIEW_LIMITS, { transfer: ownBytes(file) });
			return { meta, kind, text: null, truncated: false, sheets };
		} catch {
			return { meta, kind: "none", text: null, truncated: false, sheets: null };
		}
	}
	if (!(isTextual(family) || family === "pdf" || family === "word")) {
		return { meta, kind, text: null, truncated: false, sheets: null };
	}
	const { text, truncated } = await readableText(bytesOf(file), file.name, PREVIEW_LIMITS.maxTextCharacters, {
		transfer: ownBytes(file),
	});
	return { meta, kind, text, truncated, sheets: null };
}

/** How much several files read in one call may say between them. */
export const PREVIEW_BATCH = {
	maxFiles: 10,
	/** Characters of text across the whole call, shared out evenly. */
	totalCharacters: 120_000,
	/** Rows of each sheet. */
	rows: 100,
};

function shortened(preview: FilePreviewForAgent, characters: number): FilePreviewForAgent {
	const text = preview.text !== null && preview.text.length > characters ? preview.text.slice(0, characters) : preview.text;
	return {
		...preview,
		text,
		truncated: preview.truncated || text !== preview.text,
		sheets:
			preview.sheets?.map((sheet) =>
				sheet.rows.length > PREVIEW_BATCH.rows
					? { ...sheet, rows: sheet.rows.slice(0, PREVIEW_BATCH.rows), truncatedRows: true }
					: sheet,
			) ?? null,
	};
}

/**
 * What one file says, or what several say. One `source` gives the preview
 * `previewForAgent` gives. `sources` gives a shorter one of each, in the order
 * asked, sharing one budget of text; a file that cannot be read comes back
 * with its reason, so the others still do.
 */
export async function readForAgent(
	request: FilePreviewRequest,
	db: Db = getDb(),
): Promise<FilePreviewForAgent | FilePreviewBatch> {
	const sources = request.sources ?? [];
	if (sources.length === 0) {
		if (!request.source) throw new Error("Name one of document_id, version_id, attachment_id or asset_id, or a list of them.");
		return previewForAgent(request.source, db);
	}
	if (request.source) throw new Error("Name one file, or a list of files, not both.");
	if (sources.length > PREVIEW_BATCH.maxFiles) {
		throw new Error(`At most ${PREVIEW_BATCH.maxFiles} files at a time. Split the list.`);
	}
	const characters = Math.floor(PREVIEW_BATCH.totalCharacters / sources.length);
	const items: FilePreviewBatch["items"] = [];
	// One after another: each read can hold a whole file, and the worker takes one job at a time.
	for (const source of sources) {
		try {
			items.push(shortened(await previewForAgent(source, db), characters));
		} catch (cause) {
			items.push({ source, error: cause instanceof Error ? cause.message : "This file could not be read." });
		}
	}
	return { items };
}

/** The largest file an agent is shown as a picture. A photo is a few megabytes; a scan of a contract less. */
export const MAX_VIEW_BYTES = 25 * 1024 * 1024;

/** A file that can be drawn for an agent: a picture, a PDF, or a page made here from a file's own data. */
export type ViewableFile =
	| {
			meta: FilePreviewMeta;
			kind: "image" | "pdf";
			bytes: Buffer;
			/** The media type of `bytes` when the file's own extension does not say it, as for a decoded TIFF. */
			mediaType?: string;
	  }
	/** `html` is a whole page with its own content policy, for the drawing window and for nothing else. */
	| { meta: FilePreviewMeta; kind: "page"; html: string };

/**
 * The page an agent's look at a message, a calendar, a file of cards, a
 * Markdown file or a font is drawn from: the one the preview serves, built by
 * the same readers. Markdown is a page made from the text with every
 * character escaped, so no HTML written in it is drawn, no link has a target
 * and no picture is fetched.
 */
async function pageForView(file: SourceFile, family: FileFamily, meta: FilePreviewMeta): Promise<ViewableFile | null> {
	const page = (title: string, body: string, css?: string, font = false): ViewableFile => ({
		meta,
		kind: "page",
		html: documentPage(title, body, { css, policy: font ? FONT_PAGE_POLICY : PAGE_POLICY }),
	});
	switch (family) {
		case "message": {
			const message = await readInWorker({ kind: "message" }, bytesOf(file), { fileName: file.name, transfer: ownBytes(file) });
			return page(message.subject ?? file.name, messageBody(message));
		}
		case "calendar": {
			const bytes = bytesOf(file);
			if (bytes.length > MAX_LISTING_BYTES) throw new Error("It is larger than Juno reads.");
			const read = await readInWorker({ kind: "calendar" }, bytes, { fileName: file.name, transfer: ownBytes(file) });
			return page(file.name, calendarBody(read.events, read.total));
		}
		case "contacts": {
			const bytes = bytesOf(file);
			if (bytes.length > MAX_LISTING_BYTES) throw new Error("It is larger than Juno reads.");
			const read = await readInWorker({ kind: "contacts" }, bytes, { fileName: file.name, transfer: ownBytes(file) });
			return page(file.name, contactsBody(read.cards, read.truncated));
		}
		case "markdown": {
			const { text } = await readableText(bytesOf(file), file.name);
			if (text === null) throw new Error("It has no text Juno can show.");
			return page(file.name, markdownBody(text));
		}
		case "font": {
			if (file.size > MAX_FONT_BYTES) throw new Error("It is larger than Juno draws.");
			const { body, css } = fontSpecimen(file.name, meta.extension, bytesOf(file));
			return page(file.name, body, css, true);
		}
		default:
			return null;
	}
}

/**
 * The bytes of a file an agent asked to look at, for services/agent-pictures.ts
 * to draw and never to send as they are. A picture or an SVG is itself, a PDF
 * is itself, and a Word file or a deck is the PDF its own program already made
 * of it for a preview (decision 83); no program is started for this. Anything
 * else has no picture, and says where its words are.
 */
export async function fileForView(source: FilePreviewSource, db: Db = getDb()): Promise<ViewableFile> {
	if (source.kind === "bytes") throw new Error("A file is looked at by its id.");
	const file = await resolve(source, db);
	const meta = metaOf(file);
	const family = familyOf(file.name);
	if (family === "model" || family === "drawing") {
		// Only a small drawing of it is sent, so what the window reads is the limit, not what is sent as a picture.
		if (file.size > MAX_PREVIEW_BYTES) {
			throw new Error((family === "model" ? MODEL_REFUSALS : DRAWING_REFUSALS)["too-large"]);
		}
		const drawn = await shapeForView(file, family);
		if (!drawn.ok) throw new Error(drawn.reason);
		return { meta, kind: "image", bytes: Buffer.from(drawn.picture), mediaType: drawn.mime };
	}
	if (file.size > MAX_VIEW_BYTES) {
		throw new Error(`"${file.name}" is larger than 25 MB, which is too large to show as a picture.`);
	}
	if (family === "image" || family === "svg") return { meta, kind: "image", bytes: bytesOf(file) };
	if (family === "picture") {
		const decoded = await decodedPicture(file);
		if (!decoded) throw new Error(`Juno could not draw "${file.name}" as a picture.`);
		return { meta, kind: "image", bytes: Buffer.from(decoded.bytes), mediaType: decoded.mime };
	}
	if (family === "pdf") {
		const bytes = bytesOf(file);
		if (!isPdfBytes(bytes)) throw new Error(`"${file.name}" is not a PDF Juno can read.`);
		return { meta, kind: "pdf", bytes };
	}
	if (family === "word" || family === "legacy-word" || family === "presentation") {
		const office = await officePdf(
			{ name: file.name, path: file.path, bytes: file.bytes, versionId: file.versionId },
			{ convert: false },
		);
		if (office) return { meta, kind: "pdf", bytes: Buffer.from(office.pdf) };
	}
	let drawn: ViewableFile | null;
	try {
		drawn = await pageForView(file, family, meta);
	} catch (cause) {
		throw new Error(`"${file.name}" could not be drawn. ${cause instanceof Error ? cause.message : ""}`.trim());
	}
	if (drawn) return drawn;
	throw new Error(`Juno has no picture of "${file.name}". Read what it says with documents.preview.`);
}
