/**
 * Builds a Kindle `.mobi` in memory for the reader tests, so no binary is
 * committed: the Palm database header, the book header with its EXTH block,
 * text records compressed with PalmDOC, and image records.
 */

/** The PalmDOC compression of one record: back references, a space with a letter in one byte, and literals. */
export function palmDocPack(input: Uint8Array): Uint8Array {
	const out: number[] = [];
	let pos = 0;
	while (pos < input.length) {
		// The longest earlier match of three to ten bytes within 2047 bytes back.
		let bestLength = 0;
		let bestDistance = 0;
		for (let distance = 1; distance <= Math.min(2047, pos); distance += 1) {
			let length = 0;
			while (length < 10 && pos + length < input.length && input[pos + length] === input[pos + length - distance]) length += 1;
			if (length > bestLength) {
				bestLength = length;
				bestDistance = distance;
			}
		}
		if (bestLength >= 3) {
			const pair = 0x8000 | (bestDistance << 3) | (bestLength - 3);
			out.push(pair >> 8, pair & 0xff);
			pos += bestLength;
			continue;
		}
		const byte = input[pos] ?? 0;
		const next = input[pos + 1];
		if (byte === 0x20 && next !== undefined && next >= 0x40 && next <= 0x7f) {
			out.push(next ^ 0x80);
			pos += 2;
		} else if (byte < 9 || byte >= 0x80) {
			out.push(1, byte);
			pos += 1;
		} else {
			out.push(byte);
			pos += 1;
		}
	}
	return Uint8Array.from(out);
}

function put32(buffer: Buffer, at: number, value: number): void {
	buffer.writeUInt32BE(value >>> 0, at);
}

export interface MobiOptions {
	/** The book's HTML. */
	html: string;
	/** 1 none, 2 PalmDOC, 17480 for the Huffman kind, which the reader does not read. */
	compression?: number;
	/** 0 for none, 1 or 2 for a locked book. */
	encryption?: number;
	/** The MOBI header's file version: 6 for the older layout, 8 for KF8. */
	version?: number;
	/** 65001 for UTF-8, 1252 for Windows-1252. */
	encoding?: number;
	title?: string;
	author?: string;
	/** Pictures as raw bytes, in the image records after the text. */
	images?: Uint8Array[];
	/** An index into `images` named by the EXTH cover record. */
	coverIndex?: number;
	/** The extra-data flags: bit 0 for a split-character overlap, higher bits for trailing entries. */
	extraFlags?: number;
	/** The size of each text record before compression. */
	recordSize?: number;
}

export function mobiFile(options: MobiOptions): Uint8Array {
	const encoding = options.encoding ?? 65001;
	const compression = options.compression ?? 2;
	const extraFlags = options.extraFlags ?? 0;
	const recordSize = options.recordSize ?? 4096;
	const source = encoding === 65001 ? Buffer.from(options.html, "utf8") : Buffer.from(options.html, "latin1");

	const textRecords: Buffer[] = [];
	for (let at = 0; at < Math.max(source.length, 1); at += recordSize) {
		const slice = source.subarray(at, at + recordSize);
		const packed = compression === 2 ? Buffer.from(palmDocPack(slice)) : Buffer.from(slice);
		const tail: number[] = [];
		// A trailing entry is filler and then its own length, written with its high bit set.
		if (extraFlags & 2) tail.push(0x11, 0x22, 0x33, 4 | 0x80);
		// The overlap of a split character sits before the entries; its low two bits give its length less one.
		const overlap = extraFlags & 1 ? [0x40] : [];
		textRecords.push(Buffer.concat([packed, Buffer.from(overlap), Buffer.from(tail)]));
	}
	const images = (options.images ?? []).map((image) => Buffer.from(image));

	// Record 0: the PalmDOC header, the MOBI header, the EXTH block and the full name.
	const headerLength = 232;
	const exth: Buffer[] = [];
	const addExth = (type: number, data: Buffer) => {
		const record = Buffer.alloc(8);
		record.writeUInt32BE(type, 0);
		record.writeUInt32BE(8 + data.length, 4);
		exth.push(record, data);
	};
	let exthCount = 0;
	if (options.author) {
		addExth(100, Buffer.from(options.author, "utf8"));
		exthCount += 1;
	}
	if (options.coverIndex !== undefined) {
		const offset = Buffer.alloc(4);
		offset.writeUInt32BE(options.coverIndex, 0);
		addExth(201, offset);
		exthCount += 1;
	}
	const exthBody = Buffer.concat(exth);
	const exthLength = 12 + exthBody.length;
	const exthBlock = Buffer.alloc(Math.ceil(exthLength / 4) * 4);
	exthBlock.write("EXTH", 0, "latin1");
	exthBlock.writeUInt32BE(exthLength, 4);
	exthBlock.writeUInt32BE(exthCount, 8);
	exthBody.copy(exthBlock, 12);
	const fullName = Buffer.from(options.title ?? "", "utf8");

	const head = Buffer.alloc(16 + headerLength);
	head.writeUInt16BE(compression, 0);
	put32(head, 4, source.length);
	head.writeUInt16BE(textRecords.length, 8);
	head.writeUInt16BE(recordSize, 10);
	head.writeUInt16BE(options.encryption ?? 0, 12);
	head.write("MOBI", 16, "latin1");
	put32(head, 20, headerLength);
	put32(head, 24, 2);
	put32(head, 28, encoding);
	put32(head, 36, options.version ?? 6);
	put32(head, 84, head.length + exthBlock.length);
	put32(head, 88, fullName.length);
	put32(head, 108, images.length > 0 ? textRecords.length + 1 : 0xffffffff);
	put32(head, 128, exthCount > 0 ? 0x40 : 0);
	head.writeUInt16BE(extraFlags, 242);
	const record0 = Buffer.concat([head, exthBlock, fullName]);

	const records = [record0, ...textRecords, ...images];
	const listEnd = 78 + records.length * 8 + 2;
	const database = Buffer.alloc(listEnd);
	database.write("Book", 0, "latin1");
	database.write("BOOKMOBI", 60, "latin1");
	database.writeUInt16BE(records.length, 76);
	let offset = listEnd;
	records.forEach((record, index) => {
		put32(database, 78 + index * 8, offset);
		offset += record.length;
	});
	return Uint8Array.from(Buffer.concat([database, ...records]));
}
