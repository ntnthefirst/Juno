/**
 * The `.xz` container: stream header, block headers, an LZMA2 payload per
 * block, the index and the footer. Two jobs, both bounded:
 *
 * - `xzUnpackedSize` adds up the sizes the index states, reading the end of
 *   the file only, so a single compressed file is listed without inflating it.
 * - `decodeXz` inflates the blocks in order and hands the output on in pieces
 *   to a sink that can stop it, which is how a `.tar.xz` is read for its
 *   headers and how a decompression bomb is cut off.
 *
 * Only LZMA2 is read. A block that names another filter (a BCJ filter for
 * programs, a delta filter) is refused. The check values (CRC32, CRC64,
 * SHA-256) are skipped by size, never verified: nothing here is trusted as a
 * copy of the data, only read for names and sizes.
 *
 * No Electron import.
 */
import { decodeLzma2Stream, lzma2DictionarySize } from "./lzma-decode";

export class XzError extends Error {
	override name = "XzError";
}

const HEADER_MAGIC = [0xfd, 0x37, 0x7a, 0x58, 0x5a, 0x00];
const FOOTER_MAGIC = [0x59, 0x5a];
const STREAM_HEADER = 12;
const FILTER_LZMA2 = 0x21;
/** The largest dictionary a stream may ask for. A bigger one is turned away, because the window is held in memory. */
export const MAX_XZ_WINDOW = 64 * 1024 * 1024;
const MAX_STREAMS = 1000;

export function isXzBytes(bytes: Uint8Array): boolean {
	return bytes.length >= 32 && HEADER_MAGIC.every((byte, index) => bytes[index] === byte);
}

/** The bytes a check value takes, from the stream flags. */
function checkSize(id: number): number {
	if (id === 0) return 0;
	if (id > 15) throw new XzError("This xz file uses a check Juno does not know.");
	return 4 << Math.floor((id - 1) / 3);
}

/** A variable-length integer of up to nine bytes, or throws. */
function readVli(data: Uint8Array, at: number): { value: number; next: number } {
	let value = 0;
	for (let i = 0; i < 9; i += 1) {
		const byte = data[at + i];
		if (byte === undefined) throw new XzError("The xz data ends too soon.");
		value += (byte & 0x7f) * 2 ** (7 * i);
		if (!(byte & 0x80)) return { value, next: at + i + 1 };
	}
	throw new XzError("Invalid xz data.");
}

function u32(data: Uint8Array, at: number): number {
	return ((data[at] ?? 0) | ((data[at + 1] ?? 0) << 8) | ((data[at + 2] ?? 0) << 16) | ((data[at + 3] ?? 0) << 24)) >>> 0;
}

interface IndexRecord {
	unpaddedSize: number;
	uncompressedSize: number;
}

/** The records of an index that starts at `at` (the 0x00 indicator) and the position just after its CRC. */
function readIndex(data: Uint8Array, at: number): { records: IndexRecord[]; next: number } {
	if (data[at] !== 0) throw new XzError("Invalid xz data.");
	const counted = readVli(data, at + 1);
	// Each record takes two bytes at least, so a count past what is left is a lie.
	if (counted.value > (data.length - counted.next) / 2) throw new XzError("Invalid xz data.");
	const records: IndexRecord[] = [];
	let pos = counted.next;
	for (let i = 0; i < counted.value; i += 1) {
		const unpadded = readVli(data, pos);
		const uncompressed = readVli(data, unpadded.next);
		records.push({ unpaddedSize: unpadded.value, uncompressedSize: uncompressed.value });
		pos = uncompressed.next;
	}
	while ((pos - at) % 4 !== 0) pos += 1;
	return { records, next: pos + 4 };
}

/**
 * What the file unpacks to, added up from the index of each stream, read from
 * the end of the file backwards. Null when the end of the file is not a valid
 * xz footer and index.
 */
export function xzUnpackedSize(data: Uint8Array): number | null {
	if (!isXzBytes(data)) return null;
	let end = data.length;
	let total = 0;
	for (let streams = 0; streams < MAX_STREAMS; streams += 1) {
		// Stream padding, a multiple of four zero bytes, may follow a stream.
		while (end >= 4 && u32(data, end - 4) === 0) end -= 4;
		if (end < STREAM_HEADER * 2) return null;
		if (data[end - 2] !== FOOTER_MAGIC[0] || data[end - 1] !== FOOTER_MAGIC[1]) return null;
		const indexSize = (u32(data, end - 8) + 1) * 4;
		const indexStart = end - STREAM_HEADER - indexSize;
		if (indexStart < STREAM_HEADER) return null;
		let records: IndexRecord[];
		try {
			const index = readIndex(data, indexStart);
			if (index.next !== end - STREAM_HEADER) return null;
			records = index.records;
		} catch {
			return null;
		}
		let blocks = 0;
		for (const record of records) {
			total += record.uncompressedSize;
			blocks += Math.ceil(record.unpaddedSize / 4) * 4;
		}
		const streamStart = indexStart - blocks - STREAM_HEADER;
		if (streamStart < 0) return null;
		if (streamStart === 0) return total;
		end = streamStart;
	}
	return null;
}

/** One block: its header, the LZMA2 payload through `sink`, then the padding and the check. Returns the position after it. */
function decodeBlock(
	data: Uint8Array,
	start: number,
	checkBytes: number,
	sink: (piece: Uint8Array) => boolean,
): { next: number; stopped: boolean } {
	const headerSize = ((data[start] ?? 0) + 1) * 4;
	if (start + headerSize > data.length) throw new XzError("The xz data ends too soon.");
	const flags = data[start + 1] ?? 0;
	const filterCount = (flags & 3) + 1;
	let pos = start + 2;
	if (flags & 0x40) pos = readVli(data, pos).next;
	if (flags & 0x80) pos = readVli(data, pos).next;
	if (filterCount !== 1) throw new XzError("This xz file uses a filter Juno does not read.");
	const id = readVli(data, pos);
	const size = readVli(data, id.next);
	if (id.value !== FILTER_LZMA2 || size.value !== 1) throw new XzError("This xz file uses a filter Juno does not read.");
	const dictionary = lzma2DictionarySize(data[size.next] ?? 255);
	if (dictionary === null || dictionary > MAX_XZ_WINDOW) throw new XzError("This xz file needs a larger dictionary than Juno reads.");
	const result = decodeLzma2Stream(data, start + headerSize, Math.max(dictionary, 4096), sink);
	if (result.stopped) return { next: result.end, stopped: true };
	let next = start + Math.ceil((result.end - start) / 4) * 4;
	next += checkBytes;
	return { next, stopped: false };
}

/**
 * Inflates every stream and block in `data`, giving the output to `sink` in
 * pieces. The sink returns false to stop. Returns true when the data was
 * decoded to its end and false when the sink stopped it. Throws for a damaged
 * or truncated file, after the pieces decoded before the damage were given.
 */
export function decodeXz(data: Uint8Array, sink: (piece: Uint8Array) => boolean): boolean {
	if (!isXzBytes(data)) throw new XzError("This is not an xz file.");
	let pos = 0;
	for (let streams = 0; streams < MAX_STREAMS; streams += 1) {
		if (pos + STREAM_HEADER > data.length) throw new XzError("The xz data ends too soon.");
		if (!HEADER_MAGIC.every((byte, index) => data[pos + index] === byte) || data[pos + 6] !== 0) {
			throw new XzError("Invalid xz data.");
		}
		const checkBytes = checkSize((data[pos + 7] ?? 0) & 0x0f);
		pos += STREAM_HEADER;
		for (;;) {
			if (pos >= data.length) throw new XzError("The xz data ends too soon.");
			if (data[pos] === 0) break;
			const block = decodeBlock(data, pos, checkBytes, sink);
			if (block.stopped) return false;
			pos = block.next;
		}
		const index = readIndex(data, pos);
		pos = index.next + STREAM_HEADER;
		if (pos > data.length) throw new XzError("The xz data ends too soon.");
		// Padding in fours, then maybe another stream; anything else after the last one is ignored.
		while (pos + 4 <= data.length && u32(data, pos) === 0) pos += 4;
		if (pos + STREAM_HEADER > data.length || !HEADER_MAGIC.every((byte, index2) => data[pos + index2] === byte)) return true;
	}
	return true;
}
