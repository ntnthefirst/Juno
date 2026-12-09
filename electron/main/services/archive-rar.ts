/**
 * RAR 5 and RAR 4 (1.5 to 4.x), listed by walking the block headers. File
 * data is jumped over by the packed size each header states and nothing is
 * decompressed, so the names and unpacked sizes are exactly what the archive
 * says. An archive whose headers are encrypted names nothing, and says so.
 * A solid archive lists the same way, and a multi-volume one lists what this
 * volume names.
 *
 * No Electron import.
 */
import { ListingCollector, lockedListing, type ArchiveListing } from "./archive-listing";

const RAR5_SIGNATURE = [0x52, 0x61, 0x72, 0x21, 0x1a, 0x07, 0x01, 0x00];
const RAR4_SIGNATURE = [0x52, 0x61, 0x72, 0x21, 0x1a, 0x07, 0x00];

/** The longest header either format may carry, so a stray length cannot swallow the file. */
const MAX_HEADER_BYTES = 2 * 1024 * 1024;

function startsWith(bytes: Uint8Array, signature: number[]): boolean {
	return bytes.length >= signature.length && signature.every((byte, i) => bytes[i] === byte);
}

export function isRarBytes(bytes: Uint8Array): boolean {
	return startsWith(bytes, RAR5_SIGNATURE) || startsWith(bytes, RAR4_SIGNATURE);
}

function decodeName(raw: Uint8Array): string {
	try {
		return new TextDecoder("utf-8", { fatal: true }).decode(raw);
	} catch {
		return Buffer.from(raw).toString("latin1");
	}
}

/* ---------------------------------------------------------------- RAR 5 */

/** A variable length integer: seven bits a byte, low bytes first. Null when it runs off the end or past ten bytes. */
function vint(bytes: Uint8Array, at: number): { value: number; next: number } | null {
	let value = 0;
	let scale = 1;
	for (let i = 0; i < 10; i += 1) {
		const byte = bytes[at + i];
		if (byte === undefined) return null;
		value += (byte & 0x7f) * scale;
		scale *= 128;
		if (!(byte & 0x80)) return { value: Math.min(value, Number.MAX_SAFE_INTEGER), next: at + i + 1 };
	}
	return null;
}

function listRar5(bytes: Uint8Array, maxRows: number): ArchiveListing {
	const collector = new ListingCollector(maxRows);
	let pos = RAR5_SIGNATURE.length;
	while (pos + 4 < bytes.length) {
		// Four bytes of CRC, then the size of the rest of the header.
		const sizeAt = vint(bytes, pos + 4);
		if (!sizeAt || sizeAt.value === 0 || sizeAt.value > MAX_HEADER_BYTES) break;
		const headerStart = sizeAt.next;
		const headerEnd = headerStart + sizeAt.value;
		if (headerEnd > bytes.length) break;
		const type = vint(bytes, headerStart);
		const flags = type ? vint(bytes, type.next) : null;
		if (!type || !flags) break;
		let cursor = flags.next;
		if (flags.value & 0x01) {
			const extra = vint(bytes, cursor);
			if (!extra) break;
			cursor = extra.next;
		}
		let dataSize = 0;
		if (flags.value & 0x02) {
			const data = vint(bytes, cursor);
			if (!data) break;
			dataSize = data.value;
			cursor = data.next;
		}
		if (type.value === 4) return lockedListing();
		if (type.value === 5) break;
		if (type.value === 2) {
			const fileFlags = vint(bytes, cursor);
			const size = fileFlags ? vint(bytes, fileFlags.next) : null;
			const attributes = size ? vint(bytes, size.next) : null;
			if (!fileFlags || !size || !attributes) break;
			cursor = attributes.next;
			if (fileFlags.value & 0x02) cursor += 4;
			if (fileFlags.value & 0x04) cursor += 4;
			const compression = vint(bytes, cursor);
			const host = compression ? vint(bytes, compression.next) : null;
			const nameLength = host ? vint(bytes, host.next) : null;
			if (!nameLength || nameLength.value > headerEnd - nameLength.next || nameLength.next + nameLength.value > headerEnd) break;
			const name = decodeName(bytes.subarray(nameLength.next, nameLength.next + nameLength.value));
			const isDirectory = (fileFlags.value & 0x01) !== 0;
			// A file that began in the volume before this one is listed there, not twice.
			const continued = (flags.value & 0x08) !== 0;
			if (!isDirectory && !continued) collector.add(name, size.value);
		}
		const next = headerEnd + dataSize;
		if (next <= pos) break;
		pos = next;
	}
	return collector.done();
}

/* ---------------------------------------------------------------- RAR 4 */

/** RAR's own encoding of a Unicode name: the plain name, a NUL, then edits to it. */
function decodeRar4Unicode(standard: Uint8Array, encoded: Uint8Array): string {
	const out: number[] = [];
	let at = 0;
	const high = (encoded[at++] ?? 0) << 8;
	let flags = 0;
	let flagBits = 0;
	while (at < encoded.length && out.length < 4096) {
		if (flagBits === 0) {
			flags = encoded[at++] ?? 0;
			flagBits = 8;
			continue;
		}
		const mode = flags >> 6;
		if (mode === 0) {
			out.push(encoded[at++] ?? 0);
		} else if (mode === 1) {
			out.push((encoded[at++] ?? 0) + high);
		} else if (mode === 2) {
			out.push((encoded[at] ?? 0) + ((encoded[at + 1] ?? 0) << 8));
			at += 2;
		} else {
			let length = encoded[at++] ?? 0;
			if (length & 0x80) {
				const correction = encoded[at++] ?? 0;
				length = (length & 0x7f) + 2;
				while (length > 0 && out.length < standard.length) {
					out.push((((standard[out.length] ?? 0) + correction) & 0xff) + high);
					length -= 1;
				}
			} else {
				length += 2;
				while (length > 0 && out.length < standard.length) {
					out.push(standard[out.length] ?? 0);
					length -= 1;
				}
			}
		}
		flags = (flags << 2) & 0xff;
		flagBits -= 2;
	}
	return String.fromCharCode(...out);
}

function rar4Name(raw: Uint8Array, unicode: boolean): string {
	const nul = raw.indexOf(0);
	if (unicode && nul >= 0) return decodeRar4Unicode(raw.subarray(0, nul), raw.subarray(nul + 1));
	return decodeName(nul >= 0 ? raw.subarray(0, nul) : raw);
}

function listRar4(bytes: Uint8Array, maxRows: number): ArchiveListing {
	const collector = new ListingCollector(maxRows);
	const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
	let pos = RAR4_SIGNATURE.length;
	while (pos + 7 <= bytes.length) {
		const type = view.getUint8(pos + 2);
		const flags = view.getUint16(pos + 3, true);
		const headerSize = view.getUint16(pos + 5, true);
		if (headerSize < 7 || headerSize > MAX_HEADER_BYTES || pos + headerSize > bytes.length) break;
		let blockSize = headerSize;
		if (type === 0x73 && flags & 0x0080) return lockedListing();
		if (type === 0x7b) break;
		if (type === 0x74) {
			if (headerSize < 32) break;
			let packed = view.getUint32(pos + 7, true);
			let unpacked = view.getUint32(pos + 11, true);
			const nameLength = view.getUint16(pos + 26, true);
			let nameAt = pos + 32;
			if (flags & 0x0100) {
				if (headerSize < 40) break;
				packed += view.getUint32(pos + 32, true) * 2 ** 32;
				unpacked += view.getUint32(pos + 36, true) * 2 ** 32;
				nameAt = pos + 40;
			}
			if (nameAt + nameLength > pos + headerSize) break;
			const isDirectory = (flags & 0xe0) === 0xe0;
			const continued = (flags & 0x01) !== 0;
			if (!isDirectory && !continued) {
				const name = rar4Name(bytes.subarray(nameAt, nameAt + nameLength), (flags & 0x0200) !== 0).replace(/\\/g, "/");
				collector.add(name, Math.min(unpacked, Number.MAX_SAFE_INTEGER));
			}
			blockSize += packed;
		} else if (flags & 0x8000) {
			// Any other block with data after it says how long that data is.
			if (headerSize < 11) break;
			blockSize += view.getUint32(pos + 7, true);
		}
		pos += blockSize;
	}
	return collector.done();
}

/** What a RAR archive holds, or null when the bytes are not one. */
export function listRar(bytes: Uint8Array, maxRows: number): ArchiveListing | null {
	if (startsWith(bytes, RAR5_SIGNATURE)) return listRar5(bytes, maxRows);
	if (startsWith(bytes, RAR4_SIGNATURE)) return listRar4(bytes, maxRows);
	return null;
}
