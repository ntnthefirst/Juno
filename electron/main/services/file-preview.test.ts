/**
 * Previews (decision 76) from files made in the test: a source of each kind
 * comes back as the shape the window draws, and what `app://preview/` serves
 * carries the policy that keeps it inert.
 */
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeAll, describe, expect, it } from "vitest";
import type { FilePreview } from "../../shared/types";
import { parseCsv } from "./csv";
import { importFile } from "./document-import";
import { configureDocumentStorage, remove as removeDocument } from "./documents";
import { familyOf, readableFileName, zipEntrySizes } from "./file-kind";
import {
	AGREEMENT,
	bomb,
	docxBytes,
	freshDb,
	iworkBytes,
	JPEG_BYTES,
	PNG_BYTES,
	textPdf,
	xlsxBytes,
} from "./file-fixtures";
import {
	configurePreview,
	forgetPreviews,
	iworkPicture,
	MAX_HELD_BYTES,
	preview,
	PREVIEW_BATCH,
	previewForAgent,
	readForAgent,
	sanitiseDocumentHtml,
	servePreview,
} from "./file-preview";
import { leadingBytes, readableText, readSheets } from "./file-text";
import { extractText } from "./pdf-text";

// pdf.js and ExcelJS are loaded the first time they are used, and each load
// takes seconds on a busy machine. Paid once here, so each test's own limit
// measures what the test does.
beforeAll(async () => {
	await extractText(new Uint8Array());
	await readSheets(await xlsxBytes({ Warm: [["up"]] }), "warm.xlsx");
}, 120_000);

afterEach(() => configurePreview(null));

function bytes(fileName: string, data: Uint8Array | string) {
	return { kind: "bytes" as const, fileName, data: typeof data === "string" ? new Uint8Array(Buffer.from(data)) : data };
}

function served(result: FilePreview) {
	if (!("url" in result)) throw new Error(`No address for a ${result.kind} preview.`);
	const token = result.url.replace("app://preview/", "");
	return servePreview(token);
}

describe("reading a CSV", () => {
	it("keeps quoted separators, doubled quotes and line breaks, and takes a semicolon from a Belgian Excel", () => {
		const parsed = parseCsv('naam;bedrag;opmerking\r\n"Peeters, An";12,50;"zei ""ja""\nen ging"\r\nJanssens;7;\r\n');
		expect(parsed.rows).toEqual([
			["naam", "bedrag", "opmerking"],
			["Peeters, An", "12,50", 'zei "ja"\nen ging'],
			["Janssens", "7", ""],
		]);
		expect(parsed.truncatedRows).toBe(false);
	});

	it("cuts rows and columns past the limits and says so", () => {
		const text = Array.from({ length: 10 }, (_, row) => Array.from({ length: 6 }, (_, col) => `${row}-${col}`).join(",")).join("\n");
		const parsed = parseCsv(text, { maxRows: 3, maxColumns: 2 });
		expect(parsed.rows).toEqual([
			["0-0", "0-1"],
			["1-0", "1-1"],
			["2-0", "2-1"],
		]);
		expect(parsed).toMatchObject({ truncatedRows: true, truncatedColumns: true, totalRows: 10 });
	});
});

describe("what a file is", () => {
	it("judges the family from the name", () => {
		expect(familyOf("Contract.PDF")).toBe("pdf");
		expect(familyOf("brief.docx")).toBe("word");
		expect(familyOf("oud.doc")).toBe("legacy-word");
		expect(familyOf("Voorstel.pptx")).toBe("presentation");
		expect(familyOf("show.ppsx")).toBe("presentation");
		expect(familyOf("open.odp")).toBe("presentation");
		expect(familyOf("prijzen.xlsx")).toBe("sheet");
		expect(familyOf("lijst.csv")).toBe("csv");
		expect(familyOf("logo.svg")).toBe("svg");
		expect(familyOf("foto.jpeg")).toBe("image");
		expect(familyOf("Offerte.pages")).toBe("iwork");
		expect(familyOf("notities.md")).toBe("markdown");
		expect(familyOf("plan.dwg")).toBe("other");
	});

	it("builds a readable name that every platform accepts", () => {
		expect(readableFileName('Offerte: "Acme" / 2026', "docx")).toBe("Offerte Acme 2026.docx");
		expect(readableFileName("CON", "txt")).toBe("CON document.txt");
		expect(readableFileName("...", "../x")).toBe("Document");
	});

	it("keeps clear of a reserved name with a dot after it, and of a dot or space at the end", () => {
		// Windows takes NUL.tar and CON.backup as the device, whatever follows the dot.
		expect(readableFileName("nul.tar", "gz")).toBe("nul.tar document.gz");
		expect(readableFileName("Con.backup", "")).toBe("Con.backup document");
		expect(readableFileName("COM1", "docx")).toBe("COM1 document.docx");
		// Cut at 80 characters, the name must not end in a space or a dot, which
		// Windows drops, so the file written is not the file asked for.
		const long = `${"a".repeat(79)} b`;
		expect(readableFileName(long, "")).toBe("a".repeat(79));
		expect(readableFileName(`${"a".repeat(79)}.b`, "")).toBe("a".repeat(79));
	});
});

describe("a preview", () => {
	it("hands a PDF over as its bytes", async () => {
		const pdf = await textPdf(AGREEMENT);
		const result = await preview(bytes("Contract.pdf", pdf), freshDb());
		expect(result.kind).toBe("pdf");
		if (result.kind === "pdf") expect(result.data.length).toBe(pdf.length);
		expect(result.meta).toMatchObject({ name: "Contract.pdf", mediaType: "application/pdf", extension: "pdf", size: pdf.length });
	});

	it("serves a picture by token with a policy that runs nothing", async () => {
		const result = await preview(bytes("pixel.png", PNG_BYTES), freshDb());
		expect(result.kind).toBe("image");
		const answer = served(result)!;
		expect(answer.contentType).toBe("image/png");
		expect(answer.csp).toContain("default-src 'none'");
		expect(answer.csp).toContain("sandbox");
		expect(Buffer.compare(answer.body, Buffer.from(PNG_BYTES))).toBe(0);
	});

	it("serves an SVG as an SVG picture whose script can never run", async () => {
		const svg = '<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script><rect width="4" height="4"/></svg>';
		const result = await preview(bytes("logo.svg", svg), freshDb());
		expect(result.kind).toBe("image");
		const answer = served(result)!;
		expect(answer.contentType).toBe("image/svg+xml");
		expect(answer.csp).not.toMatch(/script-src/);
		expect(answer.csp).toContain("default-src 'none'");
		expect(answer.csp).toContain("sandbox");
	});

	it("turns a Word file into sanitised HTML on its own address", async () => {
		const docx = await docxBytes(["Overeenkomst", "Artikel 1. De opdrachtnemer levert de website op."]);
		const result = await preview(bytes("Overeenkomst.docx", docx), freshDb());
		expect(result.kind).toBe("html");
		const answer = served(result)!;
		const html = answer.body.toString("utf8");
		expect(answer.contentType).toMatch(/^text\/html/);
		expect(answer.csp).toContain("default-src 'none'");
		expect(answer.csp).not.toMatch(/script-src/);
		// An empty sandbox: no script, no form, no navigation of the window, even
		// past a sanitiser that missed something.
		expect(answer.csp).toMatch(/(^|; )sandbox(;|$)/);
		expect(html).toContain("Artikel 1. De opdrachtnemer levert de website op.");
		expect(html).not.toMatch(/<script/i);
	});

	it("keeps only inline pictures and plain structure from a Word file's HTML", () => {
		const clean = sanitiseDocumentHtml(
			'<p onclick="x()">Tekst <a href="https://example.test">link</a></p>' +
				'<img src="https://example.test/track.png"><img src="data:image/png;base64,iVBORw0KGgo=">' +
				'<img src="data:image/svg+xml;base64,PHN2Zz4=">',
		);
		expect(clean).toBe('<p>Tekst <a>link</a></p><img src="data:image/png;base64,iVBORw0KGgo=" />');
	});

	it("reads a workbook into its sheets and cuts a long one", async () => {
		const rows = Array.from({ length: 600 }, (_, index) => [`Regel ${index + 1}`, index * 2]);
		const xlsx = await xlsxBytes({ Prijzen: [["Product", "Prijs"], ["Website", 2500]], Lang: rows });
		const result = await preview(bytes("prijzen.xlsx", xlsx), freshDb());
		expect(result.kind).toBe("table");
		if (result.kind !== "table") return;
		expect(result.sheets.map((sheet) => sheet.name)).toEqual(["Prijzen", "Lang"]);
		expect(result.sheets[0]!.rows).toEqual([
			["Product", "Prijs"],
			["Website", "2500"],
		]);
		expect(result.sheets[1]!).toMatchObject({ truncatedRows: true, totalRows: 600 });
		expect(result.sheets[1]!.rows).toHaveLength(500);
	});

	it("reads a CSV as one sheet", async () => {
		const result = await preview(bytes("klanten.csv", "naam,stad\nAcme,Gent\n"), freshDb());
		expect(result.kind).toBe("table");
		if (result.kind === "table") expect(result.sheets[0]!.rows).toEqual([["naam", "stad"], ["Acme", "Gent"]]);
	});

	it("shows text as text, and cuts a long file", async () => {
		const short = await preview(bytes("notities.txt", "# Vergadering\n\n- Website opleveren"), freshDb());
		expect(short).toMatchObject({ kind: "text", text: "# Vergadering\n\n- Website opleveren", truncated: false });
		const long = await preview(bytes("log.txt", "a".repeat(250_000)), freshDb());
		expect(long).toMatchObject({ kind: "text", truncated: true });
		if (long.kind === "text") expect(long.text.length).toBe(200_000);
	});

	it("reads only the start of a long CSV or text file, and says it was cut", async () => {
		const csv = "a,b\n".repeat(3_000_000);
		const table = await readSheets(new Uint8Array(Buffer.from(csv)), "lang.csv");
		expect(table.sheets[0]!).toMatchObject({ truncatedRows: true });
		expect(table.sheets[0]!.totalRows).toBeLessThan(3_000_000);
		expect(table.sheets[0]!.rows).toHaveLength(500);

		// Three bytes a character and no line break: the cut must not split one.
		const euros = await readableText(new Uint8Array(Buffer.from("€".repeat(400_000))), "prijzen.txt");
		expect(euros.truncated).toBe(true);
		expect(euros.text).toBe("€".repeat(200_000));
		expect(leadingBytes(new Uint8Array(Buffer.from("ab€")), 3)).toEqual({ bytes: new Uint8Array(Buffer.from("ab")), cut: true });
	});

	it("shows the picture an iWork file carries", async () => {
		for (const at of ["preview.jpg", "QuickLook/Preview.jpg", "QuickLook/Thumbnail.jpg"]) {
			const result = await preview(bytes("Offerte.pages", await iworkBytes(JPEG_BYTES, at)), freshDb());
			expect(result).toMatchObject({ kind: "thumbnail", from: "iwork" });
			expect(served(result)!.contentType).toBe("image/jpeg");
		}
	});

	it("asks the operating system for a thumbnail of anything else, and says so when there is none", async () => {
		const none = await preview(bytes("plan.dwg", "AC1032 drawing"), freshDb());
		expect(none.kind).toBe("none");
		if (none.kind === "none") expect(none.reason).toMatch(/Open it/);

		const asked: string[] = [];
		configurePreview({
			thumbnail: async (path) => {
				asked.push(path);
				return Buffer.from(PNG_BYTES);
			},
		});
		const drawn = await preview(bytes("plan.dwg", "AC1032 drawing"), freshDb());
		expect(drawn).toMatchObject({ kind: "thumbnail", from: "system" });
		expect(asked[0]).toMatch(/juno-preview-[a-f0-9]+\.dwg$/);
	});

	it("previews a kept document by its id, never by a path", async () => {
		const db = freshDb();
		configureDocumentStorage(mkdtempSync(join(tmpdir(), "juno-preview-")));
		const record = await importFile({ source: bytes("Brief.docx", await docxBytes(AGREEMENT)) }, db);
		const result = await preview({ kind: "document", documentId: record.id }, db);
		expect(result).toMatchObject({ kind: "html", meta: { name: "Brief.docx" } });
		const version = await preview({ kind: "version", versionId: record.latestVersion!.id }, db);
		expect(version.kind).toBe("html");
	});

	it("refuses a deleted document and its versions, for the window and for an agent", async () => {
		const db = freshDb();
		configureDocumentStorage(mkdtempSync(join(tmpdir(), "juno-preview-")));
		const record = await importFile({ source: bytes("Geheim.txt", "Wat in de prullenbak ligt.") }, db);
		const versionId = record.latestVersion!.id;
		await removeDocument(record.id, db);
		await expect(preview({ kind: "document", documentId: record.id }, db)).rejects.toThrow(/no longer exists/);
		await expect(preview({ kind: "version", versionId }, db)).rejects.toThrow(/no longer exists/);
		await expect(previewForAgent({ kind: "version", versionId }, db)).rejects.toThrow(/no longer exists/);
	});

	it("gives an agent the words and cells, and no address", async () => {
		const db = freshDb();
		const word = await previewForAgent(bytes("Brief.docx", await docxBytes(AGREEMENT)), db);
		expect(word.kind).toBe("html");
		expect(word.text).toContain("Betaling gebeurt binnen dertig dagen");
		const sheet = await previewForAgent(bytes("klanten.csv", "naam,stad\nAcme,Gent\n"), db);
		expect(sheet.sheets?.[0]?.rows).toEqual([["naam", "stad"], ["Acme", "Gent"]]);
		const picture = await previewForAgent(bytes("pixel.png", PNG_BYTES), db);
		expect(picture).toMatchObject({ kind: "image", text: null, sheets: null });
		expect(JSON.stringify(picture)).not.toContain("app://");
	});

	it("reads several files in one call, each shorter, and keeps going past one that cannot be read", async () => {
		const db = freshDb();
		const long = "woord ".repeat(30_000);
		const rows = Array.from({ length: 150 }, (_, n) => `rij ${n},x`).join("\n");
		const batch = await readForAgent(
			{
				sources: [
					bytes("lang.txt", long),
					bytes("lijst.csv", rows),
					{ kind: "document", documentId: "missing" },
					bytes("kort.txt", "kort"),
				],
			},
			db,
		);
		if (!("items" in batch)) throw new Error("A list came back as one file.");
		expect(batch.items).toHaveLength(4);
		const [text, sheet, missing, short] = batch.items;
		// Four files share the budget, so each gets a quarter of it.
		expect(text).toMatchObject({ truncated: true });
		expect((text as { text: string }).text).toHaveLength(PREVIEW_BATCH.totalCharacters / 4);
		expect((sheet as { sheets: { rows: string[][]; truncatedRows: boolean }[] }).sheets[0]).toMatchObject({ truncatedRows: true });
		expect((sheet as { sheets: { rows: string[][] }[] }).sheets[0]!.rows).toHaveLength(PREVIEW_BATCH.rows);
		expect(missing).toMatchObject({ source: { kind: "document", documentId: "missing" } });
		expect((missing as { error: string }).error).toMatch(/no file yet/);
		expect(short).toMatchObject({ text: "kort", truncated: false });
	});

	it("gives one named file its whole preview, and refuses none, both or too many", async () => {
		const db = freshDb();
		const one = await readForAgent({ source: bytes("kort.txt", "kort"), sources: [] }, db);
		expect(one).toMatchObject({ kind: "text", text: "kort" });
		await expect(readForAgent({ source: null, sources: [] }, db)).rejects.toThrow(/Name one of/);
		await expect(readForAgent({ source: bytes("a.txt", "a"), sources: [bytes("b.txt", "b")] }, db)).rejects.toThrow(/not both/);
		await expect(
			readForAgent({ sources: Array.from({ length: 11 }, (_, n) => bytes(`${n}.txt`, "x")) }, db),
		).rejects.toThrow(/At most 10/);
	});

	it("holds no more than its ceiling of bytes in memory, dropping the oldest address first", async () => {
		forgetPreviews();
		const size = Math.floor(MAX_HELD_BYTES / 2.5);
		const first = await preview(bytes("een.png", new Uint8Array(size)), freshDb());
		const second = await preview(bytes("twee.png", new Uint8Array(size)), freshDb());
		expect(served(first)).not.toBeNull();
		const third = await preview(bytes("drie.png", new Uint8Array(size)), freshDb());
		expect(served(first)).toBeNull();
		expect(served(second)).not.toBeNull();
		expect(served(third)).not.toBeNull();
		forgetPreviews();
	}, 60_000);

	it("reads a ZIP's sizes from its directory without inflating it", async () => {
		const entries = zipEntrySizes(await docxBytes(AGREEMENT))!;
		const body = entries.find((entry) => entry.name === "word/document.xml");
		expect(body!.inflated).toBeGreaterThan(100);
		expect(zipEntrySizes(new Uint8Array(Buffer.from("not a zip at all, only words")))).toBeNull();
	});

	it("turns away a Word file, a workbook or an iWork picture that unpacks to far more than it weighs", async () => {
		const word = bomb(await docxBytes(AGREEMENT));
		const wordPreview = await preview(bytes("Bom.docx", word), freshDb());
		expect(wordPreview).toMatchObject({ kind: "none", reason: expect.stringMatching(/too large/) });
		expect((await readableText(word, "Bom.docx")).text).toBeNull();

		const sheet = bomb(await xlsxBytes({ Blad: [["a", 1]] }));
		await expect(readSheets(sheet, "Bom.xlsx")).rejects.toThrow(/unpacks to more than Juno reads/);
		expect((await preview(bytes("Bom.xlsx", sheet), freshDb())).kind).toBe("none");

		const pages = bomb(await iworkBytes(JPEG_BYTES));
		expect(await iworkPicture(pages)).toBeNull();
	});

	it("answers nothing for a token it never issued", () => {
		expect(servePreview("0".repeat(48))).toBeNull();
		expect(servePreview("../../etc/passwd")).toBeNull();
	});
});
