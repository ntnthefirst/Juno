import { describe, expect, it } from "vitest";
import { CompoundFileError } from "./cfb-read";
import { readMsg, msgSummary } from "./msg-read";
import { decompressRtf, htmlFromRtf, LZFU_PREBUF } from "./rtf-html";
import {
	attachment,
	binary,
	boolValue,
	compressRtf,
	longValue,
	msgFile,
	narrowString,
	properties,
	recipient,
	timeValue,
	wideString,
} from "./msg-fixtures";
import { writeCompound } from "./cfb-fixtures";

const PIXEL = Uint8Array.from(
	Buffer.from(
		"iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==",
		"base64",
	),
);

const keep = (html: string) => html;

function message(extra: Parameters<typeof msgFile>[0] = []) {
	return msgFile([
		wideString(0x0037, "Offerte website"),
		wideString(0x0c1a, "An Peeters"),
		wideString(0x5d01, "an@noir.example"),
		wideString(0x1000, "Hier is de offerte."),
		properties(32, [timeValue(0x0039, "2026-12-03T09:15:00.000Z"), longValue(0x3ffd, 1252)]),
		recipient(0, "Nathan", "hallo@studio.example", 1),
		recipient(1, "Els", "els@studio.example", 2),
		recipient(2, "Stil", "stil@studio.example", 3),
		attachment(0, "offerte.pdf", [binary(0x3701, new Uint8Array(6000))]),
		...extra,
	]);
}

describe("readMsg", () => {
	it("reads the headers, the plain text body and the attachment names", () => {
		const read = readMsg(message());
		expect(read.subject).toBe("Offerte website");
		expect(read.from).toEqual({ name: "An Peeters", address: "an@noir.example" });
		expect(read.to).toEqual([{ name: "Nathan", address: "hallo@studio.example" }]);
		expect(read.cc).toEqual([{ name: "Els", address: "els@studio.example" }]);
		expect(read.date).toBe("2026-12-03T09:15:00.000Z");
		expect(read.text).toBe("Hier is de offerte.");
		expect(read.html).toBeNull();
		expect(read.attachments.map((entry) => entry.filename)).toEqual(["offerte.pdf"]);
		// A document attachment is a name, never read.
		expect(read.attachments[0]!.content).toBeNull();
	});

	it("reads 8-bit strings in the message's code page", () => {
		const read = readMsg(msgFile([narrowString(0x0037, "Café Noir"), narrowString(0x1000, "Voilà"), properties(32, [])]));
		expect(read.subject).toBe("Café Noir");
		expect(read.text).toBe("Voilà");
	});

	it("falls back to the display names when there are no recipient storages", () => {
		const read = readMsg(msgFile([wideString(0x0e04, "Nathan; Els"), wideString(0x0e03, "Stil"), properties(32, [])]));
		expect(read.to.map((entry) => entry.name)).toEqual(["Nathan", "Els"]);
		expect(read.cc.map((entry) => entry.name)).toEqual(["Stil"]);
	});

	it("refuses a compound file that is not a message", () => {
		expect(() => readMsg(writeCompound([{ name: "Workbook", data: new Uint8Array(10) }]))).toThrow();
		expect(() => readMsg(new Uint8Array(100))).toThrow(CompoundFileError);
	});
});

describe("msgSummary", () => {
	it("puts the pictures the HTML names in place, and lists only the other attachments", () => {
		const bytes = message([
			binary(0x1013, new Uint8Array(Buffer.from('<p>Hallo <img src="cid:logo@noir"><img src="https://tracker.example/p.gif"></p>'))),
			attachment(
				1,
				"logo.png",
				[wideString(0x3712, "<logo@noir>"), wideString(0x370e, "image/png"), binary(0x3701, PIXEL)],
				[boolValue(0x7ffe, true)],
			),
		]);
		const summary = msgSummary(bytes, keep);
		expect(summary.html).toContain("data:image/png;base64,iVBOR");
		expect(summary.html).toContain("https://tracker.example/p.gif");
		expect(summary.attachments).toEqual(["offerte.pdf"]);
		expect(summary.from).toBe("An Peeters <an@noir.example>");
		expect(summary.to).toBe("Nathan <hallo@studio.example>");
		expect(summary.subject).toBe("Offerte website");
	});

	it("does not read a picture that is too large or not a picture the page draws", () => {
		const bytes = message([
			binary(0x1013, new Uint8Array(Buffer.from('<img src="cid:a"><img src="cid:b">'))),
			attachment(1, "a.svg", [wideString(0x3712, "a"), wideString(0x370e, "image/svg+xml"), binary(0x3701, PIXEL)]),
			attachment(2, "b.png", [wideString(0x3712, "b"), wideString(0x370e, "image/png"), binary(0x3701, PIXEL)]),
		]);
		const summary = msgSummary(bytes, keep);
		expect(summary.html).toContain('src="cid:a"');
		expect(summary.html).toContain("data:image/png;base64");
		expect(summary.attachments).toEqual(["offerte.pdf", "a.svg"]);
	});

	it("takes the HTML from an RTF body that wraps it", () => {
		const rtf =
			"{\\rtf1\\ansi\\fromhtml1 {\\fonttbl{\\f0 Arial;}}{\\*\\htmltag64 <html>}{\\*\\htmltag84 <p>}\\htmlrtf Hello \\htmlrtf0 caf\\'e9 {\\*\\htmltag92 </p>}{\\*\\htmltag148 </html>}}";
		const summary = msgSummary(message([binary(0x1009, compressRtf(rtf))]), keep);
		expect(summary.html).toBe("<html><p>café </p></html>");
	});
});

describe("rtf-html", () => {
	it("keeps the dictionary the stream starts from at 207 bytes", () => {
		expect(LZFU_PREBUF.length).toBe(207);
	});

	it("decompresses literals and a reference into the dictionary", () => {
		const raw = Buffer.from("ab", "latin1");
		// Three items: literal a, literal b, then a reference to "{\\rtf" at offset 0 of the dictionary.
		const body = [0b00000100, ...raw, 0x00, 0x03];
		const write = (207 + 2 + 5) & 4095;
		body.push(1, (write >> 4) & 0xff, (write & 0xf) << 4);
		const head = new Uint8Array(16);
		const view = new DataView(head.buffer);
		view.setUint32(0, body.length + 12, true);
		view.setUint32(4, 7, true);
		view.setUint32(8, 0x75465a4c, true);
		const out = decompressRtf(Uint8Array.from([...head, ...body]));
		expect(Buffer.from(out!).toString("latin1")).toBe("ab{\\rtf");
	});

	it("refuses a header that says it is huge, and bytes of no known kind", () => {
		const head = new Uint8Array(16);
		const view = new DataView(head.buffer);
		view.setUint32(4, 0x7fffffff, true);
		view.setUint32(8, 0x75465a4c, true);
		expect(decompressRtf(head)).toBeNull();
		expect(decompressRtf(new Uint8Array(20))).toBeNull();
	});

	it("returns null for RTF that holds no HTML", () => {
		expect(htmlFromRtf("{\\rtf1\\ansi Hello}")).toBeNull();
		expect(htmlFromRtf("{\\rtf1\\fromhtml1 plain}")).toBeNull();
	});

	it("drops what is not part of the HTML", () => {
		const rtf = "{\\rtf1\\fromhtml1 {\\*\\generator Word;}{\\*\\htmltag64 <b>}\\htmlrtf {\\b \\htmlrtf0 bold\\htmlrtf }\\htmlrtf0 {\\*\\htmltag72 </b>}}";
		expect(htmlFromRtf(rtf)).toBe("<b>bold</b>");
	});
});
