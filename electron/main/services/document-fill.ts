/**
 * Filling in a Word file: the `{{name}}` places in its text are replaced and
 * the result is kept as the next version of the same document. The earlier
 * versions are never touched.
 *
 * Only the text nodes of the body, the headers, the footers and the notes are
 * read. Word splits a word over several runs as it likes, so a placeholder is
 * found in the joined text of its paragraph: the value goes where the
 * placeholder starts, in that run's formatting, and the rest of it is removed
 * from the runs after it.
 *
 * No Electron import, so every rule here is covered by a test.
 */
import JSZip from "jszip";
import { readFileSync } from "node:fs";
import { extensionOf } from "../../shared/mime";
import type { DocumentPlaceholders, FillDocumentResult } from "../../shared/types";
import { getDb, type Db } from "../db";
import { announce } from "./document-events";
import { addVersionFromBytes } from "./document-import";
import * as versions from "./document-versions";
import { getChecked } from "./document-working";
import { get } from "./documents";
import { isZipBytes, ZIP_LIMITS, zipWithin } from "./file-kind";

export type DocumentFillCode =
	| "NOT_FOUND"
	| "NOT_DOCX"
	| "UNREADABLE"
	| "NO_PLACEHOLDERS"
	| "NOTHING_TO_FILL"
	| "BAD_VALUES"
	| "CHANGED";

export class DocumentFillError extends Error {
	readonly code: DocumentFillCode;
	constructor(code: DocumentFillCode, message: string) {
		super(message);
		this.name = "DocumentFillError";
		this.code = code;
	}
}

const MAX_VALUE_LENGTH = 20_000;

/** The parts of a package that hold text a person reads, the body first. */
const PARTS = [/^word\/document\.xml$/, /^word\/header\d*\.xml$/, /^word\/footer\d*\.xml$/, /^word\/(foot|end)notes\.xml$/];

/** A paragraph's start and end, what breaks its text, and a run's text. */
const TOKEN =
	/<w:p(?:\s[^>]*)?\/>|<w:p(?:\s[^>]*)?>|<\/w:p>|<w:(?:tab|br|cr)(?:\s[^>]*)?\/>|<w:t(?:\s[^>]*)?\/>|<w:t(\s[^>]*)?>([^<]*)<\/w:t>/g;

const PLACEHOLDER = /\{\{\s*([\p{L}\p{N}_](?:[\p{L}\p{N}_ .-]{0,78}[\p{L}\p{N}_.-])?)\s*\}\}/gu;

interface TextNode {
	/** Where the whole element sits in the part. */
	from: number;
	to: number;
	attributes: string;
	/** Where its text starts in the paragraph's joined text. */
	offset: number;
	text: string;
}

interface Paragraph {
	text: string;
	nodes: TextNode[];
}

const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" };

function decodeXml(text: string): string {
	return text.replace(/&(#x[0-9a-fA-F]+|#\d+|amp|lt|gt|quot|apos);/g, (whole, name: string) => {
		if (name.startsWith("#")) {
			const code = name[1] === "x" ? Number.parseInt(name.slice(2), 16) : Number.parseInt(name.slice(1), 10);
			return code <= 0x10ffff ? String.fromCodePoint(code) : whole;
		}
		return ENTITIES[name] ?? whole;
	});
}

/** Characters XML 1.0 cannot hold at all are dropped, or Word refuses to open the file. */
function escapeXml(text: string): string {
	return text
		.replace(/[^\t\n\r\u0020-\ud7ff\ue000-\ufffd\u{10000}-\u{10ffff}]/gu, "")
		.replace(/&/g, "&amp;")
		.replace(/</g, "&lt;")
		.replace(/>/g, "&gt;");
}

/** A value as the inside of a text element: a new line or a tab ends it and starts the next. */
function valueXml(value: string): string {
	return escapeXml(value.replace(/\r\n?/g, "\n"))
		.replace(/\n/g, '</w:t><w:br/><w:t xml:space="preserve">')
		.replace(/\t/g, '</w:t><w:tab/><w:t xml:space="preserve">');
}

/** The paragraphs of one part. A text box nests paragraphs inside one, so they stack. */
function paragraphsOf(xml: string): Paragraph[] {
	const done: Paragraph[] = [];
	const open: Paragraph[] = [{ text: "", nodes: [] }];
	for (const match of xml.matchAll(TOKEN)) {
		const token = match[0];
		const current = open[open.length - 1]!;
		if (token.startsWith("</w:p")) {
			if (open.length > 1) done.push(open.pop()!);
		} else if (/^<w:p[\s/>]/.test(token)) {
			if (!token.endsWith("/>")) open.push({ text: "", nodes: [] });
		} else if (match[2] !== undefined) {
			const text = decodeXml(match[2]);
			current.nodes.push({
				from: match.index,
				to: match.index + token.length,
				attributes: match[1] ?? "",
				offset: current.text.length,
				text,
			});
			current.text += text;
		} else if (!token.startsWith("<w:t ") && token !== "<w:t/>") {
			current.text += "\n";
		}
	}
	return [...done, ...open];
}

/** The part with every placeholder that has a value filled in. Names met are added to `found`. */
function fillPart(xml: string, values: ReadonlyMap<string, string>, found: Set<string>): string {
	const edits: { from: number; to: number; xml: string }[] = [];
	for (const paragraph of paragraphsOf(xml)) {
		const hits: { start: number; end: number; value: string }[] = [];
		for (const match of paragraph.text.matchAll(PLACEHOLDER)) {
			const name = match[1]!;
			found.add(name);
			const value = values.get(name);
			if (value !== undefined) hits.push({ start: match.index, end: match.index + match[0].length, value });
		}
		if (hits.length === 0) continue;
		for (const node of paragraph.nodes) {
			const end = node.offset + node.text.length;
			if (!hits.some((hit) => hit.start < end && hit.end > node.offset)) continue;
			let out = "";
			let at = node.offset;
			while (at < end) {
				const hit = hits.find((candidate) => candidate.start <= at && candidate.end > at);
				if (hit) {
					if (hit.start === at) out += valueXml(hit.value);
					at = Math.min(hit.end, end);
					continue;
				}
				const next = Math.min(end, ...hits.filter((candidate) => candidate.start > at).map((candidate) => candidate.start));
				out += escapeXml(paragraph.text.slice(at, next));
				at = next;
			}
			const attributes = /\sxml:space=/.test(node.attributes) ? node.attributes : `${node.attributes} xml:space="preserve"`;
			edits.push({ from: node.from, to: node.to, xml: `<w:t${attributes}>${out}</w:t>` });
		}
	}
	edits.sort((a, b) => a.from - b.from);
	let result = "";
	let last = 0;
	for (const edit of edits) {
		result += xml.slice(last, edit.from) + edit.xml;
		last = edit.to;
	}
	return result + xml.slice(last);
}

interface WordFile {
	title: string;
	versionId: string;
	fileName: string;
	bytes: Buffer;
}

/** The newest version of a document, when it is a .docx. Anything saved in Word since is picked up first. */
async function wordFileOf(documentId: string, db: Db): Promise<WordFile> {
	const record = await getChecked(documentId, db);
	if (!record) {
		throw new DocumentFillError("NOT_FOUND", "That document no longer exists. Look it up with documents.list.");
	}
	const refuse = () =>
		new DocumentFillError(
			"NOT_DOCX",
			`"${record.title}" is not a Word .docx file, so it has no places to fill. Add a .docx version of it, or pick another document.`,
		);
	if (!record.latestVersion) throw refuse();
	const file = versions.fileOf(record.latestVersion.id, db);
	if (extensionOf(file.fileName).toLowerCase() !== "docx") throw refuse();
	const bytes = readFileSync(file.path);
	if (!isZipBytes(bytes)) throw refuse();
	if (!zipWithin(bytes, ZIP_LIMITS.word)) {
		throw new DocumentFillError("UNREADABLE", `"${record.title}" unpacks to more than Juno reads. Fill it in Word instead.`);
	}
	return { title: record.title, versionId: file.versionId, fileName: file.fileName, bytes };
}

interface Filled {
	bytes: Buffer;
	found: string[];
}

/** Fills every text part of the package. With no values it only reads the names. */
async function fillBytes(file: WordFile, values: ReadonlyMap<string, string>): Promise<Filled> {
	let zip: JSZip;
	try {
		zip = await JSZip.loadAsync(file.bytes);
	} catch {
		throw new DocumentFillError("UNREADABLE", `"${file.title}" could not be read. Open it in Word, save it again and add that as a version.`);
	}
	const found = new Set<string>();
	for (const part of PARTS) {
		for (const name of Object.keys(zip.files).filter((entry) => part.test(entry)).sort()) {
			const xml = await zip.files[name]!.async("string");
			const next = fillPart(xml, values, found);
			if (next !== xml) zip.file(name, next);
		}
	}
	const bytes = values.size > 0 ? await zip.generateAsync({ type: "nodebuffer", compression: "DEFLATE" }) : file.bytes;
	return { bytes, found: [...found] };
}

/** The names of the places a document's newest Word file has to fill. */
export async function listPlaceholders(documentId: string, db: Db = getDb()): Promise<DocumentPlaceholders> {
	const file = await wordFileOf(documentId, db);
	const { found } = await fillBytes(file, new Map());
	return { documentId, versionId: file.versionId, placeholders: found };
}

function cleanValues(values: unknown): Map<string, string> {
	if (!values || typeof values !== "object" || Array.isArray(values)) {
		throw new DocumentFillError("BAD_VALUES", "Give the values as names with their text, such as { \"client_name\": \"Noir\" }.");
	}
	const out = new Map<string, string>();
	for (const [key, value] of Object.entries(values)) {
		const name = key.trim();
		if (typeof value !== "string") throw new DocumentFillError("BAD_VALUES", `The value for "${name}" is not text. Give it as text.`);
		if (value.length > MAX_VALUE_LENGTH) {
			throw new DocumentFillError("BAD_VALUES", `The value for "${name}" is longer than ${MAX_VALUE_LENGTH} characters. Shorten it.`);
		}
		out.set(name, value);
	}
	return out;
}

async function prepareFill(documentId: string, values: unknown, db: Db) {
	const clean = cleanValues(values);
	const file = await wordFileOf(documentId, db);
	const { bytes, found } = await fillBytes(file, clean);
	if (found.length === 0) {
		throw new DocumentFillError("NO_PLACEHOLDERS", `"${file.title}" has no {{name}} places in it, so there is nothing to fill.`);
	}
	const filled = found.filter((name) => clean.has(name));
	if (filled.length === 0) {
		throw new DocumentFillError(
			"NOTHING_TO_FILL",
			`None of the names given is in "${file.title}". Its places are: ${found.join(", ")}.`,
		);
	}
	return { file, bytes, clean, filled, unfilled: found.filter((name) => !clean.has(name)) };
}

/** What a person reads before approving a fill: every value, and what stays empty. */
export async function reviewFill(documentId: string, values: unknown, db: Db = getDb()) {
	const { file, clean, filled, unfilled } = await prepareFill(documentId, values, db);
	const lines = filled.map((name) => `${name}: ${clean.get(name)}`);
	if (unfilled.length > 0) lines.push("", `Left as they are: ${unfilled.join(", ")}`);
	lines.push("", "Kept as a new version. The current file stays.");
	return { summary: `Fill in "${file.title}"`, preview: lines.join("\n"), seal: file.versionId };
}

/** Refuses an approval once the document has a newer file than the one that was shown. */
export async function verifyFill(documentId: string, seal: string | null, db: Db = getDb()): Promise<void> {
	const record = await getChecked(documentId, db);
	if (seal && record?.latestVersion?.id !== seal) {
		throw new DocumentFillError("CHANGED", "The document changed since this was asked. Ask for it again.");
	}
}

/** Fills the newest Word file and keeps the result as the next version. */
export async function fillDocument(documentId: string, values: unknown, db: Db = getDb()): Promise<FillDocumentResult> {
	const { file, bytes, filled, unfilled } = await prepareFill(documentId, values, db);
	const version = await addVersionFromBytes(documentId, file.fileName, bytes, db);
	const document = await get(documentId, db);
	if (!document) throw new DocumentFillError("NOT_FOUND", "The version was written but the document could not be read back.");
	announce([documentId]);
	return { document, version, filled, unfilled };
}
