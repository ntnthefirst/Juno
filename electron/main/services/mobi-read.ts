/**
 * A Kindle e-book (`.mobi`, and an `.azw` that is not locked): a Palm database
 * whose first record describes the book and whose next records hold its text
 * as HTML, each record compressed on its own. Read for a preview as one page
 * through the document sanitiser, the way an EPUB is (`epub-read.ts`).
 *
 * Read: PalmDOC compression, which is what Calibre and nearly every `.mobi`
 * uses. Not read, and said so in a sentence: a book locked with DRM, the
 * Huffman (HUFF/CDIC) compression, and the newer KF8 layout of an `.azw3`,
 * whose text is not in reading order.
 *
 * Pictures come from the book's own image records and nothing is fetched. All
 * of the file is bounded: each record decompresses to at most 64 KB, the text
 * stops at what the page can hold, and every offset is checked against the
 * file before it is followed.
 *
 * No Electron import, so every rule here is covered by a test.
 */
import { plainText, type EbookRead } from "./epub-read";

/** What a person is told for the books Juno does not read. They cross from the worker as they are. */
export const KINDLE_LOCKED = "This Kindle book is locked with DRM. Open it in a Kindle app to read it.";
export const KINDLE_COMPRESSION = "This Kindle book uses a compression Juno does not read. Open it in an e-book reader to see it.";
export const KINDLE_NEWER = "This Kindle book is in the newer KF8 layout, which Juno does not read. Open it in an e-book reader to see it.";
export const KINDLE_SENTENCES = [KINDLE_LOCKED, KINDLE_COMPRESSION, KINDLE_NEWER];

/** A text record that unpacks to more than this is not a record of a book. */
const MAX_RECORD_BYTES = 64 * 1024;
const MAX_PICTURE_BYTES = 8 * 1024 * 1024;
const MAX_PART_BYTES = 2 * 1024 * 1024;
const MAX_EXTH_RECORDS = 1000;

function u16(data: Uint8Array, at: number): number {
	return ((data[at] ?? 0) << 8) | (data[at + 1] ?? 0);
}

function u32(data: Uint8Array, at: number): number {
	return (((data[at] ?? 0) << 24) | ((data[at + 1] ?? 0) << 16) | ((data[at + 2] ?? 0) << 8) | (data[at + 3] ?? 0)) >>> 0;
}

function ascii(data: Uint8Array, start: number, length: number): string {
	return Buffer.from(data.subarray(start, start + length)).toString("latin1");
}

/** True when the bytes start like a Palm database of a Mobipocket book. */
export function isMobiBytes(bytes: Uint8Array): boolean {
	return bytes.length >= 86 && ascii(bytes, 60, 8) === "BOOKMOBI";
}

/** The records of a Palm database as byte ranges in the file, or null when the list does not fit the file. */
function palmRecords(bytes: Uint8Array): { start: number; end: number }[] | null {
	const count = u16(bytes, 76);
	if (count < 2 || 78 + count * 8 > bytes.length) return null;
	const offsets: number[] = [];
	for (let i = 0; i < count; i += 1) offsets.push(u32(bytes, 78 + i * 8));
	const records: { start: number; end: number }[] = [];
	for (let i = 0; i < count; i += 1) {
		const start = offsets[i] ?? 0;
		const end = i + 1 < count ? (offsets[i + 1] ?? 0) : bytes.length;
		if (start > end || end > bytes.length) return null;
		records.push({ start, end });
	}
	return records;
}

/** The PalmDOC compression of one record, into at most `MAX_RECORD_BYTES`. Throws when a back reference points before the start. */
export function palmDocUnpack(input: Uint8Array): Uint8Array {
	const out = new Uint8Array(MAX_RECORD_BYTES);
	let length = 0;
	let pos = 0;
	while (pos < input.length && length < MAX_RECORD_BYTES) {
		const code = input[pos] ?? 0;
		pos += 1;
		if (code >= 0x01 && code <= 0x08) {
			// The next `code` bytes as they are.
			for (let i = 0; i < code && pos < input.length && length < MAX_RECORD_BYTES; i += 1) {
				out[length] = input[pos] ?? 0;
				length += 1;
				pos += 1;
			}
		} else if (code < 0x80) {
			out[length] = code;
			length += 1;
		} else if (code >= 0xc0) {
			// A space and a letter in one byte.
			out[length] = 0x20;
			length += 1;
			if (length < MAX_RECORD_BYTES) {
				out[length] = code ^ 0x80;
				length += 1;
			}
		} else {
			// A back reference: 11 bits of distance and 3 of length, after the two top bits.
			if (pos >= input.length) break;
			const pair = (code << 8) | (input[pos] ?? 0);
			pos += 1;
			const distance = (pair >> 3) & 0x7ff;
			const count = (pair & 7) + 3;
			if (distance === 0 || distance > length) throw new Error("This Kindle book could not be read.");
			for (let i = 0; i < count && length < MAX_RECORD_BYTES; i += 1) {
				out[length] = out[length - distance] ?? 0;
				length += 1;
			}
		}
	}
	return out.subarray(0, length);
}

/** How many bytes at the end of a text record are not text, from the extra-data flags of the book. */
function trailingBytes(record: Uint8Array, flags: number): number {
	let trailing = 0;
	let rest = flags >> 1;
	while (rest) {
		if (rest & 1) {
			// A trailing entry ends in a number written backwards, seven bits at a time, that says how long it is.
			let at = record.length - trailing;
			let size = 0;
			let shift = 0;
			for (;;) {
				at -= 1;
				if (at < 0) return record.length;
				const byte = record[at] ?? 0;
				size |= (byte & 0x7f) << shift;
				shift += 7;
				if (byte & 0x80 || shift >= 28) break;
			}
			trailing += size;
		}
		rest >>= 1;
	}
	// The overlap of a character split across two records.
	if (flags & 1) trailing += ((record[record.length - trailing - 1] ?? 0) & 3) + 1;
	return Math.min(trailing, record.length);
}

interface Exth {
	title: string | null;
	author: string | null;
	coverOffset: number | null;
}

type Decoder = { decode(data: Uint8Array): string };

function decoderFor(encoding: number): Decoder {
	return new TextDecoder(encoding === 65001 ? "utf-8" : "windows-1252");
}

function readExth(record: Uint8Array, at: number, decoder: Decoder): Exth {
	const result: Exth = { title: null, author: null, coverOffset: null };
	if (at + 12 > record.length || ascii(record, at, 4) !== "EXTH") return result;
	const count = Math.min(u32(record, at + 8), MAX_EXTH_RECORDS);
	const authors: string[] = [];
	let pos = at + 12;
	for (let i = 0; i < count; i += 1) {
		if (pos + 8 > record.length) break;
		const type = u32(record, pos);
		const length = u32(record, pos + 4);
		if (length < 8 || pos + length > record.length) break;
		const data = record.subarray(pos + 8, pos + length);
		if (type === 100) authors.push(decoder.decode(data));
		else if (type === 503) result.title = decoder.decode(data);
		else if (type === 201 && data.length === 4) result.coverOffset = u32(data, 0);
		pos += length;
	}
	if (authors.length > 0) result.author = authors.join(", ");
	return result;
}

/** The picture type its first bytes show, among the four a page draws, or null. */
function pictureType(bytes: Uint8Array): string | null {
	if (bytes.length > 8 && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) return "image/png";
	if (bytes.length > 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return "image/jpeg";
	if (bytes.length > 6 && bytes[0] === 0x47 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x38) return "image/gif";
	if (bytes.length > 12 && ascii(bytes, 0, 4) === "RIFF" && ascii(bytes, 8, 4) === "WEBP") return "image/webp";
	return null;
}

function clean(value: string | null): string | null {
	const text = value?.replace(/\s+/g, " ").trim();
	return text ? text : null;
}

/**
 * The book as a page. `sanitise` is the document sanitiser. `limit` is how
 * many characters of text the page holds before it stops.
 */
export function readMobi(bytes: Uint8Array, sanitise: (html: string) => string, limit: number): EbookRead {
	if (!isMobiBytes(bytes)) throw new Error("This e-book could not be read.");
	const records = palmRecords(bytes);
	const first = records?.[0];
	if (!records || !first) throw new Error("This e-book could not be read.");
	const head = bytes.subarray(first.start, first.end);
	if (head.length < 132 || ascii(head, 16, 4) !== "MOBI") throw new Error("This e-book could not be read.");

	const compression = u16(head, 0);
	const textRecords = u16(head, 8);
	const encryption = u16(head, 12);
	const headerLength = u32(head, 20);
	const encoding = u32(head, 28);
	const version = u32(head, 36);
	const firstImage = u32(head, 108);
	const exthFlags = u32(head, 128);
	const extraFlags = headerLength >= 228 && head.length >= 244 ? u16(head, 242) : 0;

	if (encryption !== 0) throw new Error(KINDLE_LOCKED);
	if (compression !== 1 && compression !== 2) throw new Error(compression === 17480 ? KINDLE_COMPRESSION : "This e-book could not be read.");
	if (version >= 8) throw new Error(KINDLE_NEWER);

	const decoder = decoderFor(encoding);
	const exth = exthFlags & 0x40 ? readExth(head, 16 + headerLength, decoder) : { title: null, author: null, coverOffset: null };
	let title = exth.title;
	if (title === null) {
		const nameAt = u32(head, 84);
		const nameLength = u32(head, 88);
		if (nameLength > 0 && nameLength <= 1024 && nameAt + nameLength <= head.length) title = decoder.decode(head.subarray(nameAt, nameAt + nameLength));
	}

	// The text: each record unpacked and cut of its trailing bytes, in order, up to what the page can hold.
	const room = limit * 6 + 2000;
	const lastText = Math.min(textRecords, records.length - 1);
	const pieces: Uint8Array[] = [];
	let have = 0;
	let truncated = false;
	for (let index = 1; index <= lastText; index += 1) {
		if (have >= room) {
			truncated = true;
			break;
		}
		const record = records[index];
		if (!record) break;
		const raw = bytes.subarray(record.start, record.end);
		const body = raw.subarray(0, raw.length - trailingBytes(raw, extraFlags));
		const text = compression === 1 ? body.subarray(0, MAX_RECORD_BYTES) : palmDocUnpack(body);
		pieces.push(text);
		have += text.length;
	}
	if (have > room) truncated = true;
	if (have === 0) throw new Error("This e-book has no text Juno can read.");
	let html = decoder.decode(Buffer.concat(pieces));
	if (html.length > room) html = html.slice(0, room);

	// Pictures: only the book's own image records, as data addresses.
	let pictureBytes = 0;
	function pictureAddress(recordIndex: number): string | null {
		const record = records?.[recordIndex];
		if (!record || recordIndex <= lastText || record.end - record.start > MAX_PART_BYTES) return null;
		if (pictureBytes + (record.end - record.start) > MAX_PICTURE_BYTES) return null;
		const data = bytes.subarray(record.start, record.end);
		const type = pictureType(data);
		if (!type) return null;
		pictureBytes += data.length;
		return `data:${type};base64,${Buffer.from(data).toString("base64")}`;
	}

	let body = /<body\b[^>]*>([\s\S]*?)(?:<\/body\s*>|$)/i.exec(html)?.[1] ?? html;
	body = body.replace(/<mbp:pagebreak\s*\/?>/gi, "<br>");
	const withPictures: string[] = [];
	let last = 0;
	for (const match of body.matchAll(/<img\b[^>]*>/gi)) {
		withPictures.push(body.slice(last, match.index));
		last = match.index + match[0].length;
		const reference = /\brecindex\s*=\s*["']?(\d+)/i.exec(match[0]);
		const address = reference && firstImage !== 0xffffffff ? pictureAddress(firstImage + Number(reference[1]) - 1) : null;
		withPictures.push(address ? `<img src="${address}" alt="">` : "");
	}
	withPictures.push(body.slice(last));

	const parts: string[] = [];
	if (exth.coverOffset !== null && firstImage !== 0xffffffff) {
		const cover = pictureAddress(firstImage + exth.coverOffset);
		if (cover) parts.push(sanitise(`<p><img src="${cover}" alt="Cover"></p>`));
	}
	parts.push(sanitise(withPictures.join("")));
	const page = parts.join("\n");
	const words = plainText(page);
	if (words === "" && !page.includes("<img")) throw new Error("This e-book has no text Juno can read.");
	if (words.length > limit) truncated = true;
	return { title: clean(title), author: clean(exth.author), html: page, text: words.slice(0, limit), truncated };
}
