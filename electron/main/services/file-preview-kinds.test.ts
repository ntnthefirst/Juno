/**
 * The kinds of file decision 95 added a preview for: each comes back as the
 * shape the window draws, what is served for it carries a policy that runs
 * nothing, and an agent is given its words or cells.
 */
import JSZip from "jszip";
import { afterEach, describe, expect, it } from "vitest";
import type { FilePreview } from "../../shared/types";
import { byteRange } from "../byte-range";
import { archiveSheet, readableSize } from "./archive-list";
import { familyOf, mediaTypeFor, unshownReason } from "./file-kind";
import { freshDb } from "./file-fixtures";
import { configurePreview, preview as previewIn, previewForAgent as agentPreviewIn, servePreview } from "./file-preview";

const db = freshDb();
const preview = (source: Parameters<typeof previewIn>[0]) => previewIn(source, db);
const previewForAgent = (source: Parameters<typeof agentPreviewIn>[0]) => agentPreviewIn(source, db);

afterEach(() => configurePreview(null));

function bytes(fileName: string, data: Uint8Array | string) {
	return { kind: "bytes" as const, fileName, data: typeof data === "string" ? new Uint8Array(Buffer.from(data)) : data };
}

function served(result: FilePreview) {
	if (!("url" in result)) throw new Error(`No address for a ${result.kind} preview.`);
	const answer = servePreview(result.url.replace("app://preview/", ""));
	if (!answer) throw new Error("The address answered nothing.");
	return { ...answer, text: answer.body.toString("utf8") };
}

const PIXEL = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==";

const MESSAGE = [
	"From: An Peeters <an@noir.example>",
	"To: Nathan <hallo@studio.example>",
	"Subject: Offerte website",
	"Date: Thu, 03 Dec 2026 10:15:00 +0100",
	"MIME-Version: 1.0",
	'Content-Type: multipart/related; boundary="b1"',
	"",
	"--b1",
	"Content-Type: text/html; charset=utf-8",
	"",
	'<p onclick="steal()">Hier is de <b>offerte</b>.</p><script>steal()</script>',
	'<img src="cid:logo@noir"><img src="https://tracker.example/pixel.gif"><a href="https://evil.example">link</a>',
	"--b1",
	"Content-Type: image/png",
	"Content-ID: <logo@noir>",
	"Content-Transfer-Encoding: base64",
	"",
	PIXEL,
	"--b1--",
	"",
].join("\r\n");

const CALENDAR = [
	"BEGIN:VCALENDAR",
	"VERSION:2.0",
	"PRODID:-//Test//EN",
	"BEGIN:VEVENT",
	"UID:2@test",
	"DTSTART:20261210T090000Z",
	"DTEND:20261210T100000Z",
	"SUMMARY:Oplevering <website>",
	"LOCATION:Gent",
	"END:VEVENT",
	"BEGIN:VEVENT",
	"UID:1@test",
	"DTSTART;VALUE=DATE:20261208",
	"DTEND;VALUE=DATE:20261209",
	"SUMMARY:Kick-off",
	"END:VEVENT",
	"END:VCALENDAR",
	"",
].join("\r\n");

const CARDS = [
	"BEGIN:VCARD",
	"VERSION:3.0",
	"FN:An Peeters",
	"N:Peeters;An;;;",
	"ORG:Noir koffiebar",
	"TITLE:Zaakvoerder",
	"EMAIL;TYPE=work:an@noir.example",
	"TEL;TYPE=cell:+32 470 12 34 56",
	"ADR;TYPE=work:;;Veldstraat 1;Gent;;9000;Belgium",
	"NOTE:Liever bellen\\, niet mailen",
	"END:VCARD",
	"BEGIN:VCARD",
	"VERSION:2.1",
	"N:Janssens;Bert",
	"EMAIL:bert@example.be",
	"END:VCARD",
	"",
].join("\r\n");

async function odsBytes(): Promise<Uint8Array> {
	const zip = new JSZip();
	zip.file("mimetype", "application/vnd.oasis.opendocument.spreadsheet");
	zip.file(
		"content.xml",
		'<?xml version="1.0" encoding="UTF-8"?>' +
			'<office:document-content xmlns:office="urn:oasis:names:tc:opendocument:xmlns:office:1.0" xmlns:table="urn:oasis:names:tc:opendocument:xmlns:table:1.0" xmlns:text="urn:oasis:names:tc:opendocument:xmlns:text:1.0">' +
			"<office:body><office:spreadsheet>" +
			'<table:table table:name="Uren">' +
			"<table:table-row><table:table-cell><text:p>Dag</text:p></table:table-cell><table:table-cell><text:p>Uren</text:p></table:table-cell></table:table-row>" +
			'<table:table-row><table:table-cell office:value-type="date" office:date-value="2026-12-07T00:00:00"><text:p>07/12/26</text:p></table:table-cell><table:table-cell office:value-type="float"><text:p>7,5</text:p></table:table-cell><table:table-cell table:number-columns-repeated="16000"/></table:table-row>' +
			'<table:table-row table:number-rows-repeated="1048570"><table:table-cell table:number-columns-repeated="1024"/></table:table-row>' +
			"</table:table>" +
			'<table:table table:name="Leeg"/>' +
			"</office:spreadsheet></office:body></office:document-content>",
	);
	return zip.generateAsync({ type: "uint8array" });
}

describe("what a file is, for the kinds added later", () => {
	it("sorts each into the family that draws it", () => {
		expect(familyOf("uren.tsv")).toBe("csv");
		expect(familyOf("LEESMIJ.md")).toBe("markdown");
		expect(familyOf("bericht.eml")).toBe("message");
		expect(familyOf("planning.ics")).toBe("calendar");
		expect(familyOf("an.vcf")).toBe("contacts");
		expect(familyOf("fotos.zip")).toBe("archive");
		expect(familyOf("uren.ods")).toBe("open-sheet");
		expect(familyOf("memo.m4a")).toBe("audio");
		expect(familyOf("film.MOV")).toBe("video");
		expect(familyOf("Inter.woff2")).toBe("font");
		expect(familyOf("onderdeel.STL")).toBe("model");
		expect(familyOf("onderdeel.step")).toBe("other");
		expect(familyOf("plan.dxf")).toBe("drawing");
		expect(familyOf("film.mkv")).toBe("other");
		expect(mediaTypeFor("app.py")).toBe("text/plain");
	});

	it("says what a file it cannot show is, and what to do", () => {
		expect(unshownReason("onderdeel.step")).toBe("This is a 3D model of a kind Juno cannot draw. Open it in its app to see it.");
		expect(unshownReason("tekening.AI")).toContain("Juno cannot draw this kind of picture itself.");
		expect(unshownReason("setup.exe")).toBe("This is a program, which Juno does not preview.");
		expect(unshownReason("iets.xyz")).toBe("Juno has no preview for this kind of file. Open it to see it.");
	});
});

describe("previews of the kinds added later", () => {
	it("shows a TSV as a table", async () => {
		const shown = await preview(bytes("uren.tsv", "Dag\tUren\nmaandag\t7\n"));
		expect(shown.kind).toBe("table");
		if (shown.kind !== "table") return;
		expect(shown.sheets[0]?.name).toBe("uren");
		expect(shown.sheets[0]?.rows).toEqual([
			["Dag", "Uren"],
			["maandag", "7"],
		]);
	});

	it("hands Markdown to the window as its text, to be drawn there", async () => {
		const shown = await preview(bytes("LEESMIJ.md", "# Project\n\nDe **planning**.\n"));
		expect(shown).toMatchObject({ kind: "markdown", text: "# Project\n\nDe **planning**.", truncated: false });
	});

	it("draws a saved message with nothing in it that runs or fetches", async () => {
		const shown = await preview(bytes("bericht.eml", MESSAGE));
		expect(shown.kind).toBe("html");
		const page = served(shown);
		expect(page.csp).toContain("sandbox");
		expect(page.csp).toContain("default-src 'none'");
		expect(page.text).toContain("Offerte website");
		expect(page.text).toContain("An Peeters &lt;an@noir.example&gt;");
		expect(page.text).toContain("<b>offerte</b>");
		expect(page.text).toContain(`src="data:image/png;base64,${PIXEL}"`);
		expect(page.text).not.toMatch(/<script|onclick|tracker\.example|evil\.example/);
	});

	it("lists a calendar's events, earliest first, escaped", async () => {
		const page = served(await preview(bytes("planning.ics", CALENDAR)));
		expect(page.text).toContain("2 events");
		expect(page.text.indexOf("Kick-off")).toBeLessThan(page.text.indexOf("Oplevering"));
		expect(page.text).toContain("Oplevering &lt;website&gt;");
		expect(page.text).toContain("8 Dec 2026");
		expect(page.text).toContain("Gent");
	});

	it("lists a file of cards", async () => {
		const page = served(await preview(bytes("contacten.vcf", CARDS)));
		expect(page.text).toContain("2 cards");
		expect(page.text).toContain("An Peeters");
		expect(page.text).toContain("Zaakvoerder, Noir koffiebar");
		expect(page.text).toContain("Veldstraat 1, 9000 Gent, Belgium");
		expect(page.text).toContain("Liever bellen, niet mailen");
		expect(page.text).toContain("Bert Janssens");
	});

	it("lists what a ZIP holds without unpacking it", async () => {
		const zip = new JSZip();
		zip.file("logo.png", "x".repeat(2048));
		zip.folder("teksten")!.file("over.txt", "hallo");
		const shown = await preview(bytes("site.zip", await zip.generateAsync({ type: "uint8array", compression: "DEFLATE" })));
		expect(shown.kind).toBe("table");
		if (shown.kind !== "table") return;
		expect(shown.sheets[0]?.rows).toEqual([
			["Name", "Size"],
			["logo.png", "2.0 KB"],
			["teksten/over.txt", "5 bytes"],
		]);
	});

	it("reads an OpenDocument sheet, and a million repeated blank rows are not rows", async () => {
		const shown = await preview(bytes("uren.ods", await odsBytes()));
		expect(shown.kind).toBe("table");
		if (shown.kind !== "table") return;
		expect(shown.sheets.map((sheet) => sheet.name)).toEqual(["Uren", "Leeg"]);
		expect(shown.sheets[0]?.rows).toEqual([
			["Dag", "Uren"],
			["2026-12-07", "7,5"],
		]);
		expect(shown.sheets[0]?.truncatedRows).toBe(false);
	});

	it("serves a recording for the player, and a font as a specimen that loads only itself", async () => {
		const audio = await preview(bytes("memo.mp3", new Uint8Array([0xff, 0xfb, 0x90, 0x00])));
		expect(audio).toMatchObject({ kind: "media", media: "audio" });
		expect(served(audio)).toMatchObject({ contentType: "audio/mpeg", csp: "default-src 'none'; sandbox" });

		const font = await preview(bytes("Huis.woff2", new Uint8Array([0x77, 0x4f, 0x46, 0x32])));
		const page = served(font);
		expect(page.csp).toContain("font-src data:");
		expect(page.csp).toContain("sandbox");
		expect(page.text).toContain('src: url("data:font/woff2;base64,');
	});

	it("says what a 3D model is when it has no preview", async () => {
		const shown = await preview(bytes("onderdeel.step", "ISO-10303-21;\n"));
		expect(shown).toMatchObject({ kind: "none", reason: unshownReason("onderdeel.step") });
	});
});

describe("what an agent is given for the kinds added later", () => {
	it("gives the words of a message, a calendar and a file of cards, and the cells of a ZIP and an ODS", async () => {
		const message = await previewForAgent(bytes("bericht.eml", MESSAGE));
		expect(message.text).toContain("Subject: Offerte website");
		expect(message.text).toContain("From: An Peeters <an@noir.example>");

		const calendar = await previewForAgent(bytes("planning.ics", CALENDAR));
		expect(calendar.text).toContain("Kick-off\n8 Dec 2026");

		const cards = await previewForAgent(bytes("contacten.vcf", CARDS));
		expect(cards.text).toContain("an@noir.example");

		const sheet = await previewForAgent(bytes("uren.ods", await odsBytes()));
		expect(sheet.sheets?.[0]?.rows[1]).toEqual(["2026-12-07", "7,5"]);

		const markdown = await previewForAgent(bytes("LEESMIJ.md", "# Project"));
		expect(markdown).toMatchObject({ kind: "markdown", text: "# Project" });

		const audio = await previewForAgent(bytes("memo.mp3", new Uint8Array([1, 2, 3])));
		expect(audio).toMatchObject({ kind: "media", text: null });
	});
});

describe("small readers", () => {
	it("says a size the way a list does", () => {
		expect(readableSize(1)).toBe("1 byte");
		expect(readableSize(820)).toBe("820 bytes");
		expect(readableSize(14_540)).toBe("14.2 KB");
		expect(readableSize(250 * 1024 * 1024)).toBe("250 MB");
	});

	it("refuses to list what is not a ZIP", () => {
		expect(archiveSheet(new Uint8Array([1, 2, 3, 4]), "x.zip", 10)).toBeNull();
	});

	it("reads the one byte range a player asks for", () => {
		expect(byteRange(null, 100)).toBeNull();
		expect(byteRange("bytes=0-", 100)).toEqual({ start: 0, end: 99 });
		expect(byteRange("bytes=10-19", 100)).toEqual({ start: 10, end: 19 });
		expect(byteRange("bytes=90-500", 100)).toEqual({ start: 90, end: 99 });
		expect(byteRange("bytes=-30", 100)).toEqual({ start: 70, end: 99 });
		expect(byteRange("bytes=100-", 100)).toBe("unsatisfiable");
		expect(byteRange("bytes=0-1,5-6", 100)).toBeNull();
	});
});
