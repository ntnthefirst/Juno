/**
 * The archives other than a ZIP, through the preview the window and an agent
 * both use: a TAR, a GZip, a RAR and a 7-Zip archive come back as the same
 * table of names and sizes, and the ones Juno cannot read come back with a
 * sentence.
 */
import { gzipSync } from "node:zlib";
import { afterEach, describe, expect, it } from "vitest";
import { BZ_BOMB, BZ_TAR, BZ_TEXT, XZ_TAR, XZ_TEXT } from "./compressed-fixtures";
import { familyOf, unshownReason } from "./file-kind";
import { freshDb } from "./file-fixtures";
import { configurePreview, preview as previewIn, previewForAgent as agentPreviewIn } from "./file-preview";

const db = freshDb();
const preview = (source: Parameters<typeof previewIn>[0]) => previewIn(source, db);
const previewForAgent = (source: Parameters<typeof agentPreviewIn>[0]) => agentPreviewIn(source, db);

afterEach(() => configurePreview(null));

function bytes(fileName: string, data: Uint8Array) {
	return { kind: "bytes" as const, fileName, data };
}

function tarFile(name: string, size: number): Buffer {
	const header = Buffer.alloc(512);
	header.write(name, 0, "utf8");
	header.write("0000644\0", 100, "latin1");
	header.write(`${size.toString(8).padStart(11, "0")}\0`, 124, "latin1");
	header.write("        ", 148, "latin1");
	header.write("0", 156, "latin1");
	header.write("ustar\0" + "00", 257, "latin1");
	let sum = 0;
	for (const byte of header) sum += byte;
	header.write(`${sum.toString(8).padStart(6, "0")}\0 `, 148, "latin1");
	return Buffer.concat([header, Buffer.alloc(Math.ceil(size / 512) * 512)]);
}

const TAR = Buffer.concat([tarFile("site/index.html", 1536), tarFile("site/logo.png", 20), Buffer.alloc(1024)]);

/** A RAR 5 archive of one file, built from its block layout. */
const RAR5 = Uint8Array.from([
	0x52, 0x61, 0x72, 0x21, 0x1a, 0x07, 0x01, 0x00,
	// Main header.
	0, 0, 0, 0, 3, 1, 0, 0,
	// File header: type, flags, file flags (a CRC follows), size 2048, attributes, CRC, compression, host, name "a.txt".
	0, 0, 0, 0, 18, 2, 0, 0x04, 0x80, 0x10, 0x20, 1, 2, 3, 4, 0, 1, 5, 0x61, 0x2e, 0x74, 0x78, 0x74,
]);

describe("archives in the preview", () => {
	it("knows every archive it lists as one family", () => {
		for (const name of ["a.7z", "a.rar", "a.tar", "a.gz", "a.tgz", "a.tar.gz", "a.zip", "a.bz2", "a.tar.bz2", "a.tbz2", "a.xz", "a.tar.xz", "a.txz"]) {
			expect(familyOf(name)).toBe("archive");
		}
		expect(unshownReason("a.xz")).toContain("no preview");
	});

	it("lists a TAR as the table a ZIP gets", async () => {
		const shown = await preview(bytes("site.tar", TAR));
		expect(shown.kind).toBe("table");
		if (shown.kind !== "table") return;
		expect(shown.sheets[0]?.name).toBe("site");
		expect(shown.sheets[0]?.rows).toEqual([
			["Name", "Size"],
			["site/index.html", "1.5 KB"],
			["site/logo.png", "20 bytes"],
		]);
	});

	it("lists a tar.gz, and names the sheet without both extensions", async () => {
		const shown = await preview(bytes("site.tar.gz", gzipSync(TAR)));
		expect(shown.kind).toBe("table");
		if (shown.kind !== "table") return;
		expect(shown.sheets[0]?.name).toBe("site");
		expect(shown.sheets[0]?.rows).toHaveLength(3);
	});

	it("shows a plain gz as one row", async () => {
		const shown = await preview(bytes("export.csv.gz", gzipSync(Buffer.alloc(4000, 0x61))));
		expect(shown.kind).toBe("table");
		if (shown.kind !== "table") return;
		expect(shown.sheets[0]?.rows).toEqual([
			["Name", "Size"],
			["export.csv", "3.9 KB"],
		]);
	});

	it("lists a tar.bz2 and a tar.xz as the table a tar.gz gets", async () => {
		for (const [name, data] of [
			["site.tar.bz2", BZ_TAR],
			["site.txz", XZ_TAR],
		] as const) {
			const shown = await preview(bytes(name, data));
			expect(shown.kind).toBe("table");
			if (shown.kind !== "table") return;
			expect(shown.sheets[0]?.name).toBe("site");
			expect(shown.sheets[0]?.rows).toEqual([
				["Name", "Size"],
				["docs/readme.txt", "1.2 KB"],
				["src/main.c", "33 bytes"],
			]);
		}
	});

	it("shows a plain bz2 and a plain xz as one row", async () => {
		for (const [name, data] of [
			["export.csv.bz2", BZ_TEXT],
			["export.csv.xz", XZ_TEXT],
		] as const) {
			const shown = await preview(bytes(name, data));
			expect(shown.kind).toBe("table");
			if (shown.kind !== "table") return;
			expect(shown.sheets[0]?.rows).toEqual([
				["Name", "Size"],
				["export.csv", "4.9 KB"],
			]);
		}
	});

	it("counts a 100 MB bzip2 whole while it is under the ceiling", async () => {
		const shown = await preview(bytes("zeros.bz2", BZ_BOMB));
		expect(shown.kind).toBe("table");
		if (shown.kind !== "table") return;
		expect(shown.sheets[0]?.truncatedRows).toBe(false);
		expect(shown.sheets[0]?.rows[1]).toEqual(["zeros", "100 MB"]);
	});

	it("falls back with a sentence for a bzip2 or xz file that is damaged", async () => {
		for (const name of ["kapot.bz2", "kapot.tar.xz", "kapot.xz"]) {
			const shown = await preview(bytes(name, new Uint8Array(200).fill(5)));
			expect(shown).toMatchObject({ kind: "none", reason: "This archive could not be read. Open it to see what is inside." });
		}
	});

	it("gives an agent the files of a tar.xz", async () => {
		const given = await previewForAgent(bytes("site.tar.xz", XZ_TAR));
		expect(given.kind).toBe("table");
		expect(given.sheets?.[0]?.rows[1]).toEqual(["docs/readme.txt", "1.2 KB"]);
	});

	it("lists a RAR from its block headers", async () => {
		const shown = await preview(bytes("offerte.rar", RAR5));
		expect(shown.kind).toBe("table");
		if (shown.kind !== "table") return;
		expect(shown.sheets[0]?.rows).toEqual([
			["Name", "Size"],
			["a.txt", "2.0 KB"],
		]);
	});

	it("falls back with a sentence for an archive it cannot read", async () => {
		const shown = await preview(bytes("kapot.7z", new Uint8Array(200).fill(5)));
		expect(shown).toMatchObject({ kind: "none", reason: "This archive could not be read. Open it to see what is inside." });
	});

	it("says a RAR is locked when its headers are encrypted", async () => {
		const locked = Uint8Array.from([0x52, 0x61, 0x72, 0x21, 0x1a, 0x07, 0x01, 0x00, 0, 0, 0, 0, 4, 4, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]);
		const shown = await preview(bytes("geheim.rar", locked));
		expect(shown).toMatchObject({ kind: "none", reason: "This RAR archive is locked with a password." });
	});

	it("gives an agent the same names and sizes", async () => {
		const given = await previewForAgent(bytes("site.tar", TAR));
		expect(given.kind).toBe("table");
		expect(given.sheets?.[0]?.rows[1]).toEqual(["site/index.html", "1.5 KB"]);
	});
});
