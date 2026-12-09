import { describe, expect, it } from "vitest";
import { isRarBytes, listRar } from "./archive-rar";

/* ------------------------------------------------------------ RAR 5 */

function vint(value: number): number[] {
	const out: number[] = [];
	let rest = value;
	do {
		const low = rest % 128;
		rest = Math.floor(rest / 128);
		out.push(rest > 0 ? low | 0x80 : low);
	} while (rest > 0);
	return out;
}

const SIGNATURE_5 = [0x52, 0x61, 0x72, 0x21, 0x1a, 0x07, 0x01, 0x00];

/** A block: a CRC the reader does not check, the header's size, then the header. */
function block5(type: number, flags: number, rest: number[], dataSize = 0): number[] {
	const fields = [...vint(type), ...vint(flags | (dataSize > 0 ? 0x02 : 0)), ...(dataSize > 0 ? vint(dataSize) : []), ...rest];
	return [0, 0, 0, 0, ...vint(fields.length), ...fields, ...Array.from({ length: dataSize }, () => 0xee)];
}

function fileBlock5(name: string, size: number, options: { dir?: boolean; packed?: number; headerFlags?: number } = {}): number[] {
	const bytes = [...Buffer.from(name, "utf8")];
	const rest = [
		...vint(options.dir ? 0x01 : 0x04),
		...vint(size),
		...vint(0x20),
		...(options.dir ? [] : [1, 2, 3, 4]),
		...vint(0),
		...vint(1),
		...vint(bytes.length),
		...bytes,
	];
	return block5(2, options.headerFlags ?? 0, rest, options.packed ?? 0);
}

const main5 = block5(1, 0, [0]);
const end5 = block5(5, 0, [0]);

describe("rar 5", () => {
	it("lists names and unpacked sizes, jumping over the packed data", () => {
		const bytes = Uint8Array.from([
			...SIGNATURE_5,
			...main5,
			...fileBlock5("docs", 0, { dir: true }),
			...fileBlock5("docs/offer.pdf", 481_920, { packed: 300 }),
			...fileBlock5("één.txt", 12, { packed: 12 }),
			...end5,
		]);
		const listing = listRar(bytes, 100);
		expect(listing?.entries).toEqual([
			{ name: "docs/offer.pdf", size: 481_920 },
			{ name: "één.txt", size: 12 },
		]);
		expect(listing?.total).toBe(2);
	});

	it("does not list a file twice when it continues from the volume before", () => {
		const bytes = Uint8Array.from([
			...SIGNATURE_5,
			...main5,
			...fileBlock5("big.iso", 9000, { packed: 100, headerFlags: 0x08 }),
			...fileBlock5("small.txt", 3, { packed: 3 }),
		]);
		expect(listRar(bytes, 10)?.entries.map((entry) => entry.name)).toEqual(["small.txt"]);
	});

	it("says it is locked when the headers are encrypted", () => {
		// The encryption header: a version, flags, a KDF count, a salt and a check value.
		const encryption = block5(4, 0, [0, 0, 15, ...Array.from({ length: 16 }, () => 1)]);
		const listing = listRar(Uint8Array.from([...SIGNATURE_5, ...encryption, 9, 9, 9, 9, 9, 9, 9, 9]), 10);
		expect(listing?.locked).toBe(true);
		expect(listing?.entries).toEqual([]);
	});

	it("stops at a header size that points past the file", () => {
		const bytes = Uint8Array.from([...SIGNATURE_5, ...main5, 0, 0, 0, 0, ...vint(500_000), 2, 0]);
		expect(listRar(bytes, 10)?.entries).toEqual([]);
	});

	it("does not loop on a block that jumps backwards or has no size", () => {
		const bytes = Uint8Array.from([...SIGNATURE_5, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]);
		expect(listRar(bytes, 10)?.total).toBe(0);
	});

	it("keeps the first rows and counts the rest", () => {
		const files = Array.from({ length: 25 }, (_, i) => fileBlock5(`f${i}`, i)).flat();
		const listing = listRar(Uint8Array.from([...SIGNATURE_5, ...main5, ...files, ...end5]), 10);
		expect(listing?.entries).toHaveLength(10);
		expect(listing?.total).toBe(25);
	});
});

/* ------------------------------------------------------------ RAR 4 */

const SIGNATURE_4 = [0x52, 0x61, 0x72, 0x21, 0x1a, 0x07, 0x00];

function u16(value: number): number[] {
	return [value & 0xff, (value >> 8) & 0xff];
}

function u32(value: number): number[] {
	return [value & 0xff, (value >>> 8) & 0xff, (value >>> 16) & 0xff, (value >>> 24) & 0xff];
}

function fileBlock4(name: number[], unpacked: number, options: { packed?: number; flags?: number } = {}): number[] {
	const packed = options.packed ?? 0;
	const flags = 0x8000 | (options.flags ?? 0);
	const fields = [...u32(packed), ...u32(unpacked), 0, ...u32(0), ...u32(0), 29, 0x33, ...u16(name.length), ...u32(0x20), ...name];
	return [0, 0, 0x74, ...u16(flags), ...u16(fields.length + 7), ...fields, ...Array.from({ length: packed }, () => 0xcc)];
}

const text = (value: string) => [...Buffer.from(value, "latin1")];
const main4 = [0, 0, 0x73, ...u16(0), ...u16(13), 0, 0, 0, 0, 0, 0];
const end4 = [0, 0, 0x7b, ...u16(0x4000), ...u16(7)];

describe("rar 4", () => {
	it("lists names and unpacked sizes, jumping over the packed data", () => {
		const bytes = Uint8Array.from([
			...SIGNATURE_4,
			...main4,
			...fileBlock4(text("map"), 0, { flags: 0xe0 }),
			...fileBlock4(text("map\\plan.dwg"), 70_000, { packed: 50 }),
			...fileBlock4(text("a.txt"), 4, { packed: 4 }),
			...end4,
		]);
		const listing = listRar(bytes, 100);
		expect(listing?.entries).toEqual([
			{ name: "map/plan.dwg", size: 70_000 },
			{ name: "a.txt", size: 4 },
		]);
	});

	it("reads a size past 4 GB from the high fields", () => {
		const name = text("big.bin");
		const fields = [...u32(0), ...u32(0), 0, ...u32(0), ...u32(0), 29, 0x33, ...u16(name.length), ...u32(0x20), ...u32(0), ...u32(2), ...name];
		const block = [0, 0, 0x74, ...u16(0x8000 | 0x0100), ...u16(fields.length + 7), ...fields];
		const listing = listRar(Uint8Array.from([...SIGNATURE_4, ...main4, ...block, ...end4]), 10);
		expect(listing?.entries).toEqual([{ name: "big.bin", size: 2 * 2 ** 32 }]);
	});

	it("decodes a unicode name from the plain name and its edits", () => {
		const plain = [...text("cafe"), 0];
		const literal = [...plain, 0x00, 0x00, 0x63, 0x61, 0x66, 0xe9];
		// Flags 0xC0: copy three bytes from the plain name, then one literal.
		const copied = [...plain, 0x00, 0xc0, 0x01, 0xe9];
		for (const name of [literal, copied]) {
			const bytes = Uint8Array.from([...SIGNATURE_4, ...main4, ...fileBlock4(name, 1, { flags: 0x0200 }), ...end4]);
			expect(listRar(bytes, 10)?.entries[0]?.name).toBe("café");
		}
	});

	it("says it is locked when the headers are encrypted", () => {
		const locked = [0, 0, 0x73, ...u16(0x0080), ...u16(13), 0, 0, 0, 0, 0, 0];
		const listing = listRar(Uint8Array.from([...SIGNATURE_4, ...locked, 5, 5, 5, 5, 5, 5, 5, 5, 5]), 10);
		expect(listing?.locked).toBe(true);
	});

	it("stops at a header that points past the file", () => {
		const bytes = Uint8Array.from([...SIGNATURE_4, ...main4, 0, 0, 0x74, ...u16(0x8000), ...u16(60_000), 1, 2, 3]);
		expect(listRar(bytes, 10)?.total).toBe(0);
	});

	it("does not list the part of a file that began in the volume before", () => {
		const bytes = Uint8Array.from([...SIGNATURE_4, ...main4, ...fileBlock4(text("part.bin"), 10, { flags: 0x01 }), ...fileBlock4(text("b"), 1), ...end4]);
		expect(listRar(bytes, 10)?.entries.map((entry) => entry.name)).toEqual(["b"]);
	});
});

describe("rar detection", () => {
	it("knows both signatures and refuses anything else", () => {
		expect(isRarBytes(Uint8Array.from(SIGNATURE_5))).toBe(true);
		expect(isRarBytes(Uint8Array.from(SIGNATURE_4))).toBe(true);
		expect(isRarBytes(Buffer.from("PK\u0003\u0004"))).toBe(false);
		expect(listRar(Buffer.from("Rar? not a rar archive at all"), 10)).toBeNull();
	});
});
