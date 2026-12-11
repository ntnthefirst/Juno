/**
 * What `.tar.bz2` and `.tar.xz` share: a decoder that hands its output on in
 * pieces is run into the tar scanner, and a decoder that is only counted is
 * run into a counter. Both stop at a ceiling on the unpacked bytes and at a
 * time limit, so a decompression bomb costs a bounded amount of work and a
 * partial listing is said to be partial.
 *
 * Runs in the file worker. No Electron import.
 */
import { ListingCollector, type ArchiveListing } from "./archive-listing";
import { TarScanner } from "./archive-tar";

/**
 * The most a bzip2 or xz file is unpacked before the listing stops. Lower than
 * the GZip ceiling because these decoders are written in JavaScript, not native.
 */
export const MAX_DECODED_BYTES = 128 * 1024 * 1024;

/** The longest a listing may spend unpacking, so the worker's own time limit is never what ends it. */
const MAX_DECODE_MILLISECONDS = 12_000;

export type PieceDecoder = (sink: (piece: Uint8Array) => boolean) => boolean;

/** Runs `decode` into the tar scanner. Null when the bytes are not a tar. */
export function listTarFrom(decode: PieceDecoder, maxRows: number, ceiling = MAX_DECODED_BYTES): ArchiveListing | null {
	const collector = new ListingCollector(maxRows);
	const scanner = new TarScanner(collector);
	const started = Date.now();
	let counted = 0;
	let partial = false;
	try {
		decode((piece) => {
			counted += piece.length;
			scanner.push(piece);
			if (scanner.ended || scanner.invalid) return false;
			if (counted > ceiling || Date.now() - started > MAX_DECODE_MILLISECONDS) {
				partial = true;
				return false;
			}
			return true;
		});
	} catch {
		// A damaged or cut stream: what was read before it is still a fair listing.
		partial = true;
	}
	if (scanner.invalid || !scanner.seen) return null;
	return collector.done(partial);
}

/**
 * Runs `decode` into a counter and returns one row named `name`. The size is
 * what was counted, and a floor when the ceiling stopped it. Null when nothing
 * could be read.
 */
export function listSingleFrom(decode: PieceDecoder, name: string, ceiling = MAX_DECODED_BYTES): ArchiveListing | null {
	const collector = new ListingCollector(1);
	const started = Date.now();
	let counted = 0;
	let partial = false;
	try {
		decode((piece) => {
			counted += piece.length;
			if (counted > ceiling || Date.now() - started > MAX_DECODE_MILLISECONDS) {
				partial = true;
				return false;
			}
			return true;
		});
	} catch {
		if (counted === 0) return null;
		partial = true;
	}
	collector.add(name, counted);
	return collector.done(partial);
}
