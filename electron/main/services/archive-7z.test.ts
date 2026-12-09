import { describe, expect, it } from "vitest";
import { is7zBytes, list7z } from "./archive-7z";

/** A 7-Zip NUMBER, for the sizes a test needs. */
function num(value: number): number[] {
	if (value < 0x80) return [value];
	if (value < 0x4000) return [0x80 | (value >> 8), value & 0xff];
	if (value >= 0x400000) return [0xf0, value & 0xff, (value >>> 8) & 0xff, (value >>> 16) & 0xff, (value >>> 24) & 0xff];
	return [0xc0 | (value >> 16), value & 0xff, (value >> 8) & 0xff];
}

function utf16(name: string): number[] {
	return [...Buffer.from(`${name}\0`, "utf16le")];
}

interface FileSpec {
	name: string;
	/** Absent for a folder or an empty file. */
	size?: number;
	dir?: boolean;
	attributes?: number;
}

/** The files section for the given list, with the properties 7-Zip writes. */
function filesInfo(files: FileSpec[], withAttributes = false): number[] {
	const out = [0x05, ...num(files.length)];
	const empty = files.map((file) => file.size === undefined);
	if (empty.some(Boolean)) {
		const bits = packBits(empty);
		out.push(0x0e, ...num(bits.length), ...bits);
		const emptyFiles = files.filter((file) => file.size === undefined).map((file) => !file.dir);
		const fileBits = packBits(emptyFiles);
		out.push(0x0f, ...num(fileBits.length), ...fileBits);
	}
	const names = files.flatMap((file) => utf16(file.name));
	out.push(0x11, ...num(names.length + 1), 0, ...names);
	if (withAttributes) {
		const attributes = files.flatMap((file) => [file.attributes ?? 0x20, 0, 0, 0]);
		out.push(0x15, ...num(attributes.length + 2), 1, 0, ...attributes);
	}
	out.push(0x00);
	return out;
}

function packBits(bits: boolean[]): number[] {
	const out: number[] = [];
	for (let i = 0; i < bits.length; i += 8) {
		let byte = 0;
		for (let j = 0; j < 8; j += 1) if (bits[i + j]) byte |= 0x80 >> j;
		out.push(byte);
	}
	return out;
}

/** The header of a solid archive with one folder holding every file with data. */
function plainHeader(files: FileSpec[], packSize = 10, withAttributes = false): number[] {
	const sizes = files.filter((file) => file.size !== undefined).map((file) => file.size ?? 0);
	const total = sizes.reduce((sum, size) => sum + size, 0);
	return [
		0x01,
		0x04,
		0x06, ...num(0), ...num(1), 0x09, ...num(packSize), 0x00,
		0x07, 0x0b, ...num(1), 0, ...num(1), 0x23, 3, 1, 1, ...num(5), 0x5d, 0, 0, 1, 0, 0x0c, ...num(total), 0x00,
		0x08, 0x0d, ...num(sizes.length), 0x09, ...sizes.slice(0, -1).flatMap((size) => num(size)), 0x00,
		0x00,
		...filesInfo(files, withAttributes),
		0x00,
	];
}

function signatureHeader(nextOffset: number, nextSize: number): number[] {
	const head = Buffer.alloc(32);
	Buffer.from([0x37, 0x7a, 0xbc, 0xaf, 0x27, 0x1c, 0, 4]).copy(head);
	head.writeUInt32LE(nextOffset, 12);
	head.writeUInt32LE(nextSize, 20);
	return [...head];
}

/** An archive: the signature header, some packed data, then the header. */
function archive(header: number[], packed = 10): Uint8Array {
	return Uint8Array.from([...signatureHeader(packed, header.length), ...Array.from({ length: packed }, () => 0xab), ...header]);
}

const FILES: FileSpec[] = [
	{ name: "contracts", dir: true },
	{ name: "contracts/offer.pdf", size: 4096 },
	{ name: "notes.txt", size: 21 },
	{ name: "empty.txt" },
	{ name: "één groot.bin", size: 300_000 },
];

const EXPECTED = [
	{ name: "contracts/offer.pdf", size: 4096 },
	{ name: "notes.txt", size: 21 },
	{ name: "empty.txt", size: 0 },
	{ name: "één groot.bin", size: 300_000 },
];

describe("7z", () => {
	it("lists names and sizes from a plain header, leaving folders out", () => {
		const listing = list7z(archive(plainHeader(FILES)), 100);
		expect(listing?.entries).toEqual(EXPECTED);
		expect(listing?.total).toBe(4);
		expect(listing?.locked).toBe(false);
	});

	it("leaves out a file that carries the directory attribute", () => {
		const files: FileSpec[] = [{ name: "a", size: 1, attributes: 0x10 }, { name: "b", size: 2 }];
		expect(list7z(archive(plainHeader(files, 10, true)), 10)?.entries).toEqual([{ name: "b", size: 2 }]);
	});

	it("keeps the first rows and counts the rest", () => {
		const files: FileSpec[] = Array.from({ length: 40 }, (_, i) => ({ name: `f${i}.txt`, size: i + 1 }));
		const listing = list7z(archive(plainHeader(files)), 10);
		expect(listing?.entries).toHaveLength(10);
		expect(listing?.total).toBe(40);
		expect(listing?.entries[9]).toEqual({ name: "f9.txt", size: 10 });
	});

	it("lists an empty archive", () => {
		const empty = Uint8Array.from(signatureHeader(0, 0));
		expect(list7z(empty, 10)).toEqual({ entries: [], total: 0, partial: false, locked: false });
	});

	/** The description of a header stored in one folder, which `kEncodedHeader` points at. */
	function encoded(coder: number[], packSize: number, unpackSize: number): number[] {
		return [0x17, 0x06, ...num(0), ...num(1), 0x09, ...num(packSize), 0x00, 0x07, 0x0b, ...num(1), 0, ...num(1), ...coder, 0x0c, ...num(unpackSize), 0x00, 0x00];
	}

	function wrapped(header: number[], coder: number[], stored: number[]): Uint8Array {
		const description = encoded(coder, stored.length, header.length);
		const head = signatureHeader(stored.length, description.length);
		return Uint8Array.from([...head, ...stored, ...description]);
	}

	it("reads a header stored with the copy coder", () => {
		const header = plainHeader(FILES);
		expect(list7z(wrapped(header, [0x01, 0x00], header), 100)?.entries).toEqual(EXPECTED);
	});

	it("reads a header stored as LZMA2 chunks", () => {
		const header = plainHeader(FILES);
		const half = Math.floor(header.length / 2);
		const chunk = (bytes: number[]) => [0x01, (bytes.length - 1) >> 8, (bytes.length - 1) & 0xff, ...bytes];
		const stored = [...chunk(header.slice(0, half)), ...chunk(header.slice(half)), 0x00];
		expect(list7z(wrapped(header, [0x21, 0x21, 1, 0x18], stored), 100)?.entries).toEqual(EXPECTED);
	});

	it("reads a header stored as LZMA", () => {
		const header = plainHeader(FILES);
		const stored = [...Buffer.from(LZMA_HEADER_HEX, "hex")];
		expect(header.length).toBe(LZMA_HEADER_LENGTH);
		expect(list7z(wrapped(header, [0x23, 3, 1, 1, ...num(5), 0x5d, 0, 0, 1, 0], stored), 100)?.entries).toEqual(EXPECTED);
	});

	it("says it is locked when the header is encrypted", () => {
		const aes = [0x24, 6, 0xf1, 7, 1, ...num(5), 1, 2, 3, 4, 5];
		const bytes = wrapped(plainHeader(FILES), aes, Array.from({ length: 48 }, () => 7));
		const listing = list7z(bytes, 10);
		expect(listing?.locked).toBe(true);
		expect(listing?.entries).toEqual([]);
	});

	it("gives nothing for a header that is cut short or wrong", () => {
		const whole = archive(plainHeader(FILES));
		expect(list7z(whole.subarray(0, whole.length - 20), 10)).toBeNull();
		const wrong = Uint8Array.from(whole);
		wrong[wrong.length - 1] = 0x7f;
		expect(list7z(wrong, 10)).toBeNull();
		expect(list7z(Uint8Array.from([...signatureHeader(0, 99), 1, 2, 3]), 10)).toBeNull();
	});

	it("refuses a header that claims to unpack to an enormous size", () => {
		const header = plainHeader(FILES);
		const bytes = wrapped(header, [0x01, 0x00], header);
		const description = encoded([0x01, 0x00], header.length, 2 ** 31);
		const huge = Uint8Array.from([...signatureHeader(header.length, description.length), ...header, ...description]);
		expect(bytes.length).toBeGreaterThan(0);
		expect(list7z(huge, 10)).toBeNull();
	});

	it("knows the signature", () => {
		expect(is7zBytes(Uint8Array.from(signatureHeader(0, 0)))).toBe(true);
		expect(is7zBytes(Buffer.from("PK\u0003\u0004 and the rest of a zip, padded out to a header size"))).toBe(false);
	});
});

const LZMA_HEADER_LENGTH = 179;
const LZMA_HEADER_HEX =
	"0000813307ae0fce6f565efa0dfa26663dcbb8bba6b3408e34af9f05434bd5d83567d987832cedad99996557832ae933ebcf1ef2773a511fa42bf0a557351bf3f1f894baadf8c03b8739641d64f4ac1ce6b1009bb478e2df9bdd4daa897b3fee116069a30ec5670d4c8810df3c4742460469100f96da20c95b279fffde548000";
