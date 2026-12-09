/**
 * bzip2, decoded as a stream of pieces. It exists so an archive listing can
 * read the headers of a `.tar.bz2` and the size of a `.bz2` without unpacking
 * anything to disk. The decoder never holds more than one block (900 KB of
 * symbols, 3.6 MB of working table) and hands its output on in pieces of at
 * most 64 KB, so the caller decides how far to go: a sink that returns false
 * stops the decoding, which is how a decompression bomb is cut off.
 *
 * Every read of the input is checked and every table index is bounded, so a
 * damaged or hostile stream throws a `BzipError` instead of running on. The
 * block and stream checksums are not verified: nothing here is trusted as a
 * copy of the data, only read for names and sizes.
 *
 * No Electron import.
 */

export class BzipError extends Error {
	override name = "BzipError";
}

const BLOCK_MAGIC_HIGH = 0x314159;
const BLOCK_MAGIC_LOW = 0x265359;
const END_MAGIC_HIGH = 0x177245;
const END_MAGIC_LOW = 0x385090;
const MAX_CODE_LENGTH = 20;
const MAX_GROUPS = 6;
const GROUP_SIZE = 50;
const MAX_ALPHABET = 258;
const OUTPUT_PIECE = 64 * 1024;

export function isBzip2Bytes(bytes: Uint8Array): boolean {
	return bytes.length >= 14 && bytes[0] === 0x42 && bytes[1] === 0x5a && bytes[2] === 0x68 && (bytes[3] ?? 0) >= 0x31 && (bytes[3] ?? 0) <= 0x39;
}

/** Reads bits from the most significant end of each byte, the way bzip2 writes them. */
class BitReader {
	private pos = 0;
	private buffer = 0;
	private count = 0;
	private readonly data: Uint8Array;

	constructor(data: Uint8Array) {
		this.data = data;
	}

	/** Up to 24 bits at once. */
	bits(n: number): number {
		while (this.count < n) {
			if (this.pos >= this.data.length) throw new BzipError("The bzip2 stream ends too soon.");
			this.buffer = ((this.buffer << 8) | (this.data[this.pos] ?? 0)) >>> 0;
			this.pos += 1;
			this.count += 8;
		}
		this.count -= n;
		const value = (this.buffer >>> this.count) & ((1 << n) - 1);
		this.buffer &= (1 << this.count) - 1;
		return value;
	}

	bit(): number {
		return this.bits(1);
	}

	/** Drops the bits left in the current byte. */
	align(): void {
		this.count -= this.count % 8;
		this.buffer &= (1 << this.count) - 1;
	}

	/**
	 * True when the bytes that follow, after an `align`, start another stream.
	 * A read loads a byte only when it needs one, so after an align nothing is
	 * buffered and the next byte is still in the data.
	 */
	get startsStream(): boolean {
		return this.count === 0 && this.data[this.pos] === 0x42 && this.data[this.pos + 1] === 0x5a && this.data[this.pos + 2] === 0x68;
	}
}

/** The canonical Huffman tables of one coding group, built the way the reference decoder does. */
class HuffmanTable {
	readonly limit = new Int32Array(MAX_CODE_LENGTH + 2).fill(-1);
	readonly base = new Int32Array(MAX_CODE_LENGTH + 2);
	readonly perm = new Uint16Array(MAX_ALPHABET);
	readonly minLength: number;
	readonly maxLength: number;

	constructor(lengths: Uint8Array, alphabetSize: number) {
		let min = MAX_CODE_LENGTH;
		let max = 1;
		for (let i = 0; i < alphabetSize; i += 1) {
			const length = lengths[i] ?? 0;
			if (length > max) max = length;
			if (length < min) min = length;
		}
		this.minLength = min;
		this.maxLength = max;
		let used = 0;
		for (let length = min; length <= max; length += 1) {
			for (let symbol = 0; symbol < alphabetSize; symbol += 1) {
				if (lengths[symbol] === length) {
					this.perm[used] = symbol;
					used += 1;
				}
			}
		}
		const counts = new Int32Array(MAX_CODE_LENGTH + 2);
		for (let i = 0; i < alphabetSize; i += 1) counts[(lengths[i] ?? 0) + 1] = (counts[(lengths[i] ?? 0) + 1] ?? 0) + 1;
		for (let i = 1; i < counts.length; i += 1) counts[i] = (counts[i] ?? 0) + (counts[i - 1] ?? 0);
		let code = 0;
		for (let length = min; length <= max; length += 1) {
			code += (counts[length + 1] ?? 0) - (counts[length] ?? 0);
			this.limit[length] = code - 1;
			code *= 2;
		}
		for (let length = min + 1; length <= max; length += 1) {
			this.base[length] = (((this.limit[length - 1] ?? 0) + 1) * 2) - (counts[length] ?? 0);
		}
		this.base[min] = -(counts[min] ?? 0);
	}

	decode(reader: BitReader): number {
		let length = this.minLength;
		let code = reader.bits(length);
		while (length <= MAX_CODE_LENGTH && code > (this.limit[length] ?? -1)) {
			length += 1;
			if (length > MAX_CODE_LENGTH) break;
			code = (code << 1) | reader.bit();
		}
		if (length > MAX_CODE_LENGTH) throw new BzipError("The bzip2 stream has an invalid code.");
		const index = code - (this.base[length] ?? 0);
		if (index < 0 || index >= MAX_ALPHABET) throw new BzipError("The bzip2 stream has an invalid code.");
		return this.perm[index] ?? 0;
	}
}

/** Collects bytes into pieces of at most `OUTPUT_PIECE` and hands each to the sink. */
class Output {
	stopped = false;
	private piece = new Uint8Array(OUTPUT_PIECE);
	private used = 0;
	private readonly sink: (piece: Uint8Array) => boolean;

	constructor(sink: (piece: Uint8Array) => boolean) {
		this.sink = sink;
	}

	put(byte: number): void {
		this.piece[this.used] = byte;
		this.used += 1;
		if (this.used === OUTPUT_PIECE) this.flush();
	}

	flush(): void {
		if (this.stopped) this.used = 0;
		if (this.used === 0) return;
		// A copy, because a reader may keep a piece past the call.
		if (!this.sink(this.piece.slice(0, this.used))) this.stopped = true;
		this.used = 0;
	}
}

/**
 * Decodes every stream in `data`, giving the output to `sink` in pieces. The
 * sink returns false to stop. Returns true when the data was decoded to its
 * end and false when the sink stopped it. Throws a `BzipError` for a damaged
 * or truncated stream, after the pieces decoded before the damage were given.
 */
export function decodeBzip2(data: Uint8Array, sink: (piece: Uint8Array) => boolean): boolean {
	if (!isBzip2Bytes(data)) throw new BzipError("This is not a bzip2 file.");
	const reader = new BitReader(data);
	const output = new Output(sink);
	let tt: Uint32Array | null = null;
	try {
		for (;;) {
			// A stream: "BZh", the block size, blocks, then the end marker.
			if (reader.bits(8) !== 0x42 || reader.bits(8) !== 0x5a || reader.bits(8) !== 0x68) throw new BzipError("Invalid bzip2 data.");
			const level = reader.bits(8) - 0x30;
			if (level < 1 || level > 9) throw new BzipError("Invalid bzip2 data.");
			const blockMax = level * 100_000;
			if (!tt || tt.length < blockMax) tt = new Uint32Array(blockMax);
			for (;;) {
				const high = reader.bits(24);
				const low = reader.bits(24);
				if (high === END_MAGIC_HIGH && low === END_MAGIC_LOW) {
					reader.bits(16);
					reader.bits(16);
					break;
				}
				if (high !== BLOCK_MAGIC_HIGH || low !== BLOCK_MAGIC_LOW) throw new BzipError("Invalid bzip2 data.");
				reader.bits(16);
				reader.bits(16);
				decodeBlock(reader, tt, blockMax, output);
				if (output.stopped) return false;
			}
			reader.align();
			// Another stream may follow, as `cat a.bz2 b.bz2` makes one. Padding or junk after the last one ends the read.
			if (!reader.startsStream) break;
		}
	} catch (error) {
		output.flush();
		throw error;
	}
	output.flush();
	return !output.stopped;
}

function decodeBlock(reader: BitReader, tt: Uint32Array, blockMax: number, output: Output): void {
	if (reader.bit() !== 0) throw new BzipError("This bzip2 file uses the obsolete randomised mode.");
	const origPtr = reader.bits(24);

	// Which byte values the block uses, as a 16 by 16 bitmap.
	const usedGroups = reader.bits(16);
	const symbols: number[] = [];
	for (let group = 0; group < 16; group += 1) {
		if (!(usedGroups & (0x8000 >> group))) continue;
		const bitmap = reader.bits(16);
		for (let i = 0; i < 16; i += 1) if (bitmap & (0x8000 >> i)) symbols.push(group * 16 + i);
	}
	if (symbols.length === 0) throw new BzipError("Invalid bzip2 data.");
	const alphabetSize = symbols.length + 2;
	const endOfBlock = symbols.length + 1;

	const groups = reader.bits(3);
	if (groups < 2 || groups > MAX_GROUPS) throw new BzipError("Invalid bzip2 data.");
	const selectorCount = reader.bits(15);
	if (selectorCount < 1) throw new BzipError("Invalid bzip2 data.");

	// The selectors say which coding group each run of 50 symbols uses, move-to-front coded.
	const order: number[] = [];
	for (let i = 0; i < groups; i += 1) order.push(i);
	const selectors = new Uint8Array(selectorCount);
	for (let i = 0; i < selectorCount; i += 1) {
		let j = 0;
		while (reader.bit() === 1) {
			j += 1;
			if (j >= groups) throw new BzipError("Invalid bzip2 data.");
		}
		const picked = order[j] ?? 0;
		order.splice(j, 1);
		order.unshift(picked);
		selectors[i] = picked;
	}

	const tables: HuffmanTable[] = [];
	for (let group = 0; group < groups; group += 1) {
		const lengths = new Uint8Array(alphabetSize);
		let current = reader.bits(5);
		for (let symbol = 0; symbol < alphabetSize; symbol += 1) {
			for (;;) {
				if (current < 1 || current > MAX_CODE_LENGTH) throw new BzipError("Invalid bzip2 data.");
				if (reader.bit() === 0) break;
				current += reader.bit() === 0 ? 1 : -1;
			}
			lengths[symbol] = current;
		}
		tables.push(new HuffmanTable(lengths, alphabetSize));
	}

	// The symbols: zero runs in bijective base 2 (RUNA and RUNB), and move-to-front indexes.
	const counts = new Int32Array(256);
	const front = new Uint8Array(symbols.length);
	for (let i = 0; i < symbols.length; i += 1) front[i] = i;
	let length = 0;
	let selector = -1;
	let left = 0;
	let table: HuffmanTable | null = null;
	let run = 0;
	let weight = 1;
	for (;;) {
		if (left === 0) {
			selector += 1;
			if (selector >= selectorCount) throw new BzipError("Invalid bzip2 data.");
			table = tables[selectors[selector] ?? 0] ?? null;
			left = GROUP_SIZE;
		}
		left -= 1;
		const symbol = (table as HuffmanTable).decode(reader);
		if (symbol <= 1) {
			run += weight << symbol;
			weight <<= 1;
			if (run > blockMax) throw new BzipError("Invalid bzip2 data.");
			continue;
		}
		if (run > 0) {
			const byte = symbols[front[0] ?? 0] ?? 0;
			if (length + run > blockMax) throw new BzipError("Invalid bzip2 data.");
			counts[byte] = (counts[byte] ?? 0) + run;
			for (let i = 0; i < run; i += 1) tt[length + i] = byte;
			length += run;
			run = 0;
			weight = 1;
		}
		if (symbol === endOfBlock) break;
		const index = symbol - 1;
		const moved = front[index] ?? 0;
		front.copyWithin(1, 0, index);
		front[0] = moved;
		const byte = symbols[moved] ?? 0;
		if (length >= blockMax) throw new BzipError("Invalid bzip2 data.");
		counts[byte] = (counts[byte] ?? 0) + 1;
		tt[length] = byte;
		length += 1;
	}
	if (origPtr >= length) throw new BzipError("Invalid bzip2 data.");

	// The inverse Burrows-Wheeler transform, with the successor links in the upper bits.
	const starts = new Int32Array(256);
	let total = 0;
	for (let i = 0; i < 256; i += 1) {
		starts[i] = total;
		total += counts[i] ?? 0;
	}
	for (let i = 0; i < length; i += 1) {
		const byte = (tt[i] ?? 0) & 0xff;
		const slot = starts[byte] ?? 0;
		starts[byte] = slot + 1;
		tt[slot] = (tt[slot] ?? 0) | (i << 8);
	}

	// The first run-length stage: four equal bytes are followed by a count of more of them.
	let position = (tt[origPtr] ?? 0) >>> 8;
	let last = -1;
	let same = 0;
	for (let i = 0; i < length; i += 1) {
		const entry = tt[position] ?? 0;
		const byte = entry & 0xff;
		position = entry >>> 8;
		if (same === 4) {
			for (let k = 0; k < byte; k += 1) output.put(last);
			same = 0;
			last = -1;
		} else {
			if (byte === last) {
				same += 1;
			} else {
				last = byte;
				same = 1;
			}
			output.put(byte);
		}
		if (output.stopped) return;
	}
}
