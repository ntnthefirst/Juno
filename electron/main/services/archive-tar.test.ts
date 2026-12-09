import { deflateRawSync, gzipSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import { listPlainGzip, listTarGzip } from "./archive-gzip";
import { listTar } from "./archive-tar";

function octal(value: number, length: number): string {
	return `${value.toString(8).padStart(length - 1, "0")}\0`;
}

interface TarOptions {
	type?: string;
	prefix?: string;
	ustar?: boolean;
	/** Writes the size as a base-256 number, the way a header does for a file past 8 GB. */
	base256?: boolean;
}

/** One 512-byte header, with a valid checksum. */
function header(name: string, size: number, options: TarOptions = {}): Buffer {
	const block = Buffer.alloc(512);
	block.write(name, 0, "utf8");
	block.write(octal(0o644, 8), 100, "latin1");
	if (options.base256) {
		block[124] = 0x80;
		block.writeBigUInt64BE(BigInt(size), 128);
	} else {
		block.write(octal(size, 12), 124, "latin1");
	}
	block.write(octal(0, 12), 136, "latin1");
	block.write(" ".repeat(8), 148, "latin1");
	block.write(options.type ?? "0", 156, "latin1");
	if (options.ustar !== false) block.write("ustar\0" + "00", 257, "latin1");
	if (options.prefix) block.write(options.prefix, 345, "utf8");
	let sum = 0;
	for (const byte of block) sum += byte;
	block.write(`${sum.toString(8).padStart(6, "0")}\0 `, 148, "latin1");
	return block;
}

function padded(data: Buffer): Buffer {
	return Buffer.concat([data, Buffer.alloc((512 - (data.length % 512)) % 512)]);
}

/** A file: its header, then data of the stated size. Sizes only matter when the data is real, so the data is zeros. */
function file(name: string, size: number, options?: TarOptions): Buffer {
	return Buffer.concat([header(name, size, options), padded(Buffer.alloc(size, 0x61))]);
}

const END = Buffer.alloc(1024);

function tar(...parts: Buffer[]): Buffer {
	return Buffer.concat([...parts, END]);
}

describe("tar", () => {
	it("lists files and leaves folders out", () => {
		const bytes = tar(header("docs/", 0, { type: "5" }), file("docs/a.txt", 700), file("b.bin", 5), header("link", 0, { type: "2" }));
		const listing = listTar(bytes, 100);
		expect(listing?.entries).toEqual([
			{ name: "docs/a.txt", size: 700 },
			{ name: "b.bin", size: 5 },
		]);
		expect(listing?.total).toBe(2);
		expect(listing?.locked).toBe(false);
	});

	it("takes a long name from a GNU L entry", () => {
		const long = `${"deep/".repeat(40)}file.txt`;
		const bytes = tar(header("././@LongLink", long.length + 1, { type: "L" }), padded(Buffer.from(`${long}\0`)), file("short", 3));
		expect(listTar(bytes, 10)?.entries[0]).toEqual({ name: long, size: 3 });
	});

	it("takes the path and size from a pax header", () => {
		const record = (key: string, value: string) => {
			const body = ` ${key}=${value}\n`;
			// The length counts its own digits and is in bytes.
			const bytes = Buffer.byteLength(body);
			let length = bytes + 1;
			while (String(length).length + bytes !== length) length = String(length).length + bytes;
			return `${length}${body}`;
		};
		const pax = Buffer.from(record("path", "ünï/code.txt") + record("size", "1536"));
		const bytes = tar(header("PaxHeader/x", pax.length, { type: "x" }), padded(pax), header("short", 0), padded(Buffer.alloc(1536)));
		expect(listTar(bytes, 10)?.entries).toEqual([{ name: "ünï/code.txt", size: 1536 }]);
		expect(listTar(bytes, 10)?.total).toBe(1);
	});

	it("ignores a global pax header", () => {
		const data = Buffer.from("30 comment=for the whole file\n");
		const bytes = tar(header("pax_global_header", data.length, { type: "g" }), padded(data), file("x.txt", 1));
		expect(listTar(bytes, 10)?.entries).toEqual([{ name: "x.txt", size: 1 }]);
	});

	it("joins the ustar prefix to the name", () => {
		const bytes = tar(file("leaf.txt", 1, { prefix: "some/dir" }));
		expect(listTar(bytes, 10)?.entries[0]?.name).toBe("some/dir/leaf.txt");
	});

	it("reads a size written as a base-256 number without walking its data", () => {
		// The header claims 5 GB; the rest of the bytes are only the end marker.
		const bytes = Buffer.concat([header("huge.iso", 5 * 1024 ** 3, { base256: true }), END]);
		expect(listTar(bytes, 10)?.entries).toEqual([{ name: "huge.iso", size: 5 * 1024 ** 3 }]);
	});

	it("keeps the first rows and counts the rest", () => {
		const bytes = tar(...Array.from({ length: 30 }, (_, i) => file(`f${i}.txt`, 1)));
		const listing = listTar(bytes, 10);
		expect(listing?.entries).toHaveLength(10);
		expect(listing?.total).toBe(30);
	});

	it("turns control characters in a name into spaces", () => {
		const bytes = tar(file("a\u0007b.txt", 1));
		expect(listTar(bytes, 10)?.entries[0]?.name).toBe("a b.txt");
	});

	it("says nothing for bytes that are not a tar", () => {
		expect(listTar(new Uint8Array(2000).fill(7), 10)).toBeNull();
		expect(listTar(Buffer.from("tiny"), 10)).toBeNull();
	});

	it("lists what a cut tar still has", () => {
		const whole = tar(file("a.txt", 2000), file("b.txt", 2000));
		const cut = whole.subarray(0, 512 + 2048 + 512 + 100);
		expect(listTar(cut, 10)?.entries.map((entry) => entry.name)).toEqual(["a.txt", "b.txt"]);
	});

	it("stops at a header that fails its checksum", () => {
		const broken = Buffer.from(file("b.txt", 1));
		broken[0] = 0x7a;
		const listing = listTar(tar(file("a.txt", 1), broken), 10);
		expect(listing?.entries.map((entry) => entry.name)).toEqual(["a.txt"]);
	});
});

describe("gzip", () => {
	it("lists a tgz by inflating only the headers", async () => {
		const bytes = gzipSync(tar(header("d/", 0, { type: "5" }), file("d/a.txt", 3000), file("b.txt", 9)));
		const listing = await listTarGzip(bytes, 10);
		expect(listing?.entries).toEqual([
			{ name: "d/a.txt", size: 3000 },
			{ name: "b.txt", size: 9 },
		]);
		expect(listing?.partial).toBe(false);
	});

	it("lists a tar stream that arrives in many chunks", async () => {
		const files = Array.from({ length: 200 }, (_, i) => file(`dir/file-${i}.txt`, 2500 + i));
		const listing = await listTarGzip(gzipSync(tar(...files)), 5);
		expect(listing?.total).toBe(200);
		expect(listing?.entries).toHaveLength(5);
		expect(listing?.entries[3]).toEqual({ name: "dir/file-3.txt", size: 2503 });
	});

	it("stops at the ceiling and says the list is partial", async () => {
		const files = Array.from({ length: 50 }, (_, i) => file(`f${i}.txt`, 100_000));
		const listing = await listTarGzip(gzipSync(tar(...files)), 100, 1_000_000);
		expect(listing?.partial).toBe(true);
		expect(listing?.total).toBeLessThan(50);
		expect(listing?.total).toBeGreaterThan(0);
	});

	it("keeps what it read from a damaged stream", async () => {
		const bytes = gzipSync(tar(file("a.txt", 5), file("b.txt", 40_000)));
		const damaged = bytes.subarray(0, bytes.length - 12);
		const listing = await listTarGzip(Buffer.concat([damaged, Buffer.alloc(30, 9)]), 10);
		expect(listing?.entries[0]?.name).toBe("a.txt");
	});

	it("gives nothing for a gzip that holds no tar", async () => {
		expect(await listTarGzip(gzipSync(Buffer.from("just some words, not a tar".repeat(40))), 10)).toBeNull();
		expect(await listTarGzip(Buffer.from("not gzip at all, not gzip at all"), 10)).toBeNull();
	});

	/** A gzip written by hand, because zlib leaves the name out. */
	function gzipWithName(name: string | null, content: Buffer): Buffer {
		const head = Buffer.from([0x1f, 0x8b, 8, name ? 8 : 0, 0, 0, 0, 0, 0, 3]);
		const trailer = Buffer.alloc(8);
		trailer.writeUInt32LE(content.length, 4);
		return Buffer.concat([head, name ? Buffer.from(`${name}\0`) : Buffer.alloc(0), deflateRawSync(content), trailer]);
	}

	it("shows a plain gz as one row named from its header", () => {
		const listing = listPlainGzip(gzipWithName("report.csv", Buffer.alloc(5000, 0x61)), "export.gz");
		expect(listing?.entries).toEqual([{ name: "report.csv", size: 5000 }]);
		expect(listing?.total).toBe(1);
	});

	it("names a plain gz after the file when the header has no name", () => {
		const listing = listPlainGzip(gzipWithName(null, Buffer.alloc(77, 0x61)), "notes.txt.gz");
		expect(listing?.entries).toEqual([{ name: "notes.txt", size: 77 }]);
	});

	it("refuses a plain gz that is not gzip", () => {
		expect(listPlainGzip(Buffer.from("PK\u0003\u0004 not gzip, not gzip"), "x.gz")).toBeNull();
	});
});
