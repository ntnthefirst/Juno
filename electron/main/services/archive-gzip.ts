/**
 * GZip, listed without unpacking anything to disk. A `.tgz` or `.tar.gz` is
 * inflated as a stream and only as far as its tar headers need: every chunk is
 * handed to the tar scanner and dropped, so memory stays at one chunk, and the
 * inflated bytes are counted against a ceiling. A plain `.gz` holds one file,
 * so its row comes from the gzip header and the size the trailer states.
 *
 * Runs in the file worker. No Electron import.
 */
import { Readable } from "node:stream";
import { createGunzip } from "node:zlib";
import { ListingCollector, type ArchiveListing } from "./archive-listing";
import { TarScanner } from "./archive-tar";

/** The most a `.tar.gz` is inflated before the listing stops and says it is partial. */
export const MAX_INFLATED_BYTES = 512 * 1024 * 1024;

export function isGzipBytes(bytes: Uint8Array): boolean {
	return bytes.length >= 18 && bytes[0] === 0x1f && bytes[1] === 0x8b && bytes[2] === 0x08;
}

/** True for the names that say a gzip holds a tar. */
export function isTarGzName(fileName: string): boolean {
	return /\.(tar\.gz|tgz|taz)$/i.test(fileName);
}

/** The name the gzip header records for the file it compressed, or null. */
function headerName(bytes: Uint8Array): string | null {
	const flags = bytes[3] ?? 0;
	let pos = 10;
	if (flags & 0x04) {
		if (pos + 2 > bytes.length) return null;
		pos += 2 + ((bytes[pos] ?? 0) | ((bytes[pos + 1] ?? 0) << 8));
	}
	if (!(flags & 0x08)) return null;
	let end = pos;
	while (end < bytes.length && bytes[end] !== 0) end += 1;
	if (end >= bytes.length || end === pos) return null;
	const raw = bytes.subarray(pos, end);
	try {
		return new TextDecoder("utf-8", { fatal: true }).decode(raw);
	} catch {
		return Buffer.from(raw).toString("latin1");
	}
}

/** A gzip of one file: one row, named from the header or from the file's own name, sized from the trailer. */
export function listPlainGzip(bytes: Uint8Array, fileName: string): ArchiveListing | null {
	if (!isGzipBytes(bytes)) return null;
	const named = headerName(bytes);
	const stem = fileName.replace(/\.gz$/i, "");
	const collector = new ListingCollector(1);
	// The trailer's size is the inflated length modulo 2^32, which is exact below 4 GB.
	const size = Buffer.from(bytes.subarray(bytes.length - 4)).readUInt32LE(0);
	collector.add(named ?? (stem || "File"), size);
	return collector.done();
}

/** A `.tar.gz`: inflated a chunk at a time into the tar scanner. Null when it is not gzip, or not a tar inside. */
export async function listTarGzip(bytes: Uint8Array, maxRows: number, ceiling = MAX_INFLATED_BYTES): Promise<ArchiveListing | null> {
	if (!isGzipBytes(bytes)) return null;
	const collector = new ListingCollector(maxRows);
	const scanner = new TarScanner(collector);
	const source = Readable.from([Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength)]);
	const inflated = source.pipe(createGunzip());
	let counted = 0;
	let partial = false;
	try {
		for await (const chunk of inflated as AsyncIterable<Buffer>) {
			counted += chunk.length;
			scanner.push(chunk);
			if (scanner.ended || scanner.invalid) break;
			if (counted > ceiling) {
				partial = true;
				break;
			}
		}
	} catch {
		// A damaged stream: what was read before it is still a fair listing.
		partial = true;
	} finally {
		source.destroy();
		inflated.destroy();
	}
	if (scanner.invalid || !scanner.seen) return null;
	return collector.done(partial);
}
