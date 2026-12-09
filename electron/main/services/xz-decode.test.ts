import { describe, expect, it } from "vitest";
import { isTarXzName, listPlainXz, listTarXz } from "./archive-xz";
import {
	BZ_TEXT,
	lcg,
	PATTERN,
	slideContents,
	TEXT,
	XZ_BCJ,
	XZ_BLOCKS,
	XZ_BOMB,
	XZ_NOCHECK,
	XZ_SHA,
	XZ_SLIDE,
	XZ_STORED,
	XZ_TAR,
	XZ_TARBOMB,
	XZ_TEXT,
} from "./compressed-fixtures";
import { LzmaError } from "./lzma-decode";
import { decodeXz, isXzBytes, XzError, xzUnpackedSize } from "./xz-decode";

function unpack(data: Uint8Array): Buffer {
	const pieces: Uint8Array[] = [];
	decodeXz(data, (piece) => {
		pieces.push(piece);
		return true;
	});
	return Buffer.concat(pieces);
}

describe("xz container", () => {
	it("recognises the signature", () => {
		expect(isXzBytes(XZ_TEXT)).toBe(true);
		expect(isXzBytes(BZ_TEXT)).toBe(false);
		expect(isXzBytes(XZ_TEXT.subarray(0, 20))).toBe(false);
	});

	it("decodes text, several blocks and a stored chunk exactly", () => {
		expect(unpack(XZ_TEXT).equals(TEXT)).toBe(true);
		expect(unpack(XZ_BLOCKS).equals(PATTERN)).toBe(true);
		expect(unpack(XZ_STORED).equals(Buffer.from(lcg(600, 99)))).toBe(true);
	});

	it("skips a check of every size it may carry without verifying it", () => {
		expect(unpack(XZ_NOCHECK).equals(TEXT)).toBe(true);
		expect(unpack(XZ_SHA).equals(TEXT)).toBe(true);
	});

	it("decodes a stream far longer than its window, which slides as it goes", () => {
		expect(unpack(XZ_SLIDE).equals(slideContents())).toBe(true);
	});

	it("decodes streams joined end to end, with padding between", () => {
		const joined = Buffer.concat([XZ_TEXT, Buffer.alloc(8), XZ_STORED]);
		expect(unpack(joined).equals(Buffer.concat([TEXT, Buffer.from(lcg(600, 99))]))).toBe(true);
		expect(xzUnpackedSize(joined)).toBe(5600);
	});

	it("refuses a filter other than LZMA2", () => {
		expect(() => unpack(XZ_BCJ)).toThrow(XzError);
	});

	it("refuses a dictionary larger than it will hold", () => {
		const big = Uint8Array.from(XZ_TEXT);
		// The LZMA2 filter in the block header: id 0x21, one property byte. 40 asks for 4 GB.
		const at = big.findIndex((byte, index) => byte === 0x21 && big[index + 1] === 0x01 && index < 40);
		expect(at).toBeGreaterThan(0);
		big[at + 2] = 40;
		expect(() => unpack(big)).toThrow(XzError);
	});

	it("gives what was decoded before a truncated file throws", () => {
		const pieces: Uint8Array[] = [];
		const cut = XZ_SLIDE.subarray(0, XZ_SLIDE.length - 20);
		expect(() =>
			decodeXz(cut, (piece) => {
				pieces.push(piece);
				return true;
			}),
		).toThrow();
		const got = Buffer.concat(pieces);
		expect(got.length).toBeGreaterThan(0);
		expect(got.equals(slideContents().subarray(0, got.length))).toBe(true);
	});

	it("never throws anything but its own errors, whatever the compressed bytes are", () => {
		let seed = 3;
		for (let round = 0; round < 40; round += 1) {
			const bytes = Uint8Array.from(XZ_TEXT);
			for (let i = 12; i < bytes.length - 24; i += 1) {
				seed = (seed * 1103515245 + 12345) & 0x7fffffff;
				if (seed % 6 === 0) bytes[i] = (seed >> 8) & 0xff;
			}
			try {
				unpack(bytes);
			} catch (error) {
				expect(error instanceof XzError || error instanceof LzmaError).toBe(true);
			}
		}
	});

	it("stops when the sink says so", () => {
		let seen = 0;
		const finished = decodeXz(XZ_BOMB, (piece) => {
			seen += piece.length;
			return seen < 1024 * 1024;
		});
		expect(finished).toBe(false);
		expect(seen).toBeLessThan(4 * 1024 * 1024 + 1);
	});
});

describe("the size an xz states", () => {
	it("adds up the index without unpacking", () => {
		expect(xzUnpackedSize(XZ_TEXT)).toBe(5000);
		expect(xzUnpackedSize(XZ_BLOCKS)).toBe(300000);
		expect(xzUnpackedSize(XZ_BOMB)).toBe(64 * 1024 * 1024);
	});

	it("says null for a file whose end is not an index", () => {
		expect(xzUnpackedSize(XZ_TEXT.subarray(0, XZ_TEXT.length - 6))).toBeNull();
		expect(xzUnpackedSize(Buffer.concat([XZ_TEXT.subarray(0, 40), Buffer.alloc(60, 7)]))).toBeNull();
	});
});

describe("listing an xz", () => {
	it("names a plain .xz from its file name and sizes it from the index", () => {
		const listing = listPlainXz(XZ_TEXT, "export.csv.xz");
		expect(listing?.entries).toEqual([{ name: "export.csv", size: 5000 }]);
		expect(listing?.partial).toBe(false);
	});

	it("lists a 64 MB bomb as one file of 64 MB without unpacking it", () => {
		const started = Date.now();
		expect(listPlainXz(XZ_BOMB, "zeros.xz")?.entries[0]?.size).toBe(64 * 1024 * 1024);
		expect(Date.now() - started).toBeLessThan(500);
	});

	it("lists the files of a .tar.xz and leaves the folder out", () => {
		const listing = listTarXz(XZ_TAR, 100);
		expect(listing?.entries).toEqual([
			{ name: "docs/readme.txt", size: 1200 },
			{ name: "src/main.c", size: 33 },
		]);
		expect(listing?.partial).toBe(false);
	});

	it("knows which names say a tar is inside", () => {
		for (const name of ["a.tar.xz", "a.TAR.XZ", "a.txz"]) expect(isTarXzName(name)).toBe(true);
		for (const name of ["a.xz", "a.tar", "a.csv.xz"]) expect(isTarXzName(name)).toBe(false);
	});

	it("says no for bytes that are not xz, not a tar, or not a filter Juno reads", () => {
		expect(listTarXz(BZ_TEXT, 10)).toBeNull();
		expect(listPlainXz(BZ_TEXT, "a.xz")).toBeNull();
		expect(listTarXz(XZ_TEXT, 10)).toBeNull();
		expect(listTarXz(XZ_BCJ, 10)).toBeNull();
	});

	it("says no for a truncated file when nothing could be read", () => {
		expect(listTarXz(XZ_TAR.subarray(0, 40), 10)).toBeNull();
		expect(listPlainXz(XZ_TEXT.subarray(0, 60), "a.xz")).toBeNull();
	});

	it("stops a tar whose one file is far larger than the ceiling, and says the list is partial", () => {
		const started = Date.now();
		const listing = listTarXz(XZ_TARBOMB, 10, 4 * 1024 * 1024);
		expect(Date.now() - started).toBeLessThan(5000);
		expect(listing?.partial).toBe(true);
		expect(listing?.entries).toEqual([{ name: "big.bin", size: 1024 * 1024 * 1024 }]);
	});
});
