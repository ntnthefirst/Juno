/**
 * What a file is, for deciding how to read it, preview it and convert it
 * (decisions 75 to 77). Judged from the name, because that is what every
 * caller has, and checked against the bytes where a wrong guess would matter:
 * a PDF has to start like one before it is handed to pdf.js as one.
 *
 * No Electron import, so every rule here is covered by a test.
 */
import { extensionOf, mimeTypeOf } from "../../shared/mime";
import type { ModelFormat } from "../../shared/model-preview";

export type FileFamily =
	| "pdf"
	| "word"
	| "legacy-word"
	/** A slide deck, which only PowerPoint draws. */
	| "presentation"
	| "sheet"
	| "csv"
	| "text"
	| "image"
	| "svg"
	/** A TIFF, a Photoshop file, a HEIC photo or a camera file, decoded in the file worker to a picture the window draws. */
	| "picture"
	| "iwork"
	/** Markdown, drawn as the text it formats. */
	| "markdown"
	/** A saved mail message (`.eml`), drawn as the message with the mail sanitiser's rules. */
	| "message"
	/** An `.ics` file, shown as its events. */
	| "calendar"
	/** A `.vcf` file, shown as its cards. */
	| "contacts"
	/** A ZIP, 7-Zip, RAR, TAR, GZip, bzip2 or xz archive, listed by what is inside it and never unpacked. */
	| "archive"
	/** An OpenDocument spreadsheet, shown as its cells like a workbook. */
	| "open-sheet"
	/** An Excel 97 to 2003 workbook (`.xls`), shown as its cells. */
	| "legacy-sheet"
	/** An e-book (`.epub`, or a Kindle `.mobi` or `.azw`), drawn as its chapters in order. */
	| "ebook"
	/** Played by the player Chromium has. */
	| "audio"
	| "video"
	/** A font, shown as a specimen. */
	| "font"
	/** A 3D model, read as triangles and drawn in the window. */
	| "model"
	/** A DXF, drawn as its lines and words. */
	| "drawing"
	| "other";

/** Pictures every window can draw from bytes as they are. */
const IMAGE_EXTENSIONS = new Set(["png", "jpg", "jpeg", "gif", "webp", "bmp", "ico", "avif"]);

/** Pictures that need decoding first (`picture-decode.ts`): TIFF, Photoshop, HEIC and the camera raw formats that carry a JPEG. */
const PICTURE_EXTENSIONS = new Set(["tif", "tiff", "psd", "heic", "heif", "dng", "cr2", "cr3", "nef", "arw", "orf", "rw2"]);

/** Read as text: prose, notes, data and code. HTML is here too: it is shown as its source, never drawn. */
const TEXT_EXTENSIONS = new Set([
	"txt",
	"text",
	"md",
	"markdown",
	"log",
	"json",
	"xml",
	"yaml",
	"yml",
	"toml",
	"ini",
	"cfg",
	"conf",
	"env",
	"html",
	"htm",
	"css",
	"scss",
	"js",
	"mjs",
	"cjs",
	"ts",
	"tsx",
	"jsx",
	"py",
	"rb",
	"php",
	"java",
	"kt",
	"swift",
	"go",
	"rs",
	"c",
	"h",
	"cpp",
	"hpp",
	"cs",
	"sql",
	"sh",
	"ps1",
	"bat",
	"vue",
	"svelte",
	"lua",
	"pl",
	"r",
	"dart",
	"scala",
	"properties",
	"srt",
	"vtt",
	"tex",
	"diff",
	"patch",
]);

/** Played by the player Chromium has. Matroska and AVI are not: Chromium does not open them. */
const AUDIO_EXTENSIONS = new Set(["mp3", "wav", "m4a", "aac", "ogg", "oga", "opus", "flac"]);
const VIDEO_EXTENSIONS = new Set(["mp4", "m4v", "mov", "webm", "ogv"]);
const FONT_EXTENSIONS = new Set(["ttf", "otf", "woff", "woff2"]);
/** The 3D formats Juno reads (`model-read.ts`). */
const MODEL_EXTENSIONS = new Set<string>(["stl", "obj", "ply", "3mf", "gltf", "glb"] satisfies ModelFormat[]);

/** The archives Juno lists. A `.tar.gz` ends in `gz`, so the name decides what is inside. */
const ARCHIVE_EXTENSIONS = new Set(["zip", "7z", "rar", "tar", "gz", "tgz", "taz", "bz2", "tbz2", "tbz", "xz", "txz"]);

/** Word formats Word itself opens, and that Juno can only convert through it. */
const LEGACY_WORD = new Set(["doc", "rtf", "odt"]);

/** Slide decks PowerPoint opens: its own formats, a show, and an OpenDocument presentation. */
const PRESENTATIONS = new Set(["pptx", "pptm", "ppt", "pps", "ppsx", "odp"]);

export function familyOf(fileName: string): FileFamily {
	const extension = extensionOf(fileName);
	if (extension === "pdf") return "pdf";
	if (extension === "docx" || extension === "docm") return "word";
	if (LEGACY_WORD.has(extension)) return "legacy-word";
	if (PRESENTATIONS.has(extension)) return "presentation";
	if (extension === "xlsx" || extension === "xlsm") return "sheet";
	// A TSV is a CSV with tabs, and the CSV reader finds the separator itself.
	if (extension === "csv" || extension === "tsv") return "csv";
	if (extension === "ods") return "open-sheet";
	if (extension === "xls" || extension === "xlt") return "legacy-sheet";
	if (extension === "epub" || extension === "mobi" || extension === "azw") return "ebook";
	if (extension === "md" || extension === "markdown") return "markdown";
	if (extension === "eml" || extension === "msg") return "message";
	if (extension === "ics") return "calendar";
	if (extension === "vcf") return "contacts";
	if (ARCHIVE_EXTENSIONS.has(extension)) return "archive";
	if (AUDIO_EXTENSIONS.has(extension)) return "audio";
	if (VIDEO_EXTENSIONS.has(extension)) return "video";
	if (FONT_EXTENSIONS.has(extension)) return "font";
	if (MODEL_EXTENSIONS.has(extension)) return "model";
	if (extension === "dxf") return "drawing";
	if (extension === "svg") return "svg";
	if (IMAGE_EXTENSIONS.has(extension)) return "image";
	if (PICTURE_EXTENSIONS.has(extension)) return "picture";
	if (extension === "pages" || extension === "numbers" || extension === "key") return "iwork";
	if (TEXT_EXTENSIONS.has(extension)) return "text";
	return "other";
}

/** Families whose bytes are text a person can read as they are, whatever else a preview makes of them. */
export function isTextual(family: FileFamily): boolean {
	return family === "text" || family === "markdown" || family === "calendar" || family === "contacts";
}

/** The 3D format of a file, by its name, or null when it is not one Juno reads. */
export function modelFormatOf(fileName: string): ModelFormat | null {
	const extension = extensionOf(fileName);
	return MODEL_EXTENSIONS.has(extension) ? (extension as ModelFormat) : null;
}

/** The media type a version is recorded with. */
export function mediaTypeFor(fileName: string): string {
	const extension = extensionOf(fileName);
	if (extension === "svg") return "image/svg+xml";
	if (isTextual(familyOf(fileName)) && mimeTypeOf(fileName) === "application/octet-stream") return "text/plain";
	return mimeTypeOf(fileName);
}

/** Kinds of file Juno knows but does not draw, each with what it is called in a sentence. */
const KNOWN_UNSHOWN: [string[], string][] = [
	[["ai", "eps", "indd", "raw"], "Juno cannot draw this kind of picture itself"],
	[["tif", "tiff", "psd", "heic", "heif", "cr2", "cr3", "nef", "arw", "dng", "orf", "rw2"], "Juno could not draw this picture"],
	[["mkv", "avi", "wmv", "flv", "mpg", "mpeg", "3gp"], "Juno cannot play this kind of video"],
	[["wma", "aiff", "aif", "amr", "mid", "midi"], "Juno cannot play this kind of audio"],
	[["fbx", "step", "stp", "iges", "igs", "blend", "skp", "3ds", "dae"], "This is a 3D model of a kind Juno cannot draw"],
	[["stl", "obj", "ply", "3mf", "gltf", "glb"], "Juno could not draw this 3D model"],
	[["dwg"], "This is a CAD drawing, which Juno cannot draw"],
	[["dxf"], "Juno could not draw this CAD drawing"],
	[["exe", "msi", "dmg", "app", "apk", "cmd", "com", "scr", "jar", "dll"], "This is a program, which Juno does not preview"],
	[["db", "sqlite", "mdb", "accdb"], "This is a database file"],
	[["one"], "This is a OneNote notebook"],
	[["vsd", "vsdx"], "This is a Visio drawing"],
	[["pub"], "This is a Publisher file"],
	[["sketch", "fig", "xd"], "This is a design file"],
	[["lnk", "url", "webloc"], "This is a shortcut to somewhere else"],
	[["p12", "pfx", "pem", "cer", "crt"], "This is a certificate or a key"],
];

const UNSHOWN_BY_EXTENSION = new Map(KNOWN_UNSHOWN.flatMap(([extensions, what]) => extensions.map((e) => [e, what] as const)));

/**
 * Why a file has no preview, said for what it is: a 3D model, an archive, a
 * program. Every sentence ends with what to do.
 */
export function unshownReason(fileName: string): string {
	const extension = extensionOf(fileName);
	const what = UNSHOWN_BY_EXTENSION.get(extension);
	if (!what) return "Juno has no preview for this kind of file. Open it to see it.";
	// A program is not something to open from a preview, so it is not offered.
	if (what.startsWith("This is a program")) return `${what}.`;
	return `${what}. Open it in its app to see it.`;
}

export function isPdfBytes(bytes: Uint8Array): boolean {
	return bytes.length >= 5 && Buffer.from(bytes.subarray(0, 5)).toString("latin1") === "%PDF-";
}

/** A ZIP container: every Office Open XML file and every iWork file is one. */
export function isZipBytes(bytes: Uint8Array): boolean {
	return bytes.length >= 4 && bytes[0] === 0x50 && bytes[1] === 0x4b && bytes[2] === 0x03 && bytes[3] === 0x04;
}

export interface ZipEntrySize {
	name: string;
	/** The size the entry says it has once inflated. */
	inflated: number;
}

/**
 * What a ZIP's central directory says about its entries, read without
 * inflating anything, or null when the directory cannot be found or read.
 *
 * Mammoth, ExcelJS and JSZip inflate whatever a file holds, so a Word file of
 * a few kilobytes that unpacks to gigabytes would stop the file worker, or the
 * main process where JSZip still runs. Reading the sizes first, in the main
 * process, is how a file like that is turned away before any of them sees it.
 * A ZIP64 size is taken from its extra field.
 */
export function zipEntrySizes(bytes: Uint8Array): ZipEntrySize[] | null {
	const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
	const length = bytes.byteLength;
	if (length < 22) return null;
	let end = -1;
	for (let at = length - 22; at >= Math.max(0, length - 22 - 0xffff); at -= 1) {
		if (view.getUint32(at, true) === 0x06054b50) {
			end = at;
			break;
		}
	}
	if (end < 0) return null;
	let count = view.getUint16(end + 10, true);
	let offset = view.getUint32(end + 16, true);
	if (count === 0xffff || offset === 0xffffffff) {
		const locator = end - 20;
		if (locator < 0 || view.getUint32(locator, true) !== 0x07064b50) return null;
		const record = Number(view.getBigUint64(locator + 8, true));
		if (record < 0 || record + 56 > length || view.getUint32(record, true) !== 0x06064b50) return null;
		count = Number(view.getBigUint64(record + 32, true));
		offset = Number(view.getBigUint64(record + 48, true));
	}
	const entries: ZipEntrySize[] = [];
	let at = offset;
	for (let index = 0; index < count; index += 1) {
		if (at + 46 > length || view.getUint32(at, true) !== 0x02014b50) return null;
		let inflated = view.getUint32(at + 24, true);
		const nameLength = view.getUint16(at + 28, true);
		const extraLength = view.getUint16(at + 30, true);
		const commentLength = view.getUint16(at + 32, true);
		if (at + 46 + nameLength + extraLength > length) return null;
		const name = Buffer.from(bytes.subarray(at + 46, at + 46 + nameLength)).toString("utf8");
		if (inflated === 0xffffffff) {
			// The ZIP64 extra field: an id of 1, then the inflated size first.
			let extra = at + 46 + nameLength;
			const extraEnd = extra + extraLength;
			let found = false;
			while (extra + 4 <= extraEnd) {
				const id = view.getUint16(extra, true);
				const size = view.getUint16(extra + 2, true);
				if (id === 0x0001 && size >= 8 && extra + 12 <= extraEnd) {
					inflated = Number(view.getBigUint64(extra + 4, true));
					found = true;
					break;
				}
				extra += 4 + size;
			}
			if (!found) return null;
		}
		entries.push({ name, inflated });
		at += 46 + nameLength + extraLength + commentLength;
	}
	return entries;
}

/** The most a Word file or a workbook may unpack to, and how many parts it may have, before Juno reads it. */
export const ZIP_LIMITS = {
	word: { maxInflated: 256 * 1024 * 1024, maxEntries: 10_000 },
	sheet: { maxInflated: 64 * 1024 * 1024, maxEntries: 10_000 },
	/** An e-book: its chapters and the pictures in them. */
	ebook: { maxInflated: 128 * 1024 * 1024, maxEntries: 20_000 },
	/** One picture inside an iWork file. */
	picture: { maxInflated: 20 * 1024 * 1024, maxEntries: 100_000 },
	/** The `Index/*.iwa` entries of an iWork file together, which is all that is inflated to read its words. */
	iwork: { maxInflated: 64 * 1024 * 1024, maxEntries: 100_000 },
};

/**
 * Whether a ZIP is small enough, unpacked, to hand to a reader that inflates
 * all of it. A ZIP whose directory cannot be read is not.
 */
export function zipWithin(bytes: Uint8Array, limits: { maxInflated: number; maxEntries: number }): boolean {
	const entries = zipEntrySizes(bytes);
	if (!entries || entries.length > limits.maxEntries) return false;
	let total = 0;
	for (const entry of entries) {
		total += entry.inflated;
		if (total > limits.maxInflated) return false;
	}
	return true;
}

export function isPdfMediaType(mediaType: string | null | undefined): boolean {
	return !mediaType || mediaType === "application/pdf";
}

/**
 * A name a file can be written under on every platform, keeping the extension
 * it came with. Used for working copies, which the person sees in the title bar
 * of the app that opened them, so it reads as the document's title.
 */
export function readableFileName(title: string, extension: string): string {
	const printable = Array.from(title.normalize("NFC"))
		.map((character) => (character.charCodeAt(0) < 32 ? " " : character))
		.join("");
	const cleaned =
		printable
			.replace(/[\\/:*?"<>|]/g, " ")
			.replace(/\s+/g, " ")
			.replace(/^[.\s]+|[.\s]+$/g, "")
			.slice(0, 80)
			// Again after the cut: Windows drops a dot or a space at the end of a
			// name, and the file written would not be the one asked for.
			.replace(/[.\s]+$/, "") || "Document";
	// Windows takes these as a device whatever follows the first dot, so
	// "nul.tar" is refused as surely as "nul".
	const stem = cleaned.split(".")[0]!.trimEnd();
	const reserved = /^(con|prn|aux|nul|com[0-9¹²³]|lpt[0-9¹²³]|conin\$|conout\$)$/i.test(stem);
	const base = reserved ? `${cleaned} document` : cleaned;
	const safeExtension = safeExtensionOf(extension);
	return safeExtension ? `${base}.${safeExtension}` : base;
}

/** An extension that is only letters and digits, at most ten of them. Empty otherwise. */
export function safeExtensionOf(extension: string): string {
	const lower = extension.toLowerCase().replace(/^\./, "");
	return /^[a-z0-9]{1,10}$/.test(lower) ? lower : "";
}
