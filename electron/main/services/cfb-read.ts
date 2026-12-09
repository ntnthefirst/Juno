/**
 * A reader for compound files (the OLE2 container of an older Excel
 * workbook and of an Outlook message): the header, the FAT, the mini FAT,
 * the directory, and a stream by its path.
 *
 * The bytes came from a stranger, so every chain of sectors is followed with a
 * count that can never pass the number of sectors the file has (a chain that
 * loops ends there), every sector number is checked against the file's
 * length, and a stream is never larger than what the file can hold.
 *
 * No Electron import, so every rule here is covered by a test.
 */

const SIGNATURE = [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1];
const END_OF_CHAIN = 0xfffffffe;
const FREE = 0xffffffff;
const MAX_REGULAR = 0xfffffffa;
const HEADER_DIFAT = 109;
const ENTRY_SIZE = 128;
/** A directory this long is not a message or a workbook. */
const MAX_ENTRIES = 100_000;

export class CompoundFileError extends Error {
	override name = "CompoundFileError";
}

export function isCompoundBytes(bytes: Uint8Array): boolean {
	return bytes.length >= 512 && SIGNATURE.every((value, index) => bytes[index] === value);
}

export interface CompoundEntry {
	/** Names from the root down, joined with "/". */
	path: string;
	kind: "storage" | "stream";
	size: number;
}

export interface CompoundFile {
	entries: CompoundEntry[];
	/** A stream's bytes, or null when no stream has that path. Paths compare without regard to case. */
	read(path: string): Uint8Array | null;
	/** The names of what a storage holds, directly (no deeper). "" is the root. */
	children(path: string): CompoundEntry[];
}

interface RawEntry {
	name: string;
	type: number;
	left: number;
	right: number;
	child: number;
	start: number;
	size: number;
}

function fail(message: string): never {
	throw new CompoundFileError(message);
}

export function readCompound(bytes: Uint8Array): CompoundFile {
	if (!isCompoundBytes(bytes)) fail("This is not a compound file.");
	const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
	const major = view.getUint16(26, true);
	if (view.getUint16(28, true) !== 0xfffe) fail("This compound file has an unknown byte order.");
	const sectorShift = view.getUint16(30, true);
	const miniShift = view.getUint16(32, true);
	if ((major !== 3 || sectorShift !== 9) && (major !== 4 || sectorShift !== 12)) fail("This compound file has an unknown version.");
	if (miniShift !== 6) fail("This compound file has an unknown mini sector size.");
	const sectorSize = 1 << sectorShift;
	const miniSize = 1 << miniShift;
	const sectorCount = Math.floor((bytes.length - 512) / sectorSize) + 1;
	const fatSectorCount = view.getUint32(44, true);
	const firstDirectory = view.getUint32(48, true);
	const miniCutoff = view.getUint32(56, true);
	const firstMiniFat = view.getUint32(60, true);
	const miniFatSectorCount = view.getUint32(64, true);
	let difatSector = view.getUint32(68, true);
	const difatSectorCount = view.getUint32(72, true);
	if (fatSectorCount > sectorCount || miniFatSectorCount > sectorCount || difatSectorCount > sectorCount) {
		fail("This compound file says it has more sectors than it holds.");
	}

	function sectorAt(id: number): number {
		if (id >= sectorCount) fail("This compound file points past its own end.");
		return (id + 1) * sectorSize;
	}

	// The sectors of the FAT: 109 in the header, then those the DIFAT chain lists.
	const fatSectors: number[] = [];
	for (let index = 0; index < HEADER_DIFAT && fatSectors.length < fatSectorCount; index += 1) {
		const id = view.getUint32(76 + index * 4, true);
		if (id >= MAX_REGULAR) continue;
		fatSectors.push(id);
	}
	const perDifat = sectorSize / 4 - 1;
	for (let step = 0; step < difatSectorCount && fatSectors.length < fatSectorCount; step += 1) {
		if (difatSector >= MAX_REGULAR) break;
		const at = sectorAt(difatSector);
		for (let index = 0; index < perDifat && fatSectors.length < fatSectorCount; index += 1) {
			const id = view.getUint32(at + index * 4, true);
			if (id < MAX_REGULAR) fatSectors.push(id);
		}
		difatSector = view.getUint32(at + perDifat * 4, true);
	}
	const fat = new Uint32Array(fatSectors.length * (sectorSize / 4));
	fatSectors.forEach((id, slot) => {
		const at = sectorAt(id);
		for (let index = 0; index < sectorSize / 4; index += 1) fat[slot * (sectorSize / 4) + index] = view.getUint32(at + index * 4, true);
	});

	/** The sectors of a chain, in order. A chain longer than the file has sectors is a loop. */
	function chain(first: number, table: Uint32Array, limit: number): number[] {
		const ids: number[] = [];
		let id = first;
		while (id < MAX_REGULAR) {
			if (ids.length >= limit) fail("This compound file has a sector chain that never ends.");
			if (id >= table.length) fail("This compound file points past its own end.");
			ids.push(id);
			id = table[id]!;
		}
		if (id !== END_OF_CHAIN && id !== FREE) fail("This compound file has a broken sector chain.");
		return ids;
	}

	function fromSectors(ids: number[], size: number): Uint8Array {
		const out = new Uint8Array(ids.length * sectorSize);
		ids.forEach((id, index) => {
			const at = sectorAt(id);
			out.set(bytes.subarray(at, at + sectorSize), index * sectorSize);
		});
		return out.subarray(0, Math.min(size, out.length));
	}

	// The directory.
	const directoryBytes = fromSectors(chain(firstDirectory, fat, sectorCount), Number.MAX_SAFE_INTEGER);
	const entryCount = Math.min(Math.floor(directoryBytes.length / ENTRY_SIZE), MAX_ENTRIES);
	const directoryView = new DataView(directoryBytes.buffer, directoryBytes.byteOffset, directoryBytes.byteLength);
	const raw: RawEntry[] = [];
	for (let index = 0; index < entryCount; index += 1) {
		const at = index * ENTRY_SIZE;
		const nameBytes = Math.min(directoryView.getUint16(at + 64, true), 64);
		const name = new TextDecoder("utf-16le").decode(directoryBytes.subarray(at, at + Math.max(0, nameBytes - 2)));
		const sizeLow = directoryView.getUint32(at + 120, true);
		const sizeHigh = directoryView.getUint32(at + 124, true);
		raw.push({
			name,
			type: directoryBytes[at + 66]!,
			left: directoryView.getUint32(at + 68, true),
			right: directoryView.getUint32(at + 72, true),
			child: directoryView.getUint32(at + 76, true),
			start: directoryView.getUint32(at + 116, true),
			// A version 3 file keeps only the low half, and the high half there is not a size.
			size: major === 3 || sizeHigh === 0 ? sizeLow : Number.MAX_SAFE_INTEGER,
		});
	}
	const root = raw[0];
	if (!root || root.type !== 5) fail("This compound file has no root.");

	// The mini FAT and the mini stream, which hold the streams under the cutoff.
	let miniFat = new Uint32Array(0);
	let miniStream: Uint8Array = new Uint8Array(0);
	if (firstMiniFat < MAX_REGULAR && miniFatSectorCount > 0) {
		const table = fromSectors(chain(firstMiniFat, fat, sectorCount), Number.MAX_SAFE_INTEGER);
		const tableView = new DataView(table.buffer, table.byteOffset, table.byteLength);
		miniFat = new Uint32Array(Math.floor(table.length / 4));
		for (let index = 0; index < miniFat.length; index += 1) miniFat[index] = tableView.getUint32(index * 4, true);
		if (root.start < MAX_REGULAR) miniStream = fromSectors(chain(root.start, fat, sectorCount), root.size);
	}

	function streamBytes(entry: RawEntry): Uint8Array {
		if (entry.size === 0) return new Uint8Array(0);
		// A stream cannot be longer than the file that holds it.
		if (entry.size > bytes.length) fail("This compound file has a stream longer than itself.");
		if (entry.size < miniCutoff) {
			const ids = chain(entry.start, miniFat, Math.max(1, miniFat.length));
			const out = new Uint8Array(ids.length * miniSize);
			ids.forEach((id, index) => {
				const at = id * miniSize;
				if (at + miniSize > miniStream.length) fail("This compound file points past its own end.");
				out.set(miniStream.subarray(at, at + miniSize), index * miniSize);
			});
			if (out.length < entry.size) fail("This compound file has a stream shorter than it says.");
			return out.subarray(0, entry.size);
		}
		const ids = chain(entry.start, fat, sectorCount);
		if (ids.length * sectorSize < entry.size) fail("This compound file has a stream shorter than it says.");
		return fromSectors(ids, entry.size);
	}

	// The tree: a storage's children are one red-black tree, walked in whatever order it comes.
	const entries: CompoundEntry[] = [];
	const byPath = new Map<string, RawEntry>();
	const seen = new Set<number>([0]);
	const stack: { id: number; parent: string }[] = [];
	if (root.child !== FREE) stack.push({ id: root.child, parent: "" });
	while (stack.length > 0) {
		const { id, parent } = stack.pop()!;
		if (id >= raw.length || seen.has(id)) continue;
		seen.add(id);
		const entry = raw[id]!;
		if (entry.type === 1 || entry.type === 2) {
			const path = parent ? `${parent}/${entry.name}` : entry.name;
			entries.push({ path, kind: entry.type === 1 ? "storage" : "stream", size: entry.type === 2 ? entry.size : 0 });
			byPath.set(path.toLowerCase(), entry);
			if (entry.type === 1 && entry.child !== FREE) stack.push({ id: entry.child, parent: path });
		}
		if (entry.left !== FREE) stack.push({ id: entry.left, parent });
		if (entry.right !== FREE) stack.push({ id: entry.right, parent });
	}

	return {
		entries,
		read(path) {
			const entry = byPath.get(path.toLowerCase());
			return entry && entry.type === 2 ? streamBytes(entry) : null;
		},
		children(path) {
			const prefix = path === "" ? "" : `${path}/`;
			return entries.filter(
				(entry) => entry.path.startsWith(prefix) && !entry.path.slice(prefix.length).includes("/"),
			);
		},
	};
}
