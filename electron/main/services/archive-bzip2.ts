/**
 * bzip2, listed without unpacking anything to disk. A `.tar.bz2` is decoded
 * as a stream and only as far as its tar headers need (`archive-stream.ts`),
 * under a ceiling. A plain `.bz2` holds one file, and bzip2 does not state its
 * size, so the row's size is what the decoder counted, up to the same ceiling.
 *
 * Runs in the file worker. No Electron import.
 */
import { listSingleFrom, listTarFrom, MAX_DECODED_BYTES } from "./archive-stream";
import type { ArchiveListing } from "./archive-listing";
import { decodeBzip2, isBzip2Bytes } from "./bzip2-decode";

/** True for the names that say a bzip2 holds a tar. */
export function isTarBzip2Name(fileName: string): boolean {
	return /\.(tar\.bz2|tbz2|tbz)$/i.test(fileName);
}

/** A `.tar.bz2`. Null when it is not bzip2, or not a tar inside. */
export function listTarBzip2(bytes: Uint8Array, maxRows: number, ceiling = MAX_DECODED_BYTES): ArchiveListing | null {
	if (!isBzip2Bytes(bytes)) return null;
	return listTarFrom((sink) => decodeBzip2(bytes, sink), maxRows, ceiling);
}

/** A bzip2 of one file: one row, named from the archive's own name. Null when nothing could be read. */
export function listPlainBzip2(bytes: Uint8Array, fileName: string, ceiling = MAX_DECODED_BYTES): ArchiveListing | null {
	if (!isBzip2Bytes(bytes)) return null;
	const stem = fileName.replace(/\.bz2$/i, "");
	return listSingleFrom((sink) => decodeBzip2(bytes, sink), stem || "File", ceiling);
}
