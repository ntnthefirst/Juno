/**
 * TAR, read as a stream of 512-byte headers. File data is skipped by the size
 * the header gives and never looked at, so a tar of gigabytes costs a walk
 * over its headers. Long names (GNU `L` entries) and pax headers (`x`) are
 * honoured for the path and the size, and nothing is written out or unpacked
 * (security.md section 4).
 *
 * The scanner takes chunks, so the same code lists a plain `.tar` held in
 * memory and a `.tar.gz` that is inflated a piece at a time.
 *
 * No Electron import.
 */
import { ListingCollector, type ArchiveListing } from "./archive-listing";

const BLOCK = 512;
/** The longest long name or pax header read in. Past it the header is skipped and the plain name stays. */
const MAX_HEADER_DATA = 1024 * 1024;

function field(block: Uint8Array, start: number, length: number): string {
	let end = start;
	const stop = start + length;
	while (end < stop && block[end] !== 0) end += 1;
	return Buffer.from(block.subarray(start, end)).toString("utf8");
}

/** An octal field, or the base-256 form a header uses for a number too big for octal. NaN when it is neither. */
function numberField(block: Uint8Array, start: number, length: number): number {
	if ((block[start] ?? 0) & 0x80) {
		let value = (block[start] ?? 0) & 0x7f;
		for (let i = start + 1; i < start + length; i += 1) {
			value = value * 256 + (block[i] ?? 0);
			if (value > Number.MAX_SAFE_INTEGER) return Number.MAX_SAFE_INTEGER;
		}
		return value;
	}
	const text = Buffer.from(block.subarray(start, start + length)).toString("latin1").replace(/[\0 ]/g, "");
	if (text === "") return 0;
	return /^[0-7]+$/.test(text) ? parseInt(text, 8) : Number.NaN;
}

function checksumMatches(block: Uint8Array): boolean {
	const stored = numberField(block, 148, 8);
	if (Number.isNaN(stored)) return false;
	let unsigned = 0;
	let signed = 0;
	for (let i = 0; i < BLOCK; i += 1) {
		const byte = i >= 148 && i < 156 ? 0x20 : (block[i] ?? 0);
		unsigned += byte;
		signed += byte > 127 ? byte - 256 : byte;
	}
	return stored === unsigned || stored === signed;
}

/** The `path` and `size` a pax header carries, from its "length key=value" records. */
function readPax(data: Uint8Array): { path?: string; size?: number } {
	const result: { path?: string; size?: number } = {};
	let pos = 0;
	while (pos < data.length) {
		let space = pos;
		while (space < data.length && data[space] !== 0x20) space += 1;
		const length = parseInt(Buffer.from(data.subarray(pos, space)).toString("latin1"), 10);
		if (!Number.isFinite(length) || length <= space - pos + 1 || pos + length > data.length) break;
		const record = Buffer.from(data.subarray(space + 1, pos + length)).toString("utf8").replace(/\n$/, "");
		const equals = record.indexOf("=");
		if (equals > 0) {
			const key = record.slice(0, equals);
			const value = record.slice(equals + 1);
			if (key === "path") result.path = value;
			else if (key === "size" && /^\d+$/.test(value)) result.size = Math.min(Number(value), Number.MAX_SAFE_INTEGER);
		}
		pos += length;
	}
	return result;
}

/** Types with no data after the header: links, devices, directories and the FIFO. */
const NO_DATA = new Set(["1", "2", "3", "4", "5", "6"]);

export class TarScanner {
	/** True once the end of the archive was met, so the caller can stop feeding it. */
	ended = false;
	/** True when the first header was not a tar header at all. */
	invalid = false;
	private headers = 0;
	private zeroBlocks = 0;
	private skip = 0;
	private pieces: Uint8Array[] = [];
	private have = 0;
	private target = BLOCK;
	private collecting: { kind: "L" | "x"; size: number } | null = null;
	private longName: string | null = null;
	private pax: { path?: string; size?: number } | null = null;
	private readonly collector: ListingCollector;

	constructor(collector: ListingCollector) {
		this.collector = collector;
	}

	/** True when at least one header was read, which is what makes the bytes a tar. */
	get seen(): boolean {
		return this.headers > 0 || this.zeroBlocks >= 2;
	}

	push(chunk: Uint8Array): void {
		let pos = 0;
		while (pos < chunk.length && !this.ended && !this.invalid) {
			if (this.skip > 0) {
				const take = Math.min(this.skip, chunk.length - pos);
				this.skip -= take;
				pos += take;
				continue;
			}
			const take = Math.min(this.target - this.have, chunk.length - pos);
			this.pieces.push(chunk.subarray(pos, pos + take));
			this.have += take;
			pos += take;
			if (this.have < this.target) continue;
			const whole = this.pieces.length === 1 ? (this.pieces[0] as Uint8Array) : Buffer.concat(this.pieces);
			this.pieces = [];
			this.have = 0;
			if (this.collecting) this.finishCollected(whole);
			else this.header(whole);
		}
	}

	private header(block: Uint8Array): void {
		if (block.every((byte) => byte === 0)) {
			this.zeroBlocks += 1;
			if (this.zeroBlocks >= 2) this.ended = true;
			return;
		}
		this.zeroBlocks = 0;
		if (!checksumMatches(block)) {
			if (this.headers === 0) this.invalid = true;
			else this.ended = true;
			return;
		}
		this.headers += 1;
		const type = String.fromCharCode(block[156] ?? 0);
		let size = numberField(block, 124, 12);
		if (Number.isNaN(size)) {
			if (this.headers === 1) this.invalid = true;
			else this.ended = true;
			return;
		}
		if (type === "L" || type === "x") {
			if (size > 0 && size <= MAX_HEADER_DATA) {
				this.collecting = { kind: type, size };
				this.target = size;
				return;
			}
			this.skip = this.dataLength(size);
			return;
		}
		if (type === "K" || type === "g") {
			this.skip = this.dataLength(size);
			return;
		}
		let name = field(block, 0, 100);
		const ustar = Buffer.from(block.subarray(257, 263)).toString("latin1") === "ustar\0";
		const prefix = ustar ? field(block, 345, 155) : "";
		if (prefix) name = `${prefix}/${name}`;
		if (this.longName !== null) name = this.longName;
		if (this.pax?.path !== undefined) name = this.pax.path;
		if (this.pax?.size !== undefined) size = this.pax.size;
		this.longName = null;
		this.pax = null;
		if ((type === "0" || type === "\0" || type === "7") && !name.endsWith("/")) this.collector.add(name, size);
		this.skip = NO_DATA.has(type) ? 0 : this.dataLength(size);
	}

	private finishCollected(data: Uint8Array): void {
		const collecting = this.collecting;
		this.collecting = null;
		this.target = BLOCK;
		if (!collecting) return;
		this.skip = this.dataLength(collecting.size) - collecting.size;
		if (collecting.kind === "L") this.longName = field(data, 0, data.length);
		else this.pax = readPax(data);
	}

	/** The data after a header, rounded up to whole blocks. */
	private dataLength(size: number): number {
		return Math.ceil(size / BLOCK) * BLOCK;
	}
}

/** What a plain `.tar` holds, or null when its first header is not a tar header. */
export function listTar(bytes: Uint8Array, maxRows: number): ArchiveListing | null {
	if (bytes.length < BLOCK) return null;
	const collector = new ListingCollector(maxRows);
	const scanner = new TarScanner(collector);
	scanner.push(bytes);
	if (scanner.invalid || !scanner.seen) return null;
	return collector.done();
}
