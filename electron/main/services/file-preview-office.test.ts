/**
 * The older Office kinds that gained a preview: an Excel 97 to 2003 workbook,
 * an Outlook message and an e-book. Each comes back as the shape the window
 * draws, what is served carries a policy that runs nothing, and an agent is
 * given its words or cells.
 */
import JSZip from "jszip";
import { afterEach, describe, expect, it } from "vitest";
import type { FilePreview } from "../../shared/types";
import { familyOf, unshownReason } from "./file-kind";
import { freshDb } from "./file-fixtures";
import { configurePreview, preview as previewIn, previewForAgent as agentPreviewIn, servePreview } from "./file-preview";
import { mobiFile } from "./mobi-fixtures";
import { binary, msgFile, properties, recipient, wideString } from "./msg-fixtures";
import { file, record, workbook, xlsFile } from "./xls-fixtures";

const db = freshDb();
const preview = (source: Parameters<typeof previewIn>[0]) => previewIn(source, db);
const previewForAgent = (source: Parameters<typeof agentPreviewIn>[0]) => agentPreviewIn(source, db);

afterEach(() => configurePreview(null));

function bytes(fileName: string, data: Uint8Array | string) {
	return { kind: "bytes" as const, fileName, data: typeof data === "string" ? new Uint8Array(Buffer.from(data)) : data };
}

function table(result: FilePreview) {
	if (result.kind !== "table") throw new Error(`Expected a table, got ${result.kind}.`);
	return result;
}

describe("an older Excel workbook", () => {
	it("is a spreadsheet family and no longer one with no preview", () => {
		expect(familyOf("uren.xls")).toBe("legacy-sheet");
		expect(familyOf("sjabloon.xlt")).toBe("legacy-sheet");
		expect(unshownReason("uren.xls")).toContain("no preview");
	});

	it("shows its cells as a table", async () => {
		const shown = table(await preview(bytes("uren.xls", xlsFile([["Klant", "Uren"], ["Noir", "12"]]))));
		expect(shown.sheets[0]!.name).toBe("Blad1");
		expect(shown.sheets[0]!.rows).toEqual([["Klant", "Uren"], ["Noir", "12"]]);
	});

	it("says a protected workbook is protected, and falls back for one it cannot read", async () => {
		const protectedBook = file(workbook({ sheets: [{ name: "S", cells: [] }], extra: [record(0x002f, [0, 0, 0, 0, 0, 0])] }));
		const protectedShown = await preview(bytes("geheim.xls", protectedBook));
		expect(protectedShown.kind).toBe("none");
		expect("reason" in protectedShown && protectedShown.reason).toContain("password");
		const broken = await preview(bytes("stuk.xls", new Uint8Array([1, 2, 3, 4])));
		expect(broken.kind).toBe("none");
		expect("reason" in broken && broken.reason).toContain("could not be read");
	});

	it("gives an agent its cells", async () => {
		const read = await previewForAgent(bytes("uren.xls", xlsFile([["Klant", "Uren"], ["Noir", "12"]])));
		expect(read.kind).toBe("table");
		expect(read.sheets?.[0]?.rows[1]).toEqual(["Noir", "12"]);
	});
});

function served(result: FilePreview) {
	if (!("url" in result)) throw new Error(`No address for a ${result.kind} preview.`);
	const answer = servePreview(result.url.replace("app://preview/", ""));
	if (!answer) throw new Error("The address answered nothing.");
	return { ...answer, text: answer.body.toString("utf8") };
}

const OUTLOOK_MESSAGE = () =>
	msgFile([
		wideString(0x0037, "Offerte website"),
		wideString(0x0c1a, "An Peeters"),
		wideString(0x5d01, "an@noir.example"),
		wideString(0x1000, "Hier is de offerte."),
		binary(
			0x1013,
			new Uint8Array(
				Buffer.from('<p onclick="steal()">Hier is de <b>offerte</b>.</p><script>steal()</script><a href="https://evil.example">link</a>'),
			),
		),
		properties(32, []),
		recipient(0, "Nathan", "hallo@studio.example", 1),
	]);

describe("an Outlook message", () => {
	it("is a message and no longer one with no preview", () => {
		expect(familyOf("offerte.msg")).toBe("message");
		expect(unshownReason("offerte.msg")).toContain("no preview");
	});

	it("is drawn as a message page that runs nothing", async () => {
		const shown = await preview(bytes("offerte.msg", OUTLOOK_MESSAGE()));
		expect(shown.kind).toBe("html");
		const page = served(shown);
		expect(page.text).toContain("Offerte website");
		expect(page.text).toContain("An Peeters &lt;an@noir.example&gt;");
		expect(page.text).toContain("<b>offerte</b>");
		expect(page.text).not.toContain("script");
		expect(page.text).not.toContain("onclick");
		expect(page.text).not.toContain("evil.example");
		expect(page.csp).toContain("default-src 'none'");
	});

	it("gives an agent the message as words", async () => {
		const read = await previewForAgent(bytes("offerte.msg", OUTLOOK_MESSAGE()));
		expect(read.kind).toBe("html");
		expect(read.text).toContain("Subject: Offerte website");
		expect(read.text).toContain("From: An Peeters <an@noir.example>");
	});

	it("falls back for a file that is not a message", async () => {
		const shown = await preview(bytes("stuk.msg", OUTLOOK_MESSAGE().subarray(0, 700)));
		expect(shown.kind).toBe("none");
		expect("reason" in shown && shown.reason).toContain("could not be read");
	});
});

async function book(): Promise<Uint8Array> {
	const zip = new JSZip();
	zip.file("META-INF/container.xml", '<container><rootfiles><rootfile full-path="content.opf"/></rootfiles></container>');
	zip.file(
		"content.opf",
		'<package><metadata xmlns:dc="x"><dc:title>De Lange Reis</dc:title></metadata><manifest><item id="a" href="a.xhtml" media-type="application/xhtml+xml"/></manifest><spine><itemref idref="a"/></spine></package>',
	);
	zip.file("a.xhtml", '<html><body><p onclick="x()">Eerste <a href="https://evil.example">zin</a>.</p><script>x()</script></body></html>');
	return zip.generateAsync({ type: "uint8array" });
}

describe("an e-book", () => {
	it("is an e-book, a Kindle book too", () => {
		for (const name of ["reis.epub", "reis.mobi", "reis.azw"]) expect(familyOf(name)).toBe("ebook");
		expect(unshownReason("reis.mobi")).toContain("no preview");
	});

	it("is drawn as one page that runs nothing", async () => {
		const shown = await preview(bytes("reis.epub", await book()));
		expect(shown.kind).toBe("html");
		const page = served(shown);
		expect(page.text).toContain("De Lange Reis");
		expect(page.text).toContain("Eerste <a>zin</a>.");
		expect(page.text).not.toContain("onclick");
		expect(page.text).not.toContain("evil.example");
		expect(page.text).not.toContain("<script");
		expect(page.csp).toContain("default-src 'none'");
	});

	it("gives an agent its words", async () => {
		const read = await previewForAgent(bytes("reis.epub", await book()));
		expect(read.kind).toBe("html");
		expect(read.text).toContain("Eerste zin.");
	});

	it("draws a Kindle book as one page that runs nothing", async () => {
		const html = '<html><body><p onclick="x()">Eerste <a href="https://evil.example">zin</a>.</p><script>x()</script></body></html>';
		const shown = await preview(bytes("reis.mobi", mobiFile({ html, title: "De Lange Reis" })));
		expect(shown.kind).toBe("html");
		const page = served(shown);
		expect(page.text).toContain("De Lange Reis");
		expect(page.text).toContain("Eerste <a>zin</a>.");
		expect(page.text).not.toContain("onclick");
		expect(page.text).not.toContain("evil.example");
		expect(page.text).not.toContain("<script");
		expect(page.csp).toContain("default-src 'none'");
	});

	it("gives an agent the words of a Kindle book", async () => {
		const read = await previewForAgent(bytes("reis.azw", mobiFile({ html: "<html><body><p>Eerste zin.</p></body></html>" })));
		expect(read.kind).toBe("html");
		expect(read.text).toContain("Eerste zin.");
	});

	it("says a locked Kindle book is locked and a Huffman one is not read", async () => {
		const locked = await preview(bytes("slot.azw", mobiFile({ html: "<html><body><p>x</p></body></html>", encryption: 2 })));
		expect(locked).toMatchObject({ kind: "none", reason: "This Kindle book is locked with DRM. Open it in a Kindle app to read it." });
		const huffman = await preview(bytes("huff.mobi", mobiFile({ html: "<html><body><p>x</p></body></html>", compression: 17480 })));
		expect(huffman).toMatchObject({ kind: "none" });
		expect("reason" in huffman && huffman.reason).toContain("compression Juno does not read");
		expect(await previewForAgent(bytes("slot.azw", mobiFile({ html: "<html><body><p>x</p></body></html>", encryption: 1 })))).toMatchObject({ kind: "none", text: null });
	});

	it("falls back for a Kindle file that is not a book", async () => {
		const shown = await preview(bytes("kapot.mobi", new Uint8Array(300).fill(7)));
		expect(shown).toMatchObject({ kind: "none", reason: "This Kindle book could not be read. Open it in an e-book reader to see it." });
	});

	it("falls back for a ZIP that is not a book", async () => {
		const zip = new JSZip();
		zip.file("hello.txt", "hi");
		const shown = await preview(bytes("stuk.epub", await zip.generateAsync({ type: "uint8array" })));
		expect(shown.kind).toBe("none");
		expect("reason" in shown && shown.reason).toContain("could not be read");
	});
});
