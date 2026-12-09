/**
 * LZMA and LZMA2, decoded into a buffer whose size the caller already knows.
 * It exists for one job: a 7-Zip archive keeps its list of files compressed,
 * and listing the archive means reading that list. The caller bounds the
 * output size, and every read of the input is checked, so a damaged or hostile
 * stream throws instead of running on.
 *
 * The output buffer doubles as the dictionary, which is why the size has to
 * be known. No Electron import.
 */

const PROB_INIT = 1024;
const NUM_STATES = 12;
const END_POS_MODEL_INDEX = 14;
const NUM_FULL_DISTANCES = 1 << (END_POS_MODEL_INDEX >> 1);
const POS_DECODERS = 1 + NUM_FULL_DISTANCES - END_POS_MODEL_INDEX;

export class LzmaError extends Error {
	override name = "LzmaError";
}

/** One length decoder: a choice, a second choice, and the low, mid and high trees. */
const LEN_CHOICE = 0;
const LEN_CHOICE2 = 1;
const LEN_LOW = 2;
const LEN_MID = LEN_LOW + (16 << 3);
const LEN_HIGH = LEN_MID + (16 << 3);
const LEN_SIZE = LEN_HIGH + 256;

class LzmaDecoder {
	readonly out: Uint8Array;
	outPos = 0;

	private lc = 0;
	private lp = 0;
	private pb = 0;
	private state = 0;
	private rep0 = 0;
	private rep1 = 0;
	private rep2 = 0;
	private rep3 = 0;

	private isMatch = new Uint16Array(NUM_STATES << 4);
	private isRep = new Uint16Array(NUM_STATES);
	private isRepG0 = new Uint16Array(NUM_STATES);
	private isRepG1 = new Uint16Array(NUM_STATES);
	private isRepG2 = new Uint16Array(NUM_STATES);
	private isRep0Long = new Uint16Array(NUM_STATES << 4);
	private posSlot = new Uint16Array(4 << 6);
	private posDecoders = new Uint16Array(POS_DECODERS);
	private align = new Uint16Array(16);
	private lenProbs = new Uint16Array(LEN_SIZE);
	private repLenProbs = new Uint16Array(LEN_SIZE);
	private literal = new Uint16Array(0);

	// The range decoder.
	private range = 0;
	private code = 0;
	private input: Uint8Array = new Uint8Array(0);
	private pos = 0;
	private end = 0;

	constructor(out: Uint8Array) {
		this.out = out;
	}

	setProps(lc: number, lp: number, pb: number): void {
		if (lc > 8 || lp > 4 || pb > 4) throw new LzmaError("Invalid LZMA properties.");
		this.lc = lc;
		this.lp = lp;
		this.pb = pb;
		this.literal = new Uint16Array(0x300 << (lc + lp));
		this.resetState();
	}

	resetState(): void {
		for (const probs of [
			this.isMatch, this.isRep, this.isRepG0, this.isRepG1, this.isRepG2, this.isRep0Long,
			this.posSlot, this.posDecoders, this.align, this.lenProbs, this.repLenProbs, this.literal,
		]) {
			probs.fill(PROB_INIT);
		}
		this.state = 0;
		this.rep0 = this.rep1 = this.rep2 = this.rep3 = 0;
	}

	/** Decodes one compressed stream from `input[start, end)` until the output reaches `limit`. */
	decode(input: Uint8Array, start: number, end: number, limit: number): void {
		this.input = input;
		this.pos = start;
		this.end = end;
		if (end - start < 5 || input[start] !== 0) throw new LzmaError("Invalid LZMA stream.");
		this.code = 0;
		for (let i = 1; i < 5; i += 1) this.code = this.code * 256 + (input[start + i] ?? 0);
		this.pos = start + 5;
		this.range = 0xffffffff;
		this.run(limit);
	}

	private next(): number {
		if (this.pos >= this.end) throw new LzmaError("The LZMA stream ends too soon.");
		const byte = this.input[this.pos] ?? 0;
		this.pos += 1;
		return byte;
	}

	private normalize(): void {
		if (this.range < 0x1000000) {
			this.range = (this.range * 256) >>> 0;
			this.code = (this.code * 256 + this.next()) >>> 0;
		}
	}

	private bit(probs: Uint16Array, index: number): number {
		const prob = probs[index] ?? PROB_INIT;
		const bound = (this.range >>> 11) * prob;
		let result: number;
		if (this.code < bound) {
			this.range = bound;
			probs[index] = prob + ((2048 - prob) >>> 5);
			result = 0;
		} else {
			this.range -= bound;
			this.code -= bound;
			probs[index] = prob - (prob >>> 5);
			result = 1;
		}
		this.normalize();
		return result;
	}

	private direct(count: number): number {
		let result = 0;
		for (let i = 0; i < count; i += 1) {
			this.range >>>= 1;
			let bit = 0;
			if (this.code >= this.range) {
				this.code -= this.range;
				bit = 1;
			}
			result = result * 2 + bit;
			this.normalize();
		}
		return result;
	}

	private tree(probs: Uint16Array, offset: number, bits: number): number {
		let m = 1;
		for (let i = 0; i < bits; i += 1) m = (m << 1) + this.bit(probs, offset + m);
		return m - (1 << bits);
	}

	private reverseTree(probs: Uint16Array, offset: number, bits: number): number {
		let m = 1;
		let symbol = 0;
		for (let i = 0; i < bits; i += 1) {
			const bit = this.bit(probs, offset + m);
			m = (m << 1) + bit;
			symbol |= bit << i;
		}
		return symbol;
	}

	private length(probs: Uint16Array, posState: number): number {
		if (this.bit(probs, LEN_CHOICE) === 0) return this.tree(probs, LEN_LOW + (posState << 3), 3);
		if (this.bit(probs, LEN_CHOICE2) === 0) return 8 + this.tree(probs, LEN_MID + (posState << 3), 3);
		return 16 + this.tree(probs, LEN_HIGH, 8);
	}

	private distance(length: number): number {
		const lenState = length < 3 ? length : 3;
		const slot = this.tree(this.posSlot, lenState << 6, 6);
		if (slot < 4) return slot;
		const direct = (slot >> 1) - 1;
		let distance = (2 | (slot & 1)) * 2 ** direct;
		if (slot < END_POS_MODEL_INDEX) {
			distance += this.reverseTree(this.posDecoders, distance - slot, direct);
		} else {
			distance += this.direct(direct - 4) * 16;
			distance += this.reverseTree(this.align, 0, 4);
		}
		return distance;
	}

	private run(limit: number): void {
		const out = this.out;
		const pbMask = (1 << this.pb) - 1;
		const lpMask = (1 << this.lp) - 1;
		while (this.outPos < limit) {
			const posState = this.outPos & pbMask;
			if (this.bit(this.isMatch, (this.state << 4) + posState) === 0) {
				const previous = this.outPos > 0 ? (out[this.outPos - 1] ?? 0) : 0;
				const base = 0x300 * (((this.outPos & lpMask) << this.lc) + (previous >> (8 - this.lc)));
				let symbol = 1;
				if (this.state >= 7) {
					let matchByte = out[this.outPos - this.rep0 - 1] ?? 0;
					do {
						const matchBit = (matchByte >> 7) & 1;
						matchByte <<= 1;
						const bit = this.bit(this.literal, base + ((1 + matchBit) << 8) + symbol);
						symbol = (symbol << 1) | bit;
						if (matchBit !== bit) break;
					} while (symbol < 0x100);
				}
				while (symbol < 0x100) symbol = (symbol << 1) | this.bit(this.literal, base + symbol);
				out[this.outPos] = symbol & 0xff;
				this.outPos += 1;
				this.state = this.state < 4 ? 0 : this.state < 10 ? this.state - 3 : this.state - 6;
				continue;
			}
			let length: number;
			if (this.bit(this.isRep, this.state) !== 0) {
				if (this.outPos === 0) throw new LzmaError("Invalid LZMA data.");
				if (this.bit(this.isRepG0, this.state) === 0) {
					if (this.bit(this.isRep0Long, (this.state << 4) + posState) === 0) {
						this.state = this.state < 7 ? 9 : 11;
						out[this.outPos] = out[this.outPos - this.rep0 - 1] ?? 0;
						this.outPos += 1;
						continue;
					}
				} else {
					let distance: number;
					if (this.bit(this.isRepG1, this.state) === 0) {
						distance = this.rep1;
					} else {
						if (this.bit(this.isRepG2, this.state) === 0) {
							distance = this.rep2;
						} else {
							distance = this.rep3;
							this.rep3 = this.rep2;
						}
						this.rep2 = this.rep1;
					}
					this.rep1 = this.rep0;
					this.rep0 = distance;
				}
				length = this.length(this.repLenProbs, posState);
				this.state = this.state < 7 ? 8 : 11;
			} else {
				this.rep3 = this.rep2;
				this.rep2 = this.rep1;
				this.rep1 = this.rep0;
				length = this.length(this.lenProbs, posState);
				this.state = this.state < 7 ? 7 : 10;
				this.rep0 = this.distance(length);
				// The end marker: the stream is over before the size said it would be.
				if (this.rep0 === 0xffffffff) throw new LzmaError("The LZMA stream ended before its stated size.");
			}
			length += 2;
			if (this.rep0 >= this.outPos) throw new LzmaError("Invalid LZMA distance.");
			const stop = Math.min(this.outPos + length, limit);
			while (this.outPos < stop) {
				out[this.outPos] = out[this.outPos - this.rep0 - 1] ?? 0;
				this.outPos += 1;
			}
		}
	}

	/** Copies stored bytes into the output. */
	copy(input: Uint8Array, start: number, count: number): void {
		if (this.outPos + count > this.out.length || start + count > input.length) throw new LzmaError("Invalid LZMA2 data.");
		this.out.set(input.subarray(start, start + count), this.outPos);
		this.outPos += count;
	}
}

function splitProps(byte: number): { lc: number; lp: number; pb: number } {
	if (byte >= 9 * 5 * 5) throw new LzmaError("Invalid LZMA properties.");
	return { lc: byte % 9, lp: Math.floor(byte / 9) % 5, pb: Math.floor(byte / 45) };
}

/** A raw LZMA stream with the five property bytes a 7-Zip coder carries, decoded to `size` bytes. */
export function decodeLzma(props: Uint8Array, data: Uint8Array, size: number): Uint8Array {
	if (props.length < 5) throw new LzmaError("Invalid LZMA properties.");
	const decoder = new LzmaDecoder(new Uint8Array(size));
	const { lc, lp, pb } = splitProps(props[0] ?? 0);
	decoder.setProps(lc, lp, pb);
	decoder.decode(data, 0, data.length, size);
	return decoder.out;
}

/** An LZMA2 stream, decoded to `size` bytes. */
export function decodeLzma2(data: Uint8Array, size: number): Uint8Array {
	const decoder = new LzmaDecoder(new Uint8Array(size));
	let pos = 0;
	let propsSet = false;
	while (pos < data.length) {
		const control = data[pos] ?? 0;
		pos += 1;
		if (control === 0) break;
		if (control < 0x80) {
			if (control > 2) throw new LzmaError("Invalid LZMA2 data.");
			const count = (((data[pos] ?? 0) << 8) | (data[pos + 1] ?? 0)) + 1;
			pos += 2;
			decoder.copy(data, pos, count);
			pos += count;
			continue;
		}
		const unpacked = (((control & 0x1f) << 16) | ((data[pos] ?? 0) << 8) | (data[pos + 1] ?? 0)) + 1;
		const packed = (((data[pos + 2] ?? 0) << 8) | (data[pos + 3] ?? 0)) + 1;
		pos += 4;
		const mode = (control >> 5) & 3;
		if (mode >= 2) {
			const { lc, lp, pb } = splitProps(data[pos] ?? 0);
			if (lc + lp > 4) throw new LzmaError("Invalid LZMA2 properties.");
			pos += 1;
			decoder.setProps(lc, lp, pb);
			propsSet = true;
		} else if (mode === 1) {
			if (!propsSet) throw new LzmaError("Invalid LZMA2 data.");
			decoder.resetState();
		} else if (!propsSet) {
			throw new LzmaError("Invalid LZMA2 data.");
		}
		if (pos + packed > data.length) throw new LzmaError("The LZMA2 stream ends too soon.");
		const limit = decoder.outPos + unpacked;
		if (limit > size) throw new LzmaError("Invalid LZMA2 data.");
		decoder.decode(data, pos, pos + packed, limit);
		pos += packed;
	}
	if (decoder.outPos !== size) throw new LzmaError("The LZMA2 stream is shorter than its stated size.");
	return decoder.out;
}

/** The most one LZMA2 chunk unpacks to, which is what a window needs beyond the dictionary. */
const MAX_LZMA2_CHUNK = 1 << 21;

/**
 * An LZMA2 stream decoded in pieces, for a stream whose unpacked size is not
 * known up front (an `.xz` block). The output buffer is a dictionary plus one
 * chunk: when it is full, the newest `window` bytes slide to its start, so a
 * stream of any length is decoded in memory of that size. `sink` gets each
 * chunk as it is made and returns false to stop. Returns where the stream
 * ended in `data` and whether the sink stopped it.
 */
export function decodeLzma2Stream(
	data: Uint8Array,
	start: number,
	window: number,
	sink: (piece: Uint8Array) => boolean,
): { end: number; stopped: boolean } {
	const decoder = new LzmaDecoder(new Uint8Array(window + MAX_LZMA2_CHUNK));
	let pos = start;
	let propsSet = false;
	for (;;) {
		if (pos >= data.length) throw new LzmaError("The LZMA2 stream ends too soon.");
		const control = data[pos] ?? 0;
		pos += 1;
		if (control === 0) return { end: pos, stopped: false };
		let unpacked: number;
		let packed = 0;
		if (control < 0x80) {
			if (control > 2) throw new LzmaError("Invalid LZMA2 data.");
			unpacked = (((data[pos] ?? 0) << 8) | (data[pos + 1] ?? 0)) + 1;
			pos += 2;
		} else {
			unpacked = (((control & 0x1f) << 16) | ((data[pos] ?? 0) << 8) | (data[pos + 1] ?? 0)) + 1;
			packed = (((data[pos + 2] ?? 0) << 8) | (data[pos + 3] ?? 0)) + 1;
			pos += 4;
		}
		if (decoder.outPos + unpacked > decoder.out.length) {
			// Slide the newest `window` bytes to the front to make room for the chunk.
			const keep = Math.min(window, decoder.outPos);
			decoder.out.copyWithin(0, decoder.outPos - keep, decoder.outPos);
			decoder.outPos = keep;
		}
		const before = decoder.outPos;
		if (control < 0x80) {
			decoder.copy(data, pos, unpacked);
			pos += unpacked;
		} else {
			const mode = (control >> 5) & 3;
			if (mode >= 2) {
				const { lc, lp, pb } = splitProps(data[pos] ?? 0);
				if (lc + lp > 4) throw new LzmaError("Invalid LZMA2 properties.");
				pos += 1;
				decoder.setProps(lc, lp, pb);
				propsSet = true;
			} else if (!propsSet) {
				throw new LzmaError("Invalid LZMA2 data.");
			} else if (mode === 1) {
				decoder.resetState();
			}
			if (pos + packed > data.length) throw new LzmaError("The LZMA2 stream ends too soon.");
			decoder.decode(data, pos, pos + packed, before + unpacked);
			pos += packed;
		}
		if (!sink(decoder.out.slice(before, decoder.outPos))) return { end: pos, stopped: true };
	}
}

/** The dictionary size an LZMA2 filter's property byte stands for, or null when the byte is not valid. */
export function lzma2DictionarySize(property: number): number | null {
	if (property > 40) return null;
	if (property === 40) return 0xffffffff;
	return (2 | (property & 1)) * 2 ** (Math.floor(property / 2) + 11);
}
