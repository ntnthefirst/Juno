/**
 * An EPUB e-book: a ZIP of XHTML chapters. Read for a preview as one page, the
 * chapters in the order the book's spine gives them, through the document
 * sanitiser (`sanitiseDocumentHtml`), which keeps no script, no style, no
 * link address and no picture but an inline PNG, JPEG, GIF or WebP.
 *
 * Pictures inside the book are put in place as data addresses and nothing is
 * fetched. The caller has checked, in the main process, what the ZIP says it
 * unpacks to (`zipWithin`); each part used here is checked again for its own
 * declared size before it is inflated, and the page stops at a number of
 * characters and says it was cut.
 *
 * No Electron import, so every rule here is covered by a test.
 */
import { Parser } from "htmlparser2";
import JSZip from "jszip";
import { escapeHtml } from "./file-pages";
import { zipEntrySizes } from "./file-kind";

export interface EbookRead {
	title: string | null;
	author: string | null;
	/** The chapters as sanitised HTML, in reading order. */
	html: string;
	/** The same words as plain text, for an agent. */
	text: string;
	/** True when the book goes on past what is shown. */
	truncated: boolean;
}

/** The largest chapter or picture read, as it unpacks. A part above it is left out. */
const MAX_PART_BYTES = 2 * 1024 * 1024;
/** All the pictures of one page together, before they are base64. */
const MAX_PICTURE_BYTES = 8 * 1024 * 1024;
/** The HTML of the page, pictures included. */
const MAX_PAGE_CHARACTERS = 3 * 1024 * 1024;
const MAX_CHAPTERS = 2000;

function attribute(attributes: Record<string, string>, name: string): string | undefined {
	const key = Object.keys(attributes).find((candidate) => candidate.toLowerCase() === name);
	return key === undefined ? undefined : attributes[key];
}

/** A path inside the book from a reference in one of its files, or null when it leaves the book or is not in it. */
export function resolveInBook(directory: string, reference: string): string | null {
	if (/^[a-z][a-z0-9+.-]*:/i.test(reference) || reference.startsWith("//")) return null;
	let path = reference.split("#")[0]!.split("?")[0]!;
	if (path === "") return null;
	try {
		path = decodeURIComponent(path);
	} catch {
		return null;
	}
	const parts: string[] = [];
	for (const part of (path.startsWith("/") ? path.slice(1) : `${directory}${path}`).split("/")) {
		if (part === "" || part === ".") continue;
		if (part === "..") {
			if (parts.length === 0) return null;
			parts.pop();
		} else {
			parts.push(part);
		}
	}
	return parts.length > 0 ? parts.join("/") : null;
}

interface Package {
	title: string | null;
	author: string | null;
	spine: string[];
	manifest: Map<string, { href: string; type: string; properties: string }>;
	coverId: string | null;
}

function readPackage(xml: string): Package {
	const manifest: Package["manifest"] = new Map();
	const spine: string[] = [];
	let title: string | null = null;
	let author: string | null = null;
	let coverId: string | null = null;
	let capture: "title" | "author" | null = null;
	const parser = new Parser(
		{
			onopentag(name, attributes) {
				const tag = name.toLowerCase();
				if (tag === "dc:title" && title === null) capture = "title";
				else if (tag === "dc:creator" && author === null) capture = "author";
				else if (tag === "item") {
					const id = attribute(attributes, "id");
					const href = attribute(attributes, "href");
					if (id && href) {
						manifest.set(id, {
							href,
							type: attribute(attributes, "media-type") ?? "",
							properties: attribute(attributes, "properties") ?? "",
						});
					}
				} else if (tag === "itemref") {
					const idref = attribute(attributes, "idref");
					if (idref && attribute(attributes, "linear")?.toLowerCase() !== "no") spine.push(idref);
				} else if (tag === "meta" && attribute(attributes, "name") === "cover") {
					coverId = attribute(attributes, "content") ?? null;
				}
			},
			ontext(text) {
				if (capture === "title") title = (title ?? "") + text;
				else if (capture === "author") author = (author ?? "") + text;
			},
			onclosetag() {
				capture = null;
			},
		},
		{ xmlMode: true, decodeEntities: true },
	);
	parser.write(xml);
	parser.end();
	const clean = (value: string | null) => (value?.replace(/\s+/g, " ").trim() ? value.replace(/\s+/g, " ").trim() : null);
	return { title: clean(title), author: clean(author), spine, manifest, coverId };
}

/** The picture type its first bytes show, among the four a page draws, or null. */
function pictureType(bytes: Uint8Array): string | null {
	if (bytes.length > 8 && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) return "image/png";
	if (bytes.length > 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return "image/jpeg";
	if (bytes.length > 6 && bytes[0] === 0x47 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x38) return "image/gif";
	if (
		bytes.length > 12 &&
		Buffer.from(bytes.subarray(0, 4)).toString("latin1") === "RIFF" &&
		Buffer.from(bytes.subarray(8, 12)).toString("latin1") === "WEBP"
	) {
		return "image/webp";
	}
	return null;
}

/** The words of some HTML, a line to each block. */
export function plainText(html: string): string {
	let out = "";
	const parser = new Parser({
		ontext: (text) => {
			out += text;
		},
		onopentag: (name) => {
			if (name === "br") out += "\n";
		},
		onclosetag: (name) => {
			if (/^(p|div|h[1-6]|li|tr|blockquote|pre|table)$/.test(name)) out += "\n";
		},
	});
	parser.write(html);
	parser.end();
	return out.replace(/[ \t]+\n/g, "\n").replace(/\n{3,}/g, "\n\n").trim();
}

/**
 * The book as a page. `sanitise` is the document sanitiser. `limit` is how
 * many characters of text the page holds before it stops.
 */
export async function readEpub(bytes: Uint8Array, sanitise: (html: string) => string, limit: number): Promise<EbookRead> {
	const sizes = new Map<string, number>();
	for (const entry of zipEntrySizes(bytes) ?? []) sizes.set(entry.name, entry.inflated);
	if (sizes.size === 0) throw new Error("This e-book could not be read.");
	const zip = await JSZip.loadAsync(bytes);
	const names = new Map<string, string>();
	for (const name of Object.keys(zip.files)) if (!zip.files[name]!.dir) names.set(name.toLowerCase(), name);

	function nameOf(path: string): string | null {
		if (sizes.has(path)) return path;
		return names.get(path.toLowerCase()) ?? null;
	}
	function small(path: string): string | null {
		const name = nameOf(path);
		return name !== null && (sizes.get(name) ?? Number.POSITIVE_INFINITY) <= MAX_PART_BYTES ? name : null;
	}
	async function textOf(path: string): Promise<string | null> {
		const name = small(path);
		return name === null ? null : zip.file(name)!.async("string");
	}

	const container = await textOf("META-INF/container.xml");
	let rootPath: string | null = null;
	if (container) {
		new Parser(
			{
				onopentag(name, attributes) {
					if (name.toLowerCase() === "rootfile" && rootPath === null) rootPath = attribute(attributes, "full-path") ?? null;
				},
			},
			{ xmlMode: true },
		).end(container);
	}
	const opfPath = rootPath === null ? null : resolveInBook("", rootPath);
	const opf = opfPath ? await textOf(opfPath) : null;
	if (!opfPath || !opf) throw new Error("This e-book has no table of contents Juno can read.");
	const book = readPackage(opf);
	const opfDirectory = opfPath.includes("/") ? opfPath.slice(0, opfPath.lastIndexOf("/") + 1) : "";

	let pictureBytes = 0;
	async function pictureAddress(path: string | null): Promise<string | null> {
		const name = path ? small(path) : null;
		if (name === null || pictureBytes + (sizes.get(name) ?? 0) > MAX_PICTURE_BYTES) return null;
		const data = await zip.file(name)!.async("uint8array");
		const type = pictureType(data);
		if (!type) return null;
		pictureBytes += data.length;
		return `data:${type};base64,${Buffer.from(data).toString("base64")}`;
	}

	/** Each picture in a chapter put in place, and the address of any other dropped, so the sanitiser takes the picture out. */
	async function withPictures(html: string, directory: string): Promise<string> {
		const pieces: string[] = [];
		let last = 0;
		for (const match of html.matchAll(/<img\b[^>]*>/gi)) {
			pieces.push(html.slice(last, match.index));
			last = match.index + match[0].length;
			const source = /\bsrc\s*=\s*(["'])(.*?)\1/i.exec(match[0]);
			const address = source ? await pictureAddress(resolveInBook(directory, source[2]!)) : null;
			pieces.push(source && address ? match[0].replace(source[0], `src="${address}"`) : "");
		}
		pieces.push(html.slice(last));
		return pieces.join("");
	}

	const parts: string[] = [];
	let characters = 0;
	let length = 0;
	let truncated = false;

	const cover = book.coverId ? book.manifest.get(book.coverId) : [...book.manifest.values()].find((item) => /cover-image/.test(item.properties));
	const coverPath = cover ? resolveInBook(opfDirectory, cover.href) : null;
	const coverAddress = coverPath ? await pictureAddress(coverPath) : null;
	if (coverAddress) parts.push(sanitise(`<p><img src="${coverAddress}" alt="Cover"></p>`));

	const chapters = book.spine.slice(0, MAX_CHAPTERS);
	if (book.spine.length > MAX_CHAPTERS) truncated = true;
	for (const id of chapters) {
		const item = book.manifest.get(id);
		if (!item || !/x?html|xml/i.test(item.type)) continue;
		const path = resolveInBook(opfDirectory, item.href);
		const source = path ? await textOf(path) : null;
		if (source === null || path === null) {
			// A chapter left out for its size is not the end of the book, but it is not all of it.
			if (path !== null && nameOf(path) !== null) truncated = true;
			continue;
		}
		if (characters >= limit || length >= MAX_PAGE_CHARACTERS) {
			truncated = true;
			break;
		}
		let body = /<body\b[^>]*>([\s\S]*?)<\/body\s*>/i.exec(source)?.[1] ?? source;
		// A chapter that would pass the limit is cut in its source, with room for the markup.
		const room = Math.max(0, limit - characters) * 6 + 2000;
		if (body.length > room) {
			body = body.slice(0, room);
			truncated = true;
		}
		const directory = path.includes("/") ? path.slice(0, path.lastIndexOf("/") + 1) : "";
		const html = sanitise(await withPictures(body, directory));
		const words = plainText(html);
		if (words === "" && !html.includes("<img")) continue;
		parts.push(html);
		characters += words.length;
		length += html.length;
		if (characters >= limit) {
			if (id !== chapters[chapters.length - 1]) truncated = true;
			break;
		}
	}

	const html = parts.join("\n");
	if (plainText(html) === "" && !html.includes("<img")) throw new Error("This e-book has no text Juno can read.");
	return { title: book.title, author: book.author, html, text: plainText(html).slice(0, limit), truncated };
}

/** The page body for a book: its title and author, the chapters, and a line when it was cut. */
export function ebookBody(book: EbookRead): string {
	const rows = book.author ? `<table><tr><td>Author</td><td>${escapeHtml(book.author)}</td></tr></table>` : "";
	const head = book.title ? `<div class="juno-head"><h1>${escapeHtml(book.title)}</h1>${rows}</div>` : "";
	const cut = book.truncated
		? '<p class="juno-muted">The rest of this book is not shown. Open it in an e-book reader to read on.</p>'
		: "";
	return `${head}${book.html}${cut}`;
}

export function ebookAsText(book: EbookRead): string {
	return [book.title, book.author ? `Author: ${book.author}` : null, book.text].filter(Boolean).join("\n\n");
}
