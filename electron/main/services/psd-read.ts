/**
 * The flattened picture a Photoshop file keeps at its end, which is what
 * every program shows for a PSD without opening its layers. Read as raw or
 * RLE (PackBits) planes, 8 or 16 bits a channel, greyscale or RGB. Anything
 * else (CMYK, Lab, indexed, a PSB with its wider fields) answers through
 * `psdThumbnail`, the JPEG Photoshop saves among its image resources, when
 * the file has one.
 *
 * Extra channels are ignored, so a picture with a transparent background is
 * shown on its own colours rather than guessed at from a channel that may be
 * a saved selection.
 *
 * No Electron import.
 */
import { unpackBits, type DecodedPixels } from "./tiff-read";
import { jpegInfo } from "./raw-preview";
import { withinLimits } from "./png-write";

function header(bytes: Uint8Array): { view: DataView; channels: number; width: number; height: number; depth: number; mode: number } | null {
	if (bytes.length < 30 || bytes[0] !== 0x38 || bytes[1] !== 0x42 || bytes[2] !== 0x50 || bytes[3] !== 0x53) return null;
	const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
	// Version 1 only; a large document (version 2) has wider lengths.
	if (view.getUint16(4, false) !== 1) return null;
	return {
		view,
		channels: view.getUint16(12, false),
		height: view.getUint32(14, false),
		width: view.getUint32(18, false),
		depth: view.getUint16(22, false),
		mode: view.getUint16(24, false),
	};
}

/** The merged picture as RGBA, or null when it is a kind this does not read. */
export function decodePsd(bytes: Uint8Array): DecodedPixels | null {
	try {
		return decode(bytes);
	} catch {
		return null;
	}
}

function decode(bytes: Uint8Array): DecodedPixels | null {
	const head = header(bytes);
	if (!head) return null;
	const { view, channels, width, height, depth, mode } = head;
	if ((mode !== 1 && mode !== 3) || (depth !== 8 && depth !== 16) || !withinLimits(width, height)) return null;
	const used = mode === 3 ? 3 : 1;
	if (channels < used) return null;

	let at = 26;
	for (let section = 0; section < 3; section += 1) {
		if (at + 4 > bytes.length) return null;
		at += 4 + view.getUint32(at, false);
	}
	if (at + 2 > bytes.length) return null;
	const compression = view.getUint16(at, false);
	at += 2;

	const sample = depth / 8;
	const rowBytes = width * sample;
	const planes: Uint8Array[] = [];
	if (compression === 0) {
		for (let c = 0; c < used; c += 1) {
			const start = at + c * rowBytes * height;
			if (start + rowBytes * height > bytes.length) return null;
			planes.push(bytes.subarray(start, start + rowBytes * height));
		}
	} else if (compression === 1) {
		// A byte count per row of every channel, then the rows themselves, channel after channel.
		const table = at;
		let data = table + channels * height * 2;
		if (data > bytes.length) return null;
		for (let c = 0; c < channels; c += 1) {
			const plane = c < used ? new Uint8Array(rowBytes * height) : null;
			for (let y = 0; y < height; y += 1) {
				const size = view.getUint16(table + (c * height + y) * 2, false);
				if (data + size > bytes.length) return null;
				if (plane) plane.set(unpackBits(bytes.subarray(data, data + size), rowBytes), y * rowBytes);
				data += size;
			}
			if (plane) planes.push(plane);
		}
	} else {
		return null;
	}

	const rgba = new Uint8Array(width * height * 4);
	const pixels = width * height;
	for (let p = 0; p < pixels; p += 1) {
		// A 16-bit sample is big-endian, so its first byte is the one that matters.
		const from = p * sample;
		const to = p * 4;
		if (mode === 3) {
			rgba[to] = planes[0]![from]!;
			rgba[to + 1] = planes[1]![from]!;
			rgba[to + 2] = planes[2]![from]!;
		} else {
			const level = planes[0]![from]!;
			rgba[to] = level;
			rgba[to + 1] = level;
			rgba[to + 2] = level;
		}
		rgba[to + 3] = 255;
	}
	return { width, height, rgba };
}

/** The JPEG thumbnail among the image resources (id 1036), or null. */
export function psdThumbnail(bytes: Uint8Array): Uint8Array | null {
	try {
		const head = header(bytes);
		if (!head) return null;
		const { view } = head;
		let at = 26;
		if (at + 4 > bytes.length) return null;
		at += 4 + view.getUint32(at, false);
		if (at + 4 > bytes.length) return null;
		const length = view.getUint32(at, false);
		at += 4;
		const end = Math.min(at + length, bytes.length);
		while (at + 12 <= end) {
			if (bytes[at] !== 0x38 || bytes[at + 1] !== 0x42 || bytes[at + 2] !== 0x49 || bytes[at + 3] !== 0x4d) return null;
			const id = view.getUint16(at + 4, false);
			const nameLength = bytes[at + 6]!;
			// A Pascal string padded so its length byte and text make an even count.
			const nameEnd = at + 6 + 1 + nameLength + ((nameLength + 1) % 2);
			if (nameEnd + 4 > end) return null;
			const size = view.getUint32(nameEnd, false);
			const data = nameEnd + 4;
			if (data + size > end) return null;
			if (id === 1036 && size > 28) {
				const jpeg = bytes.subarray(data + 28, data + size);
				return jpegInfo(jpeg) ? jpeg : null;
			}
			at = data + size + (size % 2);
		}
		return null;
	} catch {
		return null;
	}
}
