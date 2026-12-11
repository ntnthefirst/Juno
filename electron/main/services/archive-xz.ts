/**
 * xz, listed without unpacking anything to disk. A `.tar.xz` is decoded as a
 * stream and only as far as its tar headers need (`archive-stream.ts`), under
 * a ceiling. A plain `.xz` holds one file, and its index states the size, so
 * its row is made from the end of the file without inflating anything.
 *
 * Runs in the file worker. No Electron import.
 */
import { ListingCollector, type ArchiveListing } from "./archive-listing";
import { listTarFrom, MAX_DECODED_BYTES } from "./archive-stream";
import { decodeXz, isXzBytes, xzUnpackedSize } from "./xz-decode";

/** True for the names that say an xz holds a tar. */
export function isTarXzName(fileName: string): boolean {
	return /\.(tar\.xz|txz)$/i.test(fileName);
}

/** A `.tar.xz`. Null when it is not xz, or not a tar inside. */
export function listTarXz(bytes: Uint8Array, maxRows: number, ceiling = MAX_DECODED_BYTES): ArchiveListing | null {
	if (!isXzBytes(bytes)) return null;
	return listTarFrom((sink) => decodeXz(bytes, sink), maxRows, ceiling);
}

/** An xz of one file: one row, named from the archive's own name, sized from the index. Null when the index cannot be read. */
export function listPlainXz(bytes: Uint8Array, fileName: string): ArchiveListing | null {
	const size = xzUnpackedSize(bytes);
	if (size === null) return null;
	const collector = new ListingCollector(1);
	collector.add(fileName.replace(/\.xz$/i, "") || "File", size);
	return collector.done();
}
