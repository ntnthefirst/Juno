/**
 * Bytes for the picture-format tests: small TIFF, PSD, HEIC and JPEG-header
 * files built by hand, and the encoders (PackBits, LZW) their decoders are checked
 * against. Test support only.
 */
import { deflateSync } from "node:zlib";

export function packBits(data: Uint8Array): Uint8Array {
	const out: number[] = [];
	let i = 0;
	while (i < data.length) {
		let run = 1;
		while (i + run < data.length && data[i + run] === data[i] && run < 128) run += 1;
		if (run >= 2) {
			out.push(257 - run, data[i]!);
			i += run;
		} else {
			let literal = 1;
			while (i + literal < data.length && literal < 128 && data[i + literal] !== data[i + literal + 1]) literal += 1;
			out.push(literal - 1, ...data.subarray(i, i + literal));
			i += literal;
		}
	}
	return new Uint8Array(out);
}

/** TIFF's LZW: most significant bit first, a clear code first, codes widening one early. */
export function lzwEncode(data: Uint8Array): Uint8Array {
	const out: number[] = [];
	let buffer = 0;
	let bits = 0;
	let size = 9;
	const write = (code: number) => {
		buffer = (buffer << size) | code;
		bits += size;
		while (bits >= 8) {
			bits -= 8;
			out.push((buffer >> bits) & 0xff);
		}
		buffer &= (1 << bits) - 1;
	};
	let table = new Map<string, number>();
	let next = 258;
	write(256);
	let current = "";
	for (const byte of data) {
		const extended = current + String.fromCharCode(byte);
		if (extended.length === 1 || table.has(extended)) {
			current = extended;
			continue;
		}
		write(current.length === 1 ? current.charCodeAt(0) : table.get(current)!);
		table.set(extended, next);
		next += 1;
		if (next + 1 > 1 << size && size < 12) size += 1;
		if (next >= 4093) {
			write(256);
			table = new Map();
			next = 258;
			size = 9;
		}
		current = String.fromCharCode(byte);
	}
	if (current) write(current.length === 1 ? current.charCodeAt(0) : table.get(current)!);
	write(257);
	if (bits > 0) out.push((buffer << (8 - bits)) & 0xff);
	return new Uint8Array(out);
}

export interface TiffOptions {
	width: number;
	height: number;
	/** 0 white is zero, 1 black is zero, 2 RGB, 3 palette. */
	photometric: number;
	samples: number;
	/** The raw pixel bytes, row after row. */
	pixels: Uint8Array;
	compression?: 1 | 5 | 8 | 32773;
	predictor?: 1 | 2;
	rowsPerStrip?: number;
	little?: boolean;
	palette?: number[];
	/** Extra entries, as [tag, type, values]. */
	extra?: [number, number, number[]][];
	/** Replaces the strip offsets and byte counts, for a file that lies about them. */
	strips?: { offset: number; length: number }[];
}

/** A one-IFD TIFF. */
export function buildTiff(options: TiffOptions): Uint8Array {
	const little = options.little ?? true;
	const { width, height, samples } = options;
	const rowBytes = width * samples;
	const rowsPerStrip = options.rowsPerStrip ?? height;
	let pixels = options.pixels;
	if (options.predictor === 2) {
		pixels = new Uint8Array(pixels);
		for (let y = 0; y < height; y += 1) {
			for (let x = rowBytes - 1; x >= samples; x -= 1) {
				pixels[y * rowBytes + x] = (pixels[y * rowBytes + x]! - pixels[y * rowBytes + x - samples]!) & 0xff;
			}
		}
	}
	const compression = options.compression ?? 1;
	const strips: Uint8Array[] = [];
	for (let row = 0; row < height; row += rowsPerStrip) {
		const part = pixels.subarray(row * rowBytes, Math.min(height, row + rowsPerStrip) * rowBytes);
		strips.push(
			compression === 1 ? part : compression === 5 ? lzwEncode(part) : compression === 8 ? new Uint8Array(deflateSync(part)) : packBits(part),
		);
	}

	const entries: [number, number, number[]][] = [
		[256, 4, [width]],
		[257, 4, [height]],
		[258, 3, new Array<number>(samples).fill(8)],
		[259, 3, [compression]],
		[262, 3, [options.photometric]],
		[273, 4, options.strips ? options.strips.map((s) => s.offset) : strips.map(() => 0)],
		[277, 3, [samples]],
		[278, 4, [rowsPerStrip]],
		[279, 4, options.strips ? options.strips.map((s) => s.length) : strips.map((strip) => strip.length)],
	];
	if (options.predictor === 2) entries.push([317, 3, [2]]);
	if (options.palette) entries.push([320, 3, options.palette]);
	entries.push(...(options.extra ?? []));
	entries.sort((a, b) => a[0] - b[0]);

	const typeSize = (type: number) => (type === 3 ? 2 : type === 4 ? 4 : 1);
	const external = (entry: [number, number, number[]]) => (entry[2].length * typeSize(entry[1]) > 4 ? entry[2].length * typeSize(entry[1]) : 0);
	let cursor = 8 + 2 + entries.length * 12 + 4;
	const slots = new Map<number, number>();
	for (const entry of entries) {
		const size = external(entry);
		if (size > 0) {
			slots.set(entry[0], cursor);
			cursor += size + (size % 2);
		}
	}
	const stripStart = cursor;
	if (!options.strips) {
		let at = stripStart;
		const entry = entries.find((e) => e[0] === 273)!;
		strips.forEach((strip, index) => {
			entry[2][index] = at;
			at += strip.length;
		});
	}

	const out = new Uint8Array(stripStart + strips.reduce((sum, strip) => sum + strip.length, 0));
	const view = new DataView(out.buffer);
	out[0] = out[1] = little ? 0x49 : 0x4d;
	view.setUint16(2, 42, little);
	view.setUint32(4, 8, little);
	view.setUint16(8, entries.length, little);
	const put = (at: number, type: number, value: number) =>
		type === 3 ? view.setUint16(at, value, little) : type === 4 ? view.setUint32(at, value, little) : view.setUint8(at, value);
	for (const [index, [tag, type, values]] of entries.entries()) {
		const base = 10 + index * 12;
		view.setUint16(base, tag, little);
		view.setUint16(base + 2, type, little);
		view.setUint32(base + 4, values.length, little);
		const slot = slots.get(tag);
		if (slot !== undefined) view.setUint32(base + 8, slot, little);
		const target = slot ?? base + 8;
		values.forEach((value, i) => put(target + i * typeSize(type), type, value));
	}
	let at = stripStart;
	for (const strip of strips) {
		out.set(strip, at);
		at += strip.length;
	}
	return out;
}

/** The start of a JPEG: markers up to a frame header, enough to read its size. `marker` 0xc0 is baseline, 0xc3 lossless. */
export function jpegHead(width: number, height: number, marker = 0xc0): Uint8Array {
	return new Uint8Array([
		0xff, 0xd8,
		0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01, 0x01, 0x00, 0x00, 0x01, 0x00, 0x01, 0x00, 0x00,
		0xff, marker, 0x00, 0x0b, 0x08, height >> 8, height & 0xff, width >> 8, width & 0xff, 0x01, 0x01, 0x11, 0x00,
		0xff, 0xda, 0x00, 0x08, 0x01, 0x01, 0x00, 0x00, 0x3f, 0x00, 0x12, 0x34, 0xff, 0xd9,
	]);
}

/* ----------------------------------------------------------------- HEIC */

/**
 * One HEVC still of 64 by 48 pixels, the left half red and the right half
 * blue, and its decoder configuration. Encoded for these tests from a picture
 * of two filled rectangles with libx265, so it is no one's photograph.
 */
const HEVC_CONFIG = Buffer.from(
	"AAAAdWh2Y0MBAWAAAACQAAAAAAAe8AD8/fj4AAAPA6AAAQAYQAEMAf//AWAAAAMAkAAAAwAAAwAelZgJoQABAClCAQEBYAAAAwCQAAADAAADAB6gIIMWWVmuTK8BaAgAAAMACAAAAwDIQKIAAQAGRAHBc9CJ",
	"base64",
);
const HEVC_FRAME = Buffer.from("AAAAHigBrx2A8A4I/+OYP5S8LmphV/6mfjzMo/qeTA7bdw==", "base64");

export interface HeicItem {
	/** The size the container claims, 64 by 48 unless a test lies about it. */
	width?: number;
	height?: number;
	/** Quarter turns anticlockwise, as an `irot` box says them. */
	turns?: 1 | 2 | 3;
}

function box(type: string, ...parts: Uint8Array[]): Buffer {
	const body = Buffer.concat(parts);
	const head = Buffer.alloc(8);
	head.writeUInt32BE(body.length + 8, 0);
	head.write(type, 4, "latin1");
	return Buffer.concat([head, body]);
}

function fullBox(type: string, version: number, ...parts: Uint8Array[]): Buffer {
	return box(type, Buffer.from([version, 0, 0, 0]), ...parts);
}

function u16(value: number): Buffer {
	const out = Buffer.alloc(2);
	out.writeUInt16BE(value, 0);
	return out;
}

function u32(value: number): Buffer {
	const out = Buffer.alloc(4);
	out.writeUInt32BE(value, 0);
	return out;
}

/** A HEIC container around the still above, one item for each entry, the one at `primary` marked as the photo. */
export function buildHeic(items: HeicItem[] = [{}], primary = 0): Uint8Array {
	const ftyp = box("ftyp", Buffer.from("heic"), u32(0), Buffer.from("mif1heic"));
	const properties: Buffer[] = [HEVC_CONFIG];
	const associations = items.map((item) => {
		const own = [1];
		own.push(properties.push(fullBox("ispe", 0, u32(item.width ?? 64), u32(item.height ?? 48))));
		if (item.turns) own.push(properties.push(box("irot", Buffer.from([item.turns]))));
		return own;
	});
	const meta = (dataStart: number) =>
		fullBox(
			"meta",
			0,
			fullBox("hdlr", 0, u32(0), Buffer.from("pict"), Buffer.alloc(13)),
			fullBox("pitm", 0, u16(primary + 1)),
			fullBox(
				"iloc",
				0,
				Buffer.from([0x44, 0x00]),
				u16(items.length),
				...items.map((_, i) =>
					Buffer.concat([u16(i + 1), u16(0), u16(1), u32(dataStart + i * HEVC_FRAME.length), u32(HEVC_FRAME.length)]),
				),
			),
			fullBox(
				"iinf",
				0,
				u16(items.length),
				...items.map((_, i) => fullBox("infe", 2, u16(i + 1), u16(0), Buffer.from("hvc1\0"))),
			),
			box(
				"iprp",
				box("ipco", ...properties),
				fullBox(
					"ipma",
					0,
					u32(items.length),
					// The high bit says a reader must understand the property.
					...associations.map((own, i) => Buffer.concat([u16(i + 1), Buffer.from([own.length, ...own.map((p) => p | 0x80)])])),
				),
			),
		);
	const dataStart = ftyp.length + meta(0).length + 8;
	const file = Buffer.concat([ftyp, meta(dataStart), box("mdat", ...items.map(() => HEVC_FRAME))]);
	return new Uint8Array(file);
}
