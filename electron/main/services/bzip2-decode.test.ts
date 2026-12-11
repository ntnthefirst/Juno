import { describe, expect, it } from "vitest";
import { isTarBzip2Name, listPlainBzip2, listTarBzip2 } from "./archive-bzip2";
import { BzipError, decodeBzip2, isBzip2Bytes } from "./bzip2-decode";
import { BZ_BOMB, BZ_EMPTY, BZ_PATTERN, BZ_RUNS, BZ_TAR, BZ_TARBOMB, BZ_TEXT, PATTERN, RUNS, TEXT } from "./compressed-fixtures";

function unpack(data: Uint8Array): Buffer {
	const pieces: Uint8Array[] = [];
	decodeBzip2(data, (piece) => {
		pieces.push(piece);
		return true;
	});
	return Buffer.concat(pieces);
}

describe("bzip2 decoder", () => {
	it("recognises the signature and nothing shorter or different", () => {
		expect(isBzip2Bytes(BZ_TEXT)).toBe(true);
		expect(isBzip2Bytes(BZ_TEXT.subarray(0, 8))).toBe(false);
		expect(isBzip2Bytes(Buffer.from("BZh0 and some more bytes after"))).toBe(false);
		expect(isBzip2Bytes(Buffer.from("not bzip2 at all, just words"))).toBe(false);
	});

	it("decodes text, runs and a file of several blocks exactly", () => {
		expect(unpack(BZ_TEXT).equals(TEXT)).toBe(true);
		expect(unpack(BZ_RUNS).equals(RUNS)).toBe(true);
		expect(unpack(BZ_PATTERN).equals(PATTERN)).toBe(true);
	});

	it("decodes an empty file to nothing", () => {
		expect(unpack(BZ_EMPTY).length).toBe(0);
	});

	it("decodes streams joined end to end", () => {
		const joined = Buffer.concat([BZ_TEXT, BZ_RUNS]);
		expect(unpack(joined).equals(Buffer.concat([TEXT, RUNS]))).toBe(true);
	});

	it("ignores padding after the last stream", () => {
		expect(unpack(Buffer.concat([BZ_TEXT, Buffer.alloc(16)])).equals(TEXT)).toBe(true);
	});

	it("gives what was decoded before a truncated file throws", () => {
		const pieces: Uint8Array[] = [];
		const cut = BZ_PATTERN.subarray(0, BZ_PATTERN.length - 60);
		expect(() =>
			decodeBzip2(cut, (piece) => {
				pieces.push(piece);
				return true;
			}),
		).toThrow(BzipError);
		// Whole blocks before the cut came through.
		expect(Buffer.concat(pieces).length).toBeGreaterThan(0);
	});

	it("throws for a file damaged in the middle instead of running on", () => {
		const damaged = Uint8Array.from(BZ_TEXT);
		for (let i = 20; i < damaged.length - 6; i += 1) damaged[i] = (damaged[i] ?? 0) ^ 0xa5;
		expect(() => unpack(damaged)).toThrow(BzipError);
	});

	it("never throws anything but its own error, whatever bytes follow the header", () => {
		let seed = 1;
		for (let round = 0; round < 40; round += 1) {
			const bytes = Uint8Array.from(BZ_TEXT);
			for (let i = 4; i < bytes.length; i += 1) {
				seed = (seed * 1103515245 + 12345) & 0x7fffffff;
				if (seed % 7 === 0) bytes[i] = (seed >> 8) & 0xff;
			}
			try {
				unpack(bytes);
			} catch (error) {
				expect(error).toBeInstanceOf(BzipError);
			}
		}
	});

	it("stops when the sink says so, in the middle of a block that unpacks to tens of megabytes", () => {
		let seen = 0;
		const finished = decodeBzip2(BZ_BOMB, (piece) => {
			seen += piece.length;
			return seen < 1024 * 1024;
		});
		expect(finished).toBe(false);
		expect(seen).toBeLessThan(2 * 1024 * 1024);
	});
});

describe("listing a bzip2", () => {
	it("names a plain .bz2 from its file name and sizes it from what it unpacks to", () => {
		const listing = listPlainBzip2(BZ_TEXT, "export.csv.bz2");
		expect(listing?.entries).toEqual([{ name: "export.csv", size: 5000 }]);
		expect(listing?.partial).toBe(false);
	});

	it("lists an empty file as one file of no bytes", () => {
		expect(listPlainBzip2(BZ_EMPTY, "empty.bz2")?.entries).toEqual([{ name: "empty", size: 0 }]);
	});

	it("lists the files of a .tar.bz2 and leaves the folder out", () => {
		const listing = listTarBzip2(BZ_TAR, 100);
		expect(listing?.entries).toEqual([
			{ name: "docs/readme.txt", size: 1200 },
			{ name: "src/main.c", size: 33 },
		]);
		expect(listing?.total).toBe(2);
		expect(listing?.partial).toBe(false);
	});

	it("knows which names say a tar is inside", () => {
		for (const name of ["a.tar.bz2", "a.TAR.BZ2", "a.tbz2", "a.tbz"]) expect(isTarBzip2Name(name)).toBe(true);
		for (const name of ["a.bz2", "a.tar", "a.csv.bz2"]) expect(isTarBzip2Name(name)).toBe(false);
	});

	it("says no when the bytes are not bzip2, or are bzip2 of something that is not a tar", () => {
		expect(listTarBzip2(Buffer.from("this is only text, long enough to pass for a file"), 10)).toBeNull();
		expect(listPlainBzip2(Buffer.from("this is only text, long enough to pass for a file"), "a.bz2")).toBeNull();
		expect(listTarBzip2(BZ_TEXT, 10)).toBeNull();
	});

	it("lists a truncated .tar.bz2 as far as it was read, and says it is partial, or says no when nothing was", () => {
		// Cut after the data, the list is whole but the file is not.
		expect(listTarBzip2(BZ_TAR.subarray(0, BZ_TAR.length - 10), 10)?.partial).toBe(true);
		expect(listTarBzip2(BZ_TAR.subarray(0, 30), 10)).toBeNull();
		const cutPlain = listPlainBzip2(BZ_PATTERN.subarray(0, BZ_PATTERN.length - 60), "pattern.bz2");
		expect(cutPlain?.partial).toBe(true);
		expect(cutPlain?.entries[0]?.size).toBeGreaterThan(0);
		expect(listPlainBzip2(BZ_TEXT.subarray(0, 20), "a.bz2")).toBeNull();
	});

	it("stops a decompression bomb at the ceiling and says the count is a floor", () => {
		const started = Date.now();
		const listing = listPlainBzip2(BZ_BOMB, "zeros.bz2", 4 * 1024 * 1024);
		expect(Date.now() - started).toBeLessThan(5000);
		expect(listing?.partial).toBe(true);
		expect(listing?.entries[0]?.name).toBe("zeros");
		expect(listing?.entries[0]?.size).toBeGreaterThan(4 * 1024 * 1024);
		expect(listing?.entries[0]?.size).toBeLessThan(6 * 1024 * 1024);
	});

	it("stops a tar whose one file is far larger than the ceiling, and says the list is partial", () => {
		const listing = listTarBzip2(BZ_TARBOMB, 10, 4 * 1024 * 1024);
		expect(listing?.partial).toBe(true);
		expect(listing?.entries).toEqual([{ name: "big.bin", size: 1024 * 1024 * 1024 }]);
	});
});
