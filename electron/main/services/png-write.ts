/**
 * A PNG writer for the pictures Juno decodes itself (TIFF, PSD): one IDAT
 * chunk of unfiltered rows. Small on purpose, so a picture format needs a
 * decoder and not a second library to write what it decoded.
 *
 * No Electron import.
 */
import { deflateSync } from "node:zlib";

/** A picture past this many pixels is never decoded. */
export const MAX_PIXELS = 100_000_000;
/** The decoded RGBA of a picture may not pass this many bytes. */
export const MAX_RGBA_BYTES = 400 * 1024 * 1024;

/** Whether a picture of this size is within what Juno decodes. */
export function withinLimits(width: number, height: number): boolean {
	if (!Number.isInteger(width) || !Number.isInteger(height) || width < 1 || height < 1) return false;
	return width * height <= MAX_PIXELS && width * height * 4 <= MAX_RGBA_BYTES;
}

let table: Uint32Array | null = null;

function crc32(chunkBytes: Uint8Array): number {
	if (!table) {
		table = new Uint32Array(256);
		for (let n = 0; n < 256; n += 1) {
			let c = n;
			for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
			table[n] = c >>> 0;
		}
	}
	let crc = 0xffffffff;
	for (let i = 0; i < chunkBytes.length; i += 1) crc = table[(crc ^ chunkBytes[i]!) & 0xff]! ^ (crc >>> 8);
	return (crc ^ 0xffffffff) >>> 0;
}

function chunk(type: string, data: Uint8Array): Buffer {
	const out = Buffer.alloc(12 + data.length);
	out.writeUInt32BE(data.length, 0);
	out.write(type, 4, "latin1");
	out.set(data, 8);
	out.writeUInt32BE(crc32(out.subarray(4, 8 + data.length)), 8 + data.length);
	return out;
}

/** An 8-bit RGBA picture as PNG bytes. `rgba` holds width * height * 4 bytes. */
export function encodePng(width: number, height: number, rgba: Uint8Array): Buffer {
	if (!withinLimits(width, height) || rgba.length !== width * height * 4) {
		throw new Error("This picture is not a size Juno writes.");
	}
	const stride = width * 4;
	const rows = Buffer.alloc((stride + 1) * height);
	for (let y = 0; y < height; y += 1) {
		// Filter type 0 (none) leads each row.
		rows.set(rgba.subarray(y * stride, (y + 1) * stride), y * (stride + 1) + 1);
	}
	const header = Buffer.alloc(13);
	header.writeUInt32BE(width, 0);
	header.writeUInt32BE(height, 4);
	header[8] = 8; // bit depth
	header[9] = 6; // RGBA
	return Buffer.concat([
		Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
		chunk("IHDR", header),
		chunk("IDAT", deflateSync(rows, { level: 6 })),
		chunk("IEND", new Uint8Array(0)),
	]);
}
