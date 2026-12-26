/**
 * The parsing that turns a file's bytes into something Juno can show or
 * compare: a Word file as sanitised HTML or as its raw text, a workbook or a
 * CSV as rows of cells, and a PDF as its text. Comparing two texts word by
 * word is here too, because two long ones take a good part of a second.
 *
 * Every one of these can hold a thread for seconds on a file that is within
 * every limit, so none of them runs on the main process, where that thread is
 * also every window. They run in the file worker (`workers/file-worker.ts`),
 * and `file-reader.ts` is how the main process hands a job over. The checks
 * that refuse a file before it is read (its size, what its ZIP says it unpacks
 * to) stay with the caller, in the main process, so a file that is turned away
 * never reaches the worker at all.
 *
 * No Electron import and no database: a worker thread has neither.
 */
import JSZip from "jszip";
import mammoth from "mammoth";
import sanitizeHtml from "sanitize-html";
import {
	drawingBuffers,
	modelBuffers,
	type DrawingReadResult,
	type DrawingRefusal,
	type ModelFormat,
	type ModelReadResult,
	type ModelRefusal,
} from "../../shared/model-preview";
import type { PreviewSheet } from "../../shared/types";
import type { ArchiveListing } from "./archive-listing";
import type { CalendarRead } from "./calendar-preview";
import { parseCsv } from "./csv";
import type { EbookRead } from "./epub-read";
import type { MessageSummary } from "./file-pages";
import { readOdsContent } from "./ods-read";
import type { DecodedPicture, PictureFormat } from "./picture-decode";
import { isCompoundBytes } from "./cfb-read";
import { withInlinePictures } from "./cid-pictures";
import { parseVcards, type VcardResult } from "./vcard";
import { readIworkText, type IwaFile, type IworkApp, type IworkText } from "./iwork-read";
import { diffWords, type WordDiff } from "./text-diff";

/** How much of a workbook or a CSV is read: the sheets, rows and columns, and how long a cell may be. */
export interface SheetLimits {
	maxSheets: number;
	maxRows: number;
	maxColumns: number;
	maxCellCharacters: number;
}

export interface SheetsResult {
	sheets: PreviewSheet[];
	truncatedSheets: boolean;
}

/** One piece of work for the file worker. The bytes travel beside it. */
export type FileJob =
	/** A `.docx` as the sanitised HTML of its body. */
	| { kind: "word-html" }
	/** A `.docx` as the text a person reads in it. */
	| { kind: "word-text" }
	/** An `.xlsx` as rows of the text its cells show. */
	| { kind: "workbook"; limits: SheetLimits }
	/** The start of a CSV as one sheet. `cut` says the caller kept only the start. */
	| { kind: "csv"; sheetName: string; cut: boolean; limits: SheetLimits }
	/** A PDF's text, a line per line of the page, or null when it has none. */
	| { kind: "pdf-text" }
	/** Which words `after` adds to `before` and leaves out (`text-diff.ts`). Takes no bytes. */
	| { kind: "word-diff"; before: string; after: string }
	/** The words in a Pages, Numbers or Keynote file (`iwork-read.ts`), cut at `limit` characters. */
	| { kind: "iwork-text"; app: IworkApp; limit: number }
	/** A saved `.eml` message: its headers, its body as sanitised HTML and as text, and its attachments' names. */
	| { kind: "message" }
	/** An `.ics` file's events, the first `MAX_EVENTS` of them. */
	| { kind: "calendar" }
	/** A `.vcf` file's cards. */
	| { kind: "contacts" }
	/** An `.ods` workbook as rows of the text its cells show. */
	| { kind: "open-sheet"; limits: SheetLimits }
	/** A TIFF, a Photoshop file, a HEIC photo or a camera file as a PNG or JPEG the window draws, or null when it cannot be read. */
	| { kind: "picture"; format: PictureFormat }
	/** An `.xls` workbook (Excel 97 to 2003) as rows of the text its cells show. */
	| { kind: "legacy-sheet"; limits: SheetLimits }
	/** An `.epub` as one sanitised page of its chapters and the same words as text, cut at `limit` characters. */
	| { kind: "ebook"; limit: number }
	/** A Kindle `.mobi` or `.azw` as the same page and words (`mobi-read.ts`). */
	| { kind: "kindle"; limit: number }
	/** A 7-Zip, RAR, TAR, GZip, bzip2 or xz archive's file names and sizes (`archive-read.ts`). Nothing is unpacked. */
	| { kind: "archive"; fileName: string; maxRows: number }
	/** A 3D model as triangles (`model-read.ts`). */
	| { kind: "model"; format: ModelFormat }
	/** A DXF as lines and words by layer (`dxf-read.ts`). */
	| { kind: "drawing" }
	/** The same model as a PNG of it from the front and above, for an agent (`model-picture.ts`). */
	| { kind: "model-picture"; format: ModelFormat }
	/** The same drawing as an SVG, for an agent (`drawing-svg.ts`). */
	| { kind: "drawing-picture" };

/** A picture made of a file for an agent to look at, or why there is none. */
export type PictureResult<Reason> =
	| { ok: true; mime: "image/png" | "image/svg+xml"; picture: Uint8Array }
	| { ok: false; reason: Reason };

/** What each kind of job answers with. Plain data, so it crosses between threads as it is. */
export interface FileJobOutput {
	"word-html": string;
	"word-text": string;
	workbook: SheetsResult;
	csv: SheetsResult;
	"pdf-text": string | null;
	"word-diff": WordDiff;
	"iwork-text": IworkText;
	message: MessageSummary;
	calendar: CalendarRead;
	contacts: VcardResult;
	"open-sheet": SheetsResult;
	picture: DecodedPicture | null;
	"legacy-sheet": SheetsResult;
	ebook: EbookRead;
	kindle: EbookRead;
	archive: ArchiveListing | null;
	model: ModelReadResult;
	drawing: DrawingReadResult;
	"model-picture": PictureResult<ModelRefusal>;
	"drawing-picture": PictureResult<DrawingRefusal>;
}

export type FileJobKind = FileJob["kind"];

/** What the main process posts to the worker. */
export interface FileJobRequest {
	id: number;
	job: FileJob;
	bytes: Uint8Array;
}

/** What the worker posts back, once per request. */
export type FileJobReply =
	| { id: number; ok: true; value: FileJobOutput[FileJobKind] }
	| { id: number; ok: false; message: string };

/** What the worker posts once, when its libraries are loaded and it can take a job. */
export interface FileWorkerReady {
	ready: true;
}

/* ----------------------------------------------------------------- text */

/**
 * Bytes as text. UTF-8 when they are valid UTF-8, which is nearly every file
 * written this century, and Windows-1252 otherwise, which is what an older
 * Belgian or Dutch machine wrote.
 */
export function decodeText(bytes: Uint8Array): string {
	const start = bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf ? 3 : 0;
	const body = bytes.subarray(start);
	try {
		return new TextDecoder("utf-8", { fatal: true }).decode(body);
	} catch {
		return new TextDecoder("windows-1252").decode(body);
	}
}

/* ----------------------------------------------------------------- Word */

const SAFE_IMAGE = /^data:image\/(png|jpeg|gif|webp);base64,[a-z0-9+/=\s]+$/i;

/**
 * Mammoth's HTML, cut to the elements a document is made of. Pictures stay
 * only as inline PNG, JPEG, GIF or WebP; links lose their address, because a
 * preview is read, not followed. No attribute that styles or runs survives.
 */
export function sanitiseDocumentHtml(html: string): string {
	return sanitizeHtml(html, {
		allowedTags: [
			"p", "h1", "h2", "h3", "h4", "h5", "h6", "strong", "b", "em", "i", "u", "s", "sub", "sup", "br",
			"ul", "ol", "li", "table", "thead", "tbody", "tfoot", "tr", "td", "th", "a", "img", "blockquote", "pre", "code",
		],
		allowedAttributes: { img: ["src", "alt"], td: ["colspan", "rowspan"], th: ["colspan", "rowspan"] },
		allowedSchemes: [],
		allowedSchemesByTag: { img: ["data"] },
		allowProtocolRelative: false,
		exclusiveFilter: (frame) => frame.tag === "img" && !SAFE_IMAGE.test(frame.attribs.src ?? ""),
	});
}

/** The bytes as a Buffer over the same memory, which is what Mammoth reads. */
function asBuffer(bytes: Uint8Array): Buffer {
	return Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
}

async function wordHtml(bytes: Uint8Array): Promise<string> {
	const result = await mammoth.convertToHtml({ buffer: asBuffer(bytes) });
	return sanitiseDocumentHtml(result.value);
}

async function wordText(bytes: Uint8Array): Promise<string> {
	const result = await mammoth.extractRawText({ buffer: asBuffer(bytes) });
	return result.value;
}

/* --------------------------------------------------------------- sheets */

function formatCell(value: unknown, text: string, limits: SheetLimits): string {
	const date =
		value instanceof Date
			? value
			: value && typeof value === "object" && "result" in value && value.result instanceof Date
				? value.result
				: null;
	const shown = date && !Number.isNaN(date.getTime()) ? date.toISOString().slice(0, 10) : text;
	return shown.length > limits.maxCellCharacters ? `${shown.slice(0, limits.maxCellCharacters)}...` : shown;
}

/** Drops the empty cells at the end of a row, so a sheet with one wide row does not pad every other. */
function trimRow(row: string[]): string[] {
	let end = row.length;
	while (end > 0 && row[end - 1] === "") end -= 1;
	return row.slice(0, end);
}

type ExcelJs = typeof import("exceljs");

let excel: Promise<ExcelJs> | null = null;

/**
 * ExcelJS is loaded the first time a workbook is read, not when the worker
 * starts. It is CommonJS that fills `module.exports` through a require, so its
 * names reach an ES import only through `default`, and reach the compiled
 * code directly; both are accepted.
 */
function exceljs(): Promise<ExcelJs> {
	excel ??= import("exceljs").then((module) => (module as ExcelJs & { default?: ExcelJs }).default ?? module);
	return excel;
}

async function workbookSheets(bytes: Uint8Array, limits: SheetLimits): Promise<SheetsResult> {
	const lib = await exceljs();
	const workbook = new lib.Workbook();
	// ExcelJS declares its own Buffer as an ArrayBuffer, and reads one through JSZip.
	await workbook.xlsx.load(new Uint8Array(bytes).buffer);
	const sheets: PreviewSheet[] = [];
	const all = workbook.worksheets;
	for (const worksheet of all.slice(0, limits.maxSheets)) {
		const rowCount = worksheet.rowCount;
		const columnCount = worksheet.columnCount;
		const rows: string[][] = [];
		for (let r = 1; r <= Math.min(rowCount, limits.maxRows); r += 1) {
			const row = worksheet.getRow(r);
			const cells: string[] = [];
			for (let c = 1; c <= Math.min(columnCount, limits.maxColumns); c += 1) {
				const cell = row.getCell(c);
				cells.push(formatCell(cell.value, cell.text ?? "", limits));
			}
			rows.push(trimRow(cells));
		}
		sheets.push({
			name: worksheet.name,
			rows,
			truncatedRows: rowCount > limits.maxRows,
			truncatedColumns: columnCount > limits.maxColumns,
			totalRows: rowCount,
		});
	}
	return { sheets, truncatedSheets: all.length > limits.maxSheets };
}

function csvSheets(bytes: Uint8Array, sheetName: string, cut: boolean, limits: SheetLimits): SheetsResult {
	const parsed = parseCsv(decodeText(bytes), { maxRows: limits.maxRows, maxColumns: limits.maxColumns });
	return {
		sheets: [
			{
				name: sheetName,
				rows: parsed.rows.map((row) => trimRow(row.map((cell) => formatCell(null, cell, limits)))),
				truncatedRows: parsed.truncatedRows || cut,
				truncatedColumns: parsed.truncatedColumns,
				totalRows: parsed.totalRows,
			},
		],
		truncatedSheets: false,
	};
}

/* ------------------------------------------------------------------ PDF */

/** A contract is a few thousand words. Anything past this is not needed to recognise it or to read it. */
export const MAX_PDF_TEXT_LENGTH = 200_000;
const MAX_PDF_PAGES = 60;

type PdfJs = typeof import("pdfjs-dist/legacy/build/pdf.mjs");

let pdfLoaded: Promise<PdfJs> | null = null;

/**
 * pdf.js ships as an ES module. The main process compiles to CommonJS, which
 * turns this import into a require, and Electron's Node can require an ES
 * module that has no top-level await, which pdf.js does not. It runs as a
 * plain library with no worker of its own and no fonts loaded, which is enough
 * to read the text layer.
 */
function pdfjs(): Promise<PdfJs> {
	pdfLoaded ??= import("pdfjs-dist/legacy/build/pdf.mjs");
	return pdfLoaded;
}

/** The text of a PDF as it reads, or null when it has none or cannot be read. */
async function pdfText(bytes: Uint8Array): Promise<string | null> {
	const lib = await pdfjs();
	const task = lib.getDocument({
		data: bytes,
		disableFontFace: true,
		useSystemFonts: false,
		verbosity: lib.VerbosityLevel.ERRORS,
	});
	try {
		const pdf = await task.promise;
		const parts: string[] = [];
		let length = 0;
		for (let number = 1; number <= Math.min(pdf.numPages, MAX_PDF_PAGES); number += 1) {
			const content = await (await pdf.getPage(number)).getTextContent();
			for (const item of content.items) {
				const text = "str" in item ? item.str : "";
				const breaks = "hasEOL" in item && item.hasEOL;
				if (text.length === 0 && !breaks) continue;
				parts.push(breaks ? `${text}\n` : `${text} `);
				length += text.length + 1;
			}
			parts.push("\n");
			if (length > MAX_PDF_TEXT_LENGTH) break;
		}
		const text = parts
			.join("")
			.replace(/[ \t]+\n/g, "\n")
			.replace(/\n{3,}/g, "\n\n")
			.trim();
		return text.length > 0 ? text.slice(0, MAX_PDF_TEXT_LENGTH) : null;
	} catch {
		return null;
	} finally {
		await task.destroy().catch(() => undefined);
	}
}

/* ---------------------------------------------------------------- iWork */

/**
 * The `Index/*.iwa` entries of an iWork zip, inflated, then read for their
 * words. The caller has checked, in the main process, what those entries say
 * they unpack to; nothing else in the zip is inflated.
 */
async function iworkText(bytes: Uint8Array, app: IworkApp, limit: number): Promise<IworkText> {
	const zip = await JSZip.loadAsync(bytes);
	const files: IwaFile[] = [];
	for (const name of Object.keys(zip.files)) {
		const entry = zip.files[name];
		if (!entry || entry.dir || !/^Index\/.+\.iwa$/i.test(name)) continue;
		files.push({ name, bytes: await entry.async("uint8array") });
	}
	if (files.length === 0) throw new Error("This file has no text Juno can read.");
	return readIworkText(files, app, limit);
}

/* -------------------------------------------------------------- message */

function addressList(addresses: { name: string | null; address: string }[]): string | null {
	const shown = addresses.map((entry) => (entry.name ? `${entry.name} <${entry.address}>` : entry.address));
	return shown.length > 0 ? shown.join(", ") : null;
}

/**
 * A saved message, parsed as a message that arrived is (`mail-parse.ts`). Its
 * HTML goes through the document sanitiser, which keeps no address a link
 * points at and no picture but one inside the message: a picture the message
 * names by `cid:` is put in its place, and a picture it only points at
 * elsewhere is dropped, so nothing is fetched (security.md section 4).
 */
async function messageSummary(bytes: Uint8Array): Promise<MessageSummary> {
	// Loaded the first time a message is read, as ExcelJS is, so the worker starts as quickly as it did.
	// An Outlook message is a compound file, and is read from its properties.
	if (isCompoundBytes(bytes)) {
		const { msgSummary } = await import("./msg-read");
		return msgSummary(bytes, sanitiseDocumentHtml);
	}
	const { parseMessage } = await import("./mail-parse");
	const parsed = await parseMessage(asBuffer(bytes));
	let html = parsed.html;
	if (html) html = sanitiseDocumentHtml(withInlinePictures(html, parsed.attachments));
	return {
		subject: parsed.subject || null,
		from: parsed.from ? addressList([parsed.from]) : null,
		to: addressList(parsed.to),
		cc: addressList(parsed.cc),
		date: parsed.date,
		html: html && html.trim() ? html : null,
		text: parsed.text?.trim() ? parsed.text : null,
		attachments: parsed.attachments.filter((attachment) => !attachment.isInline).map((attachment) => attachment.filename),
	};
}

/* ------------------------------------------------------------- calendar */

/** ical.js and rrule are loaded the first time a calendar file is read. */
async function calendarEvents(bytes: Uint8Array): Promise<CalendarRead> {
	const { MAX_EVENTS, parseIcsSafely } = await import("./calendar-preview");
	return parseIcsSafely(decodeText(bytes), MAX_EVENTS);
}

/* ------------------------------------------------------- OpenDocument */

async function openSheets(bytes: Uint8Array, limits: SheetLimits): Promise<SheetsResult> {
	const zip = await JSZip.loadAsync(bytes);
	const content = zip.file("content.xml");
	if (!content) throw new Error("This file has no sheets Juno can read.");
	return readOdsContent(await content.async("string"), limits);
}

/* --------------------------------------------------------------- e-book */

async function readEbook(bytes: Uint8Array, limit: number): Promise<EbookRead> {
	// Loaded the first time a book is read, so the worker starts as quickly as it did.
	const { readEpub } = await import("./epub-read");
	return readEpub(bytes, sanitiseDocumentHtml, limit);
}

async function readKindle(bytes: Uint8Array, limit: number): Promise<EbookRead> {
	const { readMobi } = await import("./mobi-read");
	return readMobi(bytes, sanitiseDocumentHtml, limit);
}

/* ------------------------------------------------------------------ run */

/**
 * Does one job. Throws what the library threw for a file it cannot read; the
 * caller in the main process decides what a person is told.
 */
export async function runFileJob(job: FileJob, bytes: Uint8Array): Promise<FileJobOutput[FileJobKind]> {
	switch (job.kind) {
		case "word-html":
			return wordHtml(bytes);
		case "word-text":
			return wordText(bytes);
		case "workbook":
			return workbookSheets(bytes, job.limits);
		case "csv":
			return csvSheets(bytes, job.sheetName, job.cut, job.limits);
		case "pdf-text":
			return pdfText(bytes);
		case "word-diff":
			return diffWords(job.before, job.after);
		case "iwork-text":
			return iworkText(bytes, job.app, job.limit);
		case "message":
			return messageSummary(bytes);
		case "calendar":
			return calendarEvents(bytes);
		case "contacts":
			return parseVcards(decodeText(bytes));
		case "open-sheet":
			return openSheets(bytes, job.limits);
		// These three are loaded the first time one is asked for, as the message and
		// e-book readers are, so the worker starts as quickly as it did without them.
		case "picture": {
			const { decodePicture } = await import("./picture-decode");
			return decodePicture(job.format, bytes);
		}
		case "legacy-sheet": {
			const { readXls } = await import("./xls-read");
			return readXls(bytes, job.limits);
		}
		case "ebook":
			return readEbook(bytes, job.limit);
		case "kindle":
			return readKindle(bytes, job.limit);
		case "archive": {
			const { readArchive } = await import("./archive-read");
			return readArchive(bytes, job.fileName, job.maxRows);
		}
		case "model": {
			const { readModel } = await import("./model-read");
			return readModel(bytes, job.format);
		}
		case "drawing": {
			const { readDxf } = await import("./dxf-read");
			return readDxf(bytes);
		}
		case "model-picture": {
			const { readModel } = await import("./model-read");
			const read = await readModel(bytes, job.format);
			if (!read.ok) return read;
			const [{ drawModel }, { encodePng }] = await Promise.all([import("./model-picture"), import("./png-write")]);
			const { width, height, rgba } = drawModel(read.model);
			return { ok: true, mime: "image/png", picture: encodePng(width, height, rgba) };
		}
		case "drawing-picture": {
			const { readDxf } = await import("./dxf-read");
			const read = readDxf(bytes);
			if (!read.ok) return read;
			const { drawingSvg } = await import("./drawing-svg");
			return { ok: true, mime: "image/svg+xml", picture: new TextEncoder().encode(drawingSvg(read.drawing)) };
		}
		default:
			throw new Error("The file worker was asked for a job it does not know.");
	}
}

/**
 * The memory of an answer the worker may move rather than copy: a model's
 * triangles and a drawing's lines, which can be a hundred megabytes. An answer
 * with none is copied, as the others always were.
 */
export function movableBuffers(value: FileJobOutput[FileJobKind]): ArrayBuffer[] {
	if (value === null || typeof value !== "object" || !("ok" in value) || !value.ok) return [];
	// A picture is small, or a few megabytes at most, and is copied.
	if ("picture" in value) return [];
	const buffers = "model" in value ? modelBuffers(value.model) : drawingBuffers(value.drawing);
	// Two meshes may share one buffer, and a buffer is moved once.
	return [...new Set(buffers)].filter((buffer) => buffer instanceof ArrayBuffer);
}
