/**
 * 7-Zip, listed from the header at the end of the file. The signature header
 * points at it; a plain header is read as it is, and an encoded one (the usual
 * case) is a single LZMA or LZMA2 stream that is decoded into memory, because
 * the list of files is inside it. File data is never touched, and an archive
 * whose header is encrypted says so instead of guessing.
 *
 * Every length is checked against what is left of the file, and the header's
 * own size is bounded, so a hostile archive can only end the reading early.
 * No Electron import.
 */
import { ListingCollector, lockedListing, type ArchiveListing } from "./archive-listing";
import { decodeLzma, decodeLzma2 } from "./lzma-decode";

const SIGNATURE = [0x37, 0x7a, 0xbc, 0xaf, 0x27, 0x1c];
const SIGNATURE_HEADER = 32;
/** The most a decoded header may be. A list of a million files is a few tens of megabytes. */
const MAX_HEADER_BYTES = 64 * 1024 * 1024;
/** The most files, folders or streams a header may count, so a stray number cannot allocate the heap. */
const MAX_COUNT = 16 * 1024 * 1024;
/** How many times a header may be wrapped in another encoded header. */
const MAX_WRAPS = 4;

const K_END = 0x00;
const K_HEADER = 0x01;
const K_ARCHIVE_PROPERTIES = 0x02;
const K_ADDITIONAL_STREAMS = 0x03;
const K_MAIN_STREAMS = 0x04;
const K_FILES_INFO = 0x05;
const K_PACK_INFO = 0x06;
const K_UNPACK_INFO = 0x07;
const K_SUBSTREAMS_INFO = 0x08;
const K_SIZE = 0x09;
const K_CRC = 0x0a;
const K_FOLDER = 0x0b;
const K_CODERS_UNPACK_SIZE = 0x0c;
const K_NUM_UNPACK_STREAM = 0x0d;
const K_EMPTY_STREAM = 0x0e;
const K_EMPTY_FILE = 0x0f;
const K_NAMES = 0x11;
const K_WIN_ATTRIBUTES = 0x15;
const K_ENCODED_HEADER = 0x17;

class Unreadable extends Error {
	override name = "Unreadable";
}

class Locked extends Error {
	override name = "Locked";
}

class Reader {
	pos: number;
	private readonly bytes: Uint8Array;
	private readonly end: number;

	constructor(bytes: Uint8Array, pos = 0, end = bytes.length) {
		this.bytes = bytes;
		this.pos = pos;
		this.end = end;
	}

	byte(): number {
		if (this.pos >= this.end) throw new Unreadable("The header ends too soon.");
		const value = this.bytes[this.pos] ?? 0;
		this.pos += 1;
		return value;
	}

	/** 7-Zip's NUMBER: the leading one bits of the first byte say how many bytes follow. */
	number(): number {
		const first = this.byte();
		let mask = 0x80;
		let value = 0;
		for (let i = 0; i < 8; i += 1) {
			if ((first & mask) === 0) {
				value += (first & (mask - 1)) * 2 ** (8 * i);
				return Math.min(value, Number.MAX_SAFE_INTEGER);
			}
			value += this.byte() * 2 ** (8 * i);
			mask >>= 1;
		}
		return Math.min(value, Number.MAX_SAFE_INTEGER);
	}

	/** A NUMBER that counts things, held to a sane size. */
	count(): number {
		const value = this.number();
		if (value > MAX_COUNT) throw new Unreadable("The header counts more than Juno reads.");
		return value;
	}

	skip(length: number): void {
		if (length < 0 || this.pos + length > this.end) throw new Unreadable("The header ends too soon.");
		this.pos += length;
	}

	take(length: number): Uint8Array {
		const start = this.pos;
		this.skip(length);
		return this.bytes.subarray(start, start + length);
	}

	/** A vector of bits, most significant bit first. */
	bits(length: number): boolean[] {
		const out: boolean[] = [];
		let current = 0;
		let mask = 0;
		for (let i = 0; i < length; i += 1) {
			if (mask === 0) {
				current = this.byte();
				mask = 0x80;
			}
			out.push((current & mask) !== 0);
			mask >>= 1;
		}
		return out;
	}

	/** A vector that is all set when its first byte says so, and spelled out otherwise. */
	definedBits(length: number): boolean[] {
		return this.byte() !== 0 ? new Array<boolean>(length).fill(true) : this.bits(length);
	}
}

interface Coder {
	id: string;
	props: Uint8Array;
}

interface Folder {
	coders: Coder[];
	/** The size of what the folder unpacks to, once all its coders have run. */
	unpackSize: number;
	hasCrc: boolean;
}

interface StreamsInfo {
	packPos: number;
	packSizes: number[];
	folders: Folder[];
	/** How many files each folder holds. */
	streamsPerFolder: number[];
	/** The size of each file with data, in order. */
	streamSizes: number[];
}

function readPackInfo(r: Reader, info: StreamsInfo): void {
	info.packPos = r.number();
	const count = r.count();
	for (;;) {
		const type = r.byte();
		if (type === K_END) break;
		if (type === K_SIZE) {
			for (let i = 0; i < count; i += 1) info.packSizes.push(r.number());
		} else if (type === K_CRC) {
			const defined = r.definedBits(count);
			for (const present of defined) if (present) r.skip(4);
		} else {
			throw new Unreadable("Unknown pack information.");
		}
	}
}

function readFolder(r: Reader): { coders: Coder[]; outSizes: number } {
	const coders: Coder[] = [];
	const numCoders = r.count();
	if (numCoders === 0 || numCoders > 32) throw new Unreadable("Unusual coder count.");
	let totalIn = 0;
	let totalOut = 0;
	for (let i = 0; i < numCoders; i += 1) {
		const flags = r.byte();
		const id = Buffer.from(r.take(flags & 0x0f)).toString("hex");
		let ins = 1;
		let outs = 1;
		if (flags & 0x10) {
			ins = r.count();
			outs = r.count();
		}
		const props = flags & 0x20 ? r.take(r.count()) : new Uint8Array(0);
		totalIn += ins;
		totalOut += outs;
		coders.push({ id, props });
	}
	const bindPairs = totalOut - 1;
	if (bindPairs < 0 || totalIn < bindPairs) throw new Unreadable("Unusual coder layout.");
	for (let i = 0; i < bindPairs; i += 1) {
		r.number();
		r.number();
	}
	const packed = totalIn - bindPairs;
	if (packed > 1) for (let i = 0; i < packed; i += 1) r.number();
	return { coders, outSizes: totalOut };
}

function readUnpackInfo(r: Reader, info: StreamsInfo): void {
	if (r.byte() !== K_FOLDER) throw new Unreadable("Folders expected.");
	const numFolders = r.count();
	if (r.byte() !== 0) throw new Unreadable("External folders are not read.");
	const outCounts: number[] = [];
	const coderLists: Coder[][] = [];
	for (let i = 0; i < numFolders; i += 1) {
		const { coders, outSizes } = readFolder(r);
		coderLists.push(coders);
		outCounts.push(outSizes);
	}
	if (r.byte() !== K_CODERS_UNPACK_SIZE) throw new Unreadable("Unpack sizes expected.");
	const sizes: number[][] = [];
	for (let i = 0; i < numFolders; i += 1) {
		const list: number[] = [];
		for (let j = 0; j < (outCounts[i] ?? 0); j += 1) list.push(r.number());
		sizes.push(list);
	}
	let defined: boolean[] = new Array<boolean>(numFolders).fill(false);
	for (;;) {
		const type = r.byte();
		if (type === K_END) break;
		if (type !== K_CRC) throw new Unreadable("Unknown unpack information.");
		defined = r.definedBits(numFolders);
		for (const present of defined) if (present) r.skip(4);
	}
	for (let i = 0; i < numFolders; i += 1) {
		const list = sizes[i] ?? [];
		// With one coder the one output is the folder's; a chain's last output is.
		info.folders.push({ coders: coderLists[i] ?? [], unpackSize: list[list.length - 1] ?? 0, hasCrc: defined[i] ?? false });
	}
}

function readSubStreams(r: Reader, info: StreamsInfo): void {
	const folders = info.folders;
	let counts = folders.map(() => 1);
	let type = r.byte();
	if (type === K_NUM_UNPACK_STREAM) {
		counts = folders.map(() => r.count());
		type = r.byte();
	}
	const sizes: number[] = [];
	for (let i = 0; i < folders.length; i += 1) {
		const count = counts[i] ?? 0;
		if (count === 0) continue;
		let sum = 0;
		if (type === K_SIZE) {
			for (let j = 0; j < count - 1; j += 1) {
				const size = r.number();
				sizes.push(size);
				sum += size;
			}
		} else if (count > 1) {
			throw new Unreadable("Stream sizes expected.");
		}
		sizes.push(Math.max((folders[i]?.unpackSize ?? 0) - sum, 0));
	}
	if (type === K_SIZE) type = r.byte();
	while (type !== K_END) {
		if (type !== K_CRC) throw new Unreadable("Unknown stream information.");
		let digests = 0;
		for (let i = 0; i < folders.length; i += 1) {
			const count = counts[i] ?? 0;
			if (count === 1 && folders[i]?.hasCrc) continue;
			digests += count;
		}
		const defined = r.definedBits(digests);
		for (const present of defined) if (present) r.skip(4);
		type = r.byte();
	}
	info.streamsPerFolder = counts;
	info.streamSizes = sizes;
}

function readStreamsInfo(r: Reader): StreamsInfo {
	const info: StreamsInfo = { packPos: 0, packSizes: [], folders: [], streamsPerFolder: [], streamSizes: [] };
	let sawSubStreams = false;
	for (;;) {
		const type = r.byte();
		if (type === K_END) break;
		if (type === K_PACK_INFO) readPackInfo(r, info);
		else if (type === K_UNPACK_INFO) readUnpackInfo(r, info);
		else if (type === K_SUBSTREAMS_INFO) {
			readSubStreams(r, info);
			sawSubStreams = true;
		} else throw new Unreadable("Unknown stream information.");
	}
	if (!sawSubStreams) {
		// One file to a folder, as big as the folder.
		info.streamsPerFolder = info.folders.map(() => 1);
		info.streamSizes = info.folders.map((folder) => folder.unpackSize);
	}
	return info;
}

/** A header that was stored compressed, decoded. Throws Locked when it is encrypted. */
function decodeHeader(bytes: Uint8Array, info: StreamsInfo): Uint8Array {
	const folder = info.folders[0];
	if (!folder || folder.coders.length === 0) throw new Unreadable("The header has no data.");
	if (folder.coders.some((coder) => coder.id === "06f10701")) throw new Locked("The header is encrypted.");
	const coder = folder.coders[0];
	const packSize = info.packSizes[0];
	if (folder.coders.length !== 1 || !coder || packSize === undefined) throw new Unreadable("Unusual header coding.");
	const start = SIGNATURE_HEADER + info.packPos;
	if (start + packSize > bytes.length) throw new Unreadable("The header is cut short.");
	if (folder.unpackSize > MAX_HEADER_BYTES) throw new Unreadable("The header is larger than Juno reads.");
	const packed = bytes.subarray(start, start + packSize);
	if (coder.id === "00") return packed;
	if (coder.id === "030101") return decodeLzma(coder.props, packed, folder.unpackSize);
	if (coder.id === "21") return decodeLzma2(packed, folder.unpackSize);
	throw new Unreadable("Unknown header coding.");
}

function readFilesInfo(r: Reader, info: StreamsInfo, maxRows: number): ArchiveListing {
	const numFiles = r.count();
	let emptyStream: boolean[] = new Array<boolean>(numFiles).fill(false);
	let emptyFile: boolean[] = [];
	let attributes: (number | null)[] | null = null;
	let nameData: Uint8Array | null = null;
	for (;;) {
		const type = r.byte();
		if (type === K_END) break;
		const size = r.number();
		const body = new Reader(r.take(size));
		if (type === K_EMPTY_STREAM) {
			emptyStream = body.bits(numFiles);
		} else if (type === K_EMPTY_FILE) {
			emptyFile = body.bits(emptyStream.filter(Boolean).length);
		} else if (type === K_NAMES) {
			if (body.byte() !== 0) throw new Unreadable("External names are not read.");
			nameData = body.take(size - 1);
		} else if (type === K_WIN_ATTRIBUTES) {
			const defined = body.definedBits(numFiles);
			if (body.byte() !== 0) throw new Unreadable("External attributes are not read.");
			const list: (number | null)[] = [];
			for (const present of defined) {
				if (!present) {
					list.push(null);
					continue;
				}
				const low = body.byte() + body.byte() * 256 + body.byte() * 65536;
				list.push(low + body.byte() * 16777216);
			}
			attributes = list;
		}
	}
	if (!nameData) throw new Unreadable("The header has no names.");

	// Where each name starts, found without making a string of every one.
	const view = new DataView(nameData.buffer, nameData.byteOffset, nameData.byteLength);
	const starts: number[] = [];
	let at = 0;
	for (let i = 0; i < numFiles; i += 1) {
		starts.push(at);
		while (at + 1 < nameData.length && view.getUint16(at, true) !== 0) at += 2;
		at += 2;
		if (at > nameData.length + 1) throw new Unreadable("The names end too soon.");
	}
	const nameOf = (index: number): string => {
		const from = starts[index] ?? 0;
		let to = from;
		while (to + 1 < nameData.length && view.getUint16(to, true) !== 0) to += 2;
		return Buffer.from(nameData.subarray(from, to)).toString("utf16le");
	};

	const collector = new ListingCollector(maxRows);
	let streamIndex = 0;
	let emptyIndex = 0;
	for (let i = 0; i < numFiles; i += 1) {
		let size = 0;
		let isDirectory = false;
		if (emptyStream[i]) {
			isDirectory = !(emptyFile[emptyIndex] ?? false);
			emptyIndex += 1;
		} else {
			size = info.streamSizes[streamIndex] ?? 0;
			streamIndex += 1;
		}
		const attribute = attributes?.[i] ?? null;
		if (attribute !== null) {
			if (attribute & 0x10) isDirectory = true;
			// A Unix mode rides in the top half when bit 15 says so.
			if (attribute & 0x8000 && ((attribute >>> 16) & 0o170000) === 0o040000) isDirectory = true;
		}
		if (!isDirectory && collector.entries.length < maxRows) collector.add(nameOf(i), size);
		else if (!isDirectory) collector.add("", size);
	}
	return collector.done();
}

function readHeader(r: Reader, maxRows: number): ArchiveListing {
	let info: StreamsInfo = { packPos: 0, packSizes: [], folders: [], streamsPerFolder: [], streamSizes: [] };
	let listing: ArchiveListing | null = null;
	for (;;) {
		const type = r.byte();
		if (type === K_END) break;
		if (type === K_ARCHIVE_PROPERTIES) {
			for (;;) {
				const property = r.byte();
				if (property === K_END) break;
				r.skip(r.number());
			}
		} else if (type === K_ADDITIONAL_STREAMS) {
			readStreamsInfo(r);
		} else if (type === K_MAIN_STREAMS) {
			info = readStreamsInfo(r);
		} else if (type === K_FILES_INFO) {
			listing = readFilesInfo(r, info, maxRows);
		} else {
			throw new Unreadable("Unknown header section.");
		}
	}
	// An archive of nothing has a header and no file section.
	return listing ?? new ListingCollector(maxRows).done();
}

export function is7zBytes(bytes: Uint8Array): boolean {
	return bytes.length >= SIGNATURE_HEADER && SIGNATURE.every((byte, i) => bytes[i] === byte);
}

/** What a 7-Zip archive holds, or null when it cannot be read. */
export function list7z(bytes: Uint8Array, maxRows: number): ArchiveListing | null {
	if (!is7zBytes(bytes)) return null;
	try {
		const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
		const offset = view.getUint32(12, true) + view.getUint32(16, true) * 2 ** 32;
		const size = view.getUint32(20, true) + view.getUint32(24, true) * 2 ** 32;
		if (size === 0) return new ListingCollector(maxRows).done();
		const start = SIGNATURE_HEADER + offset;
		if (!Number.isSafeInteger(start) || start + size > bytes.length || size > MAX_HEADER_BYTES) return null;
		let header = bytes.subarray(start, start + size);
		for (let wraps = 0; wraps <= MAX_WRAPS; wraps += 1) {
			const r = new Reader(header);
			const type = r.byte();
			if (type === K_HEADER) return readHeader(r, maxRows);
			if (type !== K_ENCODED_HEADER) return null;
			header = decodeHeader(bytes, readStreamsInfo(r));
		}
		return null;
	} catch (error) {
		if (error instanceof Locked) return lockedListing();
		return null;
	}
}
