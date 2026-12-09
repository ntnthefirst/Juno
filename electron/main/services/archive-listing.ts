/**
 * What every archive reader hands back: the first names and sizes it met, and
 * the real count. Pure and Electron-free. Nothing is extracted; a reader only
 * walks the headers its format keeps.
 */

export interface ArchiveEntry {
	name: string;
	/** The size the entry says it has once unpacked, in bytes. */
	size: number;
}

export interface ArchiveListing {
	/** The first files met, no more than the limit the reader was given. */
	entries: ArchiveEntry[];
	/** How many files there are in all, or how many were counted before the reader stopped. */
	total: number;
	/** True when the reader stopped early, so `total` is a lower bound. */
	partial: boolean;
	/** True when the names are encrypted and nothing could be listed. */
	locked: boolean;
}

const LONGEST_NAME = 512;

/** A name as it is drawn: control characters turned into spaces, a runaway name cut. */
export function cleanName(raw: string): string {
	let text = "";
	for (const character of raw) {
		const code = character.codePointAt(0) ?? 0;
		text += code < 0x20 || code === 0x7f ? " " : character;
	}
	text = text.trim();
	return text.length > LONGEST_NAME ? `${text.slice(0, LONGEST_NAME)}...` : text;
}

/** Keeps the first `limit` files and counts the rest. */
export class ListingCollector {
	readonly entries: ArchiveEntry[] = [];
	total = 0;
	private readonly limit: number;

	constructor(limit: number) {
		this.limit = limit;
	}

	add(name: string, size: number): void {
		this.total += 1;
		if (this.entries.length < this.limit) this.entries.push({ name: cleanName(name), size });
	}

	done(partial = false): ArchiveListing {
		return { entries: this.entries, total: this.total, partial, locked: false };
	}
}

export function lockedListing(): ArchiveListing {
	return { entries: [], total: 0, partial: false, locked: true };
}
