/**
 * The archives other than a ZIP, through the preview the window and an agent
 * both use: a TAR, a GZip, a RAR and a 7-Zip archive come back as the same
 * table of names and sizes, and the ones Juno cannot read come back with a
 * sentence.
 */
import { gzipSync } from "node:zlib";
import { afterEach, describe, expect, it } from "vitest";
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
	it("knows every archive it lists as one family, and leaves bz2 and xz to say why not", () => {
		for (const name of ["a.7z", "a.rar", "a.tar", "a.gz", "a.tgz", "a.tar.gz", "a.zip"]) expect(familyOf(name)).toBe("archive");
		expect(familyOf("a.bz2")).toBe("other");
		expect(unshownReason("a.xz")).toContain("another kind");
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
