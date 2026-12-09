/**
 * The picture a camera file carries of itself. A raw file (DNG, CR2, NEF,
 * ARW, ORF, RW2, CR3) is sensor data no ordinary program draws, but every
 * camera also stores a JPEG of what it saw, and that is what is shown: the
 * largest one the file has. Nothing is developed or decoded here; the bytes
 * of the JPEG are handed back to be drawn as a JPEG is.
 *
 * TIFF-based files are walked through their IFDs and SubIFDs, for the
 * JPEGInterchangeFormat pair, for strips stored as JPEG, and for Panasonic's
 * JpgFromRaw. A CR3 is an ISO base media file, searched through its boxes for
 * the preview and thumbnail it holds. A candidate counts only when it is a
 * JPEG a browser draws (baseline, extended or progressive, never the lossless
 * kind raw data is stored in) and its size can be read.
 *
 * No Electron import.
 */
import { openTiff } from "./tiff-read";

export interface JpegInfo {
	width: number;
	height: number;
}

/** The size of a JPEG a browser can draw, or null for anything else. Reads markers up to the frame header only. */
export function jpegInfo(bytes: Uint8Array): JpegInfo | null {
	if (bytes.length < 4 || bytes[0] !== 0xff || bytes[1] !== 0xd8 || bytes[2] !== 0xff) return null;
	let at = 2;
	while (at + 4 <= bytes.length) {
		if (bytes[at] !== 0xff) return null;
		const marker = bytes[at + 1]!;
		if (marker === 0xff) {
			at += 1;
			continue;
		}
		if (marker === 0xd8 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) {
			at += 2;
			continue;
		}
		if (marker === 0xd9 || marker === 0xda) return null;
		const length = (bytes[at + 2]! << 8) | bytes[at + 3]!;
		if (length < 2) return null;
		// Baseline, extended sequential and progressive. SOF3 is lossless, which is what raw data is.
		if (marker === 0xc0 || marker === 0xc1 || marker === 0xc2) {
			if (at + 9 > bytes.length) return null;
			const height = (bytes[at + 5]! << 8) | bytes[at + 6]!;
			const width = (bytes[at + 7]! << 8) | bytes[at + 8]!;
			return width > 0 && height > 0 ? { width, height } : null;
		}
		if (marker >= 0xc3 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) return null;
		at += 2 + length;
	}
	return null;
}

interface Candidate {
	start: number;
	length: number;
}

function offsetsAndLengths(offsets: number[] | null, lengths: number[] | null): Candidate[] {
	if (!offsets || !lengths) return [];
	return offsets.slice(0, lengths.length).map((start, index) => ({ start, length: lengths[index]! }));
}

function tiffCandidates(bytes: Uint8Array): Candidate[] {
	const file = openTiff(bytes);
	if (!file) return [];
	const found: Candidate[] = [];
	for (const tags of file.allIfds()) {
		// JPEGInterchangeFormat and its length.
		const start = file.number(tags.get(513));
		const length = file.number(tags.get(514));
		if (start !== null && length !== null) found.push({ start, length });
		// Strips that are JPEG (compression 6 or 7). A single strip is a whole JPEG.
		const compression = file.number(tags.get(259));
		if (compression === 6 || compression === 7) {
			found.push(...offsetsAndLengths(file.numbers(tags.get(273), 4), file.numbers(tags.get(279), 4)));
		}
		// Panasonic's JpgFromRaw: an undefined-type entry whose count is the JPEG's length.
		const jpgFromRaw = tags.get(0x2e);
		if (jpgFromRaw && jpgFromRaw.type === 7) found.push({ start: jpgFromRaw.at, length: jpgFromRaw.count });
	}
	return found;
}

/* ------------------------------------------------------------ CR3 / BMFF */

const MAX_BOX_DEPTH = 3;

function boxCandidates(bytes: Uint8Array, from: number, to: number, depth: number, found: Candidate[]): void {
	const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
	let at = from;
	while (at + 8 <= to) {
		let size = view.getUint32(at, false);
		const type = String.fromCharCode(bytes[at + 4]!, bytes[at + 5]!, bytes[at + 6]!, bytes[at + 7]!);
		let header = 8;
		if (size === 1) {
			if (at + 16 > to) return;
			size = Number(view.getBigUint64(at + 8, false));
			header = 16;
		} else if (size === 0) {
			size = to - at;
		}
		if (size < header || at + size > to) return;
		const inner = at + header;
		const end = at + size;
		if (type === "uuid") {
			// The 16-byte id first. Canon's preview and thumbnail sit in boxes inside these.
			const payload = inner + 16;
			if (payload < end) scanForJpeg(bytes, payload, end, found);
		} else if (type === "moov" && depth < MAX_BOX_DEPTH) {
			boxCandidates(bytes, inner, end, depth + 1, found);
		}
		at = end;
	}
}

/** Looks for the JPEG that follows a PRVW or THMB tag, which is where Canon puts them. */
function scanForJpeg(bytes: Uint8Array, from: number, to: number, found: Candidate[]): void {
	for (let at = from; at + 8 < to; at += 1) {
		const isTag =
			(bytes[at] === 0x50 && bytes[at + 1] === 0x52 && bytes[at + 2] === 0x56 && bytes[at + 3] === 0x57) ||
			(bytes[at] === 0x54 && bytes[at + 1] === 0x48 && bytes[at + 2] === 0x4d && bytes[at + 3] === 0x42);
		if (!isTag) continue;
		const limit = Math.min(to - 3, at + 4 + 48);
		for (let soi = at + 4; soi < limit; soi += 1) {
			if (bytes[soi] === 0xff && bytes[soi + 1] === 0xd8 && bytes[soi + 2] === 0xff) {
				found.push({ start: soi, length: to - soi });
				break;
			}
		}
	}
}

function isBmff(bytes: Uint8Array): boolean {
	return bytes.length > 12 && bytes[4] === 0x66 && bytes[5] === 0x74 && bytes[6] === 0x79 && bytes[7] === 0x70;
}

/**
 * The largest JPEG a camera file carries, as the bytes of that JPEG, or null
 * when the file is not a layout this reads or holds none a browser can draw.
 */
export function embeddedJpeg(bytes: Uint8Array): Uint8Array | null {
	try {
		const found: Candidate[] = [];
		if (isBmff(bytes)) boxCandidates(bytes, 0, bytes.length, 0, found);
		else found.push(...tiffCandidates(bytes));
		let best: { jpeg: Uint8Array; area: number } | null = null;
		for (const candidate of found) {
			if (candidate.start < 0 || candidate.length < 4 || candidate.start + candidate.length > bytes.length) continue;
			const jpeg = bytes.subarray(candidate.start, candidate.start + candidate.length);
			const info = jpegInfo(jpeg);
			if (!info) continue;
			const area = info.width * info.height;
			if (!best || area > best.area) best = { jpeg, area };
		}
		return best ? best.jpeg : null;
	} catch {
		return null;
	}
}
