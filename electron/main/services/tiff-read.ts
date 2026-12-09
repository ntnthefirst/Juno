/**
 * A TIFF reader for previews: the structure (`openTiff`, used by the camera
 * raw reader too) and a decoder for the baseline pictures a scanner or a
 * camera app writes (`decodeTiff`).
 *
 * The file is a stranger's, so every offset and count is checked against the
 * bytes before it is followed, a picture past the pixel limits is refused
 * before anything is allocated, and every decompressor is given the size it
 * must produce and stops there. Anything this does not read (tiles, 16-bit
 * samples, CMYK, a second plane, BigTIFF) answers null, and the caller falls
 * back to the thumbnail and the sentence.
 *
 * Supported: first page, 8-bit greyscale, palette, RGB and the same with an
 * extra sample taken as alpha, stored raw, with PackBits, LZW or Deflate,
 * with or without the horizontal predictor.
 *
 * No Electron import.
 */
import { inflateSync } from "node:zlib";
import { withinLimits } from "./png-write";

export interface TiffEntry {
	tag: number;
	type: number;
	count: number;
	/** Where the value is: inside the entry for a small one, elsewhere in the file for a larger one. */
	at: number;
}

const TYPE_SIZE: Record<number, number> = { 1: 1, 2: 1, 3: 2, 4: 4, 5: 8, 6: 1, 7: 1, 8: 2, 9: 4, 10: 8, 11: 4, 12: 8, 13: 4 };

/** The most values read from one entry, and the most IFDs followed. A real file has a few of each. */
const MAX_VALUES = 1 << 20;
const MAX_IFDS = 64;

export class TiffFile {
	readonly little: boolean;
	constructor(
		readonly bytes: Uint8Array,
		private readonly view: DataView,
		little: boolean,
	) {
		this.little = little;
	}

	u16(at: number): number {
		return this.view.getUint16(at, this.little);
	}

	u32(at: number): number {
		return this.view.getUint32(at, this.little);
	}

	/** The entries of the IFD at `offset`, and the offset of the next one, or null when it runs past the file. */
	readIfd(offset: number): { entries: Map<number, TiffEntry>; next: number } | null {
		if (offset < 8 || offset + 2 > this.bytes.length) return null;
		const count = this.u16(offset);
		if (offset + 2 + count * 12 + 4 > this.bytes.length) return null;
		const entries = new Map<number, TiffEntry>();
		for (let index = 0; index < count; index += 1) {
			const base = offset + 2 + index * 12;
			const type = this.u16(base + 2);
			const size = TYPE_SIZE[type];
			if (!size) continue;
			const valueCount = this.u32(base + 4);
			const total = size * valueCount;
			if (valueCount === 0 || total > this.bytes.length) continue;
			const at = total <= 4 ? base + 8 : this.u32(base + 8);
			if (at + total > this.bytes.length) continue;
			entries.set(this.u16(base), { tag: this.u16(base), type, count: valueCount, at });
		}
		return { entries, next: this.u32(offset + 2 + count * 12) };
	}

	/** The integers an entry holds (bytes, shorts, longs), at most `limit` of them. */
	numbers(entry: TiffEntry | undefined, limit = MAX_VALUES): number[] | null {
		if (!entry) return null;
		const count = Math.min(entry.count, limit);
		const out: number[] = new Array<number>(count);
		for (let i = 0; i < count; i += 1) {
			switch (entry.type) {
				case 1:
				case 7:
					out[i] = this.bytes[entry.at + i]!;
					break;
				case 3:
					out[i] = this.u16(entry.at + i * 2);
					break;
				case 4:
				case 13:
					out[i] = this.u32(entry.at + i * 4);
					break;
				default:
					return null;
			}
		}
		return out;
	}

	number(entry: TiffEntry | undefined): number | null {
		return this.numbers(entry, 1)?.[0] ?? null;
	}

	/** Every IFD in the chain from the first, and the ones its SubIFD entries point at. */
	allIfds(): Map<number, TiffEntry>[] {
		const found: Map<number, TiffEntry>[] = [];
		const seen = new Set<number>();
		const queue: number[] = [this.u32(4)];
		while (queue.length > 0 && found.length < MAX_IFDS) {
			const offset = queue.shift()!;
			if (offset === 0 || seen.has(offset)) continue;
			seen.add(offset);
			const ifd = this.readIfd(offset);
			if (!ifd) continue;
			found.push(ifd.entries);
			queue.push(ifd.next);
			for (const sub of this.numbers(ifd.entries.get(330), 16) ?? []) queue.push(sub);
		}
		return found;
	}
}

/** A TIFF, or one of the camera files built on it (Panasonic writes 0x55 where TIFF writes 42). Null for anything else. */
export function openTiff(bytes: Uint8Array): TiffFile | null {
	if (bytes.length < 16) return null;
	const little = bytes[0] === 0x49 && bytes[1] === 0x49;
	const big = bytes[0] === 0x4d && bytes[1] === 0x4d;
	if (!little && !big) return null;
	const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
	const magic = view.getUint16(2, little);
	if (magic !== 42 && magic !== 0x55 && magic !== 0x4f52) return null;
	return new TiffFile(bytes, view, little);
}

/* ------------------------------------------------------- decompressors */

/** PackBits, stopping at `expected` bytes. */
export function unpackBits(input: Uint8Array, expected: number): Uint8Array {
	const out = new Uint8Array(expected);
	let o = 0;
	let i = 0;
	while (i < input.length && o < expected) {
		const n = (input[i]! << 24) >> 24;
		i += 1;
		if (n >= 0) {
			const run = Math.min(n + 1, input.length - i, expected - o);
			out.set(input.subarray(i, i + run), o);
			o += run;
			i += n + 1;
		} else if (n !== -128) {
			if (i >= input.length) break;
			const run = Math.min(1 - n, expected - o);
			out.fill(input[i]!, o, o + run);
			o += run;
			i += 1;
		}
	}
	return out;
}

/** TIFF's LZW (most significant bit first, codes widen one early), stopping at `expected` bytes. */
export function unpackLzw(input: Uint8Array, expected: number): Uint8Array {
	const out = new Uint8Array(expected);
	const prefix = new Int32Array(4096);
	const suffix = new Uint8Array(4096);
	const first = new Uint8Array(4096);
	const length = new Uint32Array(4096);
	for (let c = 0; c < 256; c += 1) {
		prefix[c] = -1;
		suffix[c] = c;
		first[c] = c;
		length[c] = 1;
	}
	let o = 0;
	let at = 0;
	let buffer = 0;
	let bits = 0;
	let size = 9;
	let next = 258;
	let previous = -1;

	const read = (): number => {
		while (bits < size) {
			if (at >= input.length) return -1;
			buffer = ((buffer << 8) | input[at]!) & 0xffffff;
			at += 1;
			bits += 8;
		}
		bits -= size;
		const code = (buffer >> bits) & ((1 << size) - 1);
		buffer &= (1 << bits) - 1;
		return code;
	};
	const emit = (code: number): void => {
		const run = length[code]!;
		let c = code;
		for (let i = run - 1; i >= 0; i -= 1) {
			if (o + i < expected) out[o + i] = suffix[c]!;
			c = prefix[c]!;
		}
		o += run;
	};
	const add = (from: number, byte: number): void => {
		if (next >= 4096) return;
		prefix[next] = from;
		suffix[next] = byte;
		first[next] = first[from]!;
		length[next] = length[from]! + 1;
		next += 1;
		if (next + 1 >= 1 << size && size < 12) size += 1;
	};

	while (o < expected) {
		const code = read();
		if (code < 0 || code === 257) break;
		if (code === 256) {
			size = 9;
			next = 258;
			previous = -1;
			continue;
		}
		if (previous === -1) {
			if (code > 255) break;
			emit(code);
		} else if (code < next) {
			emit(code);
			add(previous, first[code]!);
		} else if (code === next && next < 4096) {
			add(previous, first[previous]!);
			emit(code);
		} else {
			break;
		}
		previous = code;
	}
	return out;
}

/* -------------------------------------------------------------- decode */

export interface DecodedPixels {
	width: number;
	height: number;
	/** width * height * 4 bytes of 8-bit RGBA. */
	rgba: Uint8Array;
}

/** The first page of a baseline TIFF as RGBA, or null when it is not one Juno reads. */
export function decodeTiff(bytes: Uint8Array): DecodedPixels | null {
	try {
		return decode(bytes);
	} catch {
		return null;
	}
}

function decode(bytes: Uint8Array): DecodedPixels | null {
	const file = openTiff(bytes);
	if (!file || file.u16(2) !== 42) return null;
	const ifd = file.readIfd(file.u32(4));
	if (!ifd) return null;
	const tags = ifd.entries;

	const width = file.number(tags.get(256));
	const height = file.number(tags.get(257));
	if (width === null || height === null || !withinLimits(width, height)) return null;
	const bits = file.numbers(tags.get(258), 8) ?? [1];
	const samples = file.number(tags.get(277)) ?? 1;
	const compression = file.number(tags.get(259)) ?? 1;
	const photometric = file.number(tags.get(262));
	const planar = file.number(tags.get(284)) ?? 1;
	const predictor = file.number(tags.get(317)) ?? 1;
	const sampleFormat = file.number(tags.get(339)) ?? 1;
	if (photometric === null || planar !== 1 || sampleFormat !== 1 || tags.has(322)) return null;
	if (!bits.every((b) => b === 8) || bits.length < Math.min(samples, 8)) return null;
	if (![1, 5, 8, 32773, 32946].includes(compression) || (predictor !== 1 && predictor !== 2)) return null;

	const colour = photometric === 2 ? 3 : photometric === 0 || photometric === 1 || photometric === 3 ? 1 : 0;
	if (colour === 0 || samples < colour || samples > colour + 1) return null;
	let palette: number[] | null = null;
	if (photometric === 3) {
		palette = file.numbers(tags.get(320), 768);
		if (!palette || palette.length < 768 || samples !== 1) return null;
	}

	const offsets = file.numbers(tags.get(273));
	const counts = file.numbers(tags.get(279));
	if (!offsets || !counts || offsets.length === 0 || offsets.length !== counts.length) return null;
	const rowsPerStrip = Math.min(file.number(tags.get(278)) ?? height, height);
	if (rowsPerStrip < 1 || offsets.length < Math.ceil(height / rowsPerStrip)) return null;

	const rowBytes = width * samples;
	const raw = new Uint8Array(rowBytes * height);
	let row = 0;
	for (let strip = 0; row < height; strip += 1) {
		const rows = Math.min(rowsPerStrip, height - row);
		const expected = rows * rowBytes;
		const start = offsets[strip]!;
		const size = counts[strip]!;
		if (start + size > bytes.length) return null;
		const stored = bytes.subarray(start, start + size);
		let data: Uint8Array;
		if (compression === 1) data = stored;
		else if (compression === 32773) data = unpackBits(stored, expected);
		else if (compression === 5) data = unpackLzw(stored, expected);
		else data = inflateSync(stored, { maxOutputLength: expected });
		if (data.length < expected) return null;
		raw.set(data.subarray(0, expected), row * rowBytes);
		row += rows;
	}

	if (predictor === 2) {
		for (let y = 0; y < height; y += 1) {
			const base = y * rowBytes;
			for (let x = samples; x < rowBytes; x += 1) raw[base + x] = (raw[base + x]! + raw[base + x - samples]!) & 0xff;
		}
	}

	const rgba = new Uint8Array(width * height * 4);
	const pixels = width * height;
	for (let p = 0; p < pixels; p += 1) {
		const from = p * samples;
		const to = p * 4;
		if (photometric === 2) {
			rgba[to] = raw[from]!;
			rgba[to + 1] = raw[from + 1]!;
			rgba[to + 2] = raw[from + 2]!;
			rgba[to + 3] = samples === 4 ? raw[from + 3]! : 255;
		} else if (photometric === 3) {
			const index = raw[from]!;
			rgba[to] = palette![index]! >> 8;
			rgba[to + 1] = palette![256 + index]! >> 8;
			rgba[to + 2] = palette![512 + index]! >> 8;
			rgba[to + 3] = 255;
		} else {
			const level = photometric === 0 ? 255 - raw[from]! : raw[from]!;
			rgba[to] = level;
			rgba[to + 1] = level;
			rgba[to + 2] = level;
			rgba[to + 3] = samples === 2 ? raw[from + 1]! : 255;
		}
	}
	return { width, height, rgba };
}
