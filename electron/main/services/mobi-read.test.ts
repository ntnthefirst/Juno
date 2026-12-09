import { describe, expect, it } from "vitest";
import { sanitiseDocumentHtml } from "./file-jobs";
import { ebookAsText, ebookBody } from "./epub-read";
import { isMobiBytes, KINDLE_COMPRESSION, KINDLE_LOCKED, KINDLE_NEWER, palmDocUnpack, readMobi } from "./mobi-read";
import { mobiFile, palmDocPack } from "./mobi-fixtures";

const PIXEL = Uint8Array.from(
	Buffer.from(
		"iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==",
		"base64",
	),
);

const HTML =
	"<html><head><title>x</title></head><body><h1>De Lange Reis</h1>" +
	'<p onclick="x()">Eerste zin met een <a href="https://evil.example" filepos="000123">verwijzing</a>.</p>' +
	"<mbp:pagebreak/><p>Tweede alinea.</p><script>x()</script></body></html>";

function read(bytes: Uint8Array, limit = 10_000) {
	return readMobi(bytes, sanitiseDocumentHtml, limit);
}

describe("PalmDOC compression", () => {
	it("unpacks what the packer made, back references and all", () => {
		const text = Buffer.from("de kat zit op de mat en de kat zit op de mat, één keer \u0001 en nog een keer ".repeat(30), "utf8");
		const packed = palmDocPack(text);
		expect(packed.length).toBeLessThan(text.length);
		expect(Buffer.from(palmDocUnpack(packed)).equals(text)).toBe(true);
	});

	it("throws for a back reference that points before the start", () => {
		expect(() => palmDocUnpack(Uint8Array.from([0x61, 0x80, 0x10]))).toThrow();
		expect(() => palmDocUnpack(Uint8Array.from([0x80, 0x00]))).toThrow();
	});

	it("never unpacks past the size one record may have", () => {
		// A letter, then back references of ten bytes each, which is far more output than input.
		const bomb = Uint8Array.from([0x61, ...Array.from({ length: 40_000 }, () => [0x80, 0x0f]).flat()]);
		expect(palmDocUnpack(bomb).length).toBe(64 * 1024);
	});
});

describe("readMobi", () => {
	it("reads a compressed book as one page, with its title and author", () => {
		const bytes = mobiFile({ html: HTML, title: "De Lange Reis", author: "An Peeters" });
		expect(isMobiBytes(bytes)).toBe(true);
		const book = read(bytes);
		expect(book.title).toBe("De Lange Reis");
		expect(book.author).toBe("An Peeters");
		expect(book.html).toContain("Eerste zin");
		expect(book.html.indexOf("Eerste")).toBeLessThan(book.html.indexOf("Tweede"));
		expect(book.html).toContain("<a>verwijzing</a>");
		expect(book.html).not.toContain("evil.example");
		expect(book.html).not.toContain("onclick");
		expect(book.html).not.toContain("script");
		expect(book.text).toContain("Tweede alinea.");
		expect(book.truncated).toBe(false);
		expect(ebookBody(book)).toContain("<h1>De Lange Reis</h1>");
		expect(ebookAsText(book)).toContain("Author: An Peeters");
	});

	it("reads an uncompressed book", () => {
		const book = read(mobiFile({ html: HTML, compression: 1 }));
		expect(book.text).toContain("Eerste zin");
	});

	it("reads Windows-1252 and UTF-8 text as the book says", () => {
		const html = "<html><body><p>Café crème</p></body></html>";
		expect(read(mobiFile({ html, encoding: 1252 })).text).toBe("Café crème");
		expect(read(mobiFile({ html, encoding: 65001 })).text).toBe("Café crème");
	});

	it("joins records and drops the trailing entries and the split-character overlap of each", () => {
		const long = `<html><body>${Array.from({ length: 400 }, (_, i) => `<p>Zin ${i} van het boek.</p>`).join("")}</body></html>`;
		const book = read(mobiFile({ html: long, recordSize: 1000, extraFlags: 3 }), 100_000);
		expect(book.text).toContain("Zin 0 van het boek.");
		expect(book.text).toContain("Zin 399 van het boek.");
		expect(book.text).not.toContain("\u0011");
		expect(book.text.split("\n").length).toBe(400);
	});

	it("puts pictures from inside the book in place and leaves out the rest", () => {
		const html =
			'<html><body><p>Voor</p><img recindex="00001" alt="x"><img src="https://tracker.example/p.gif"><img recindex="00009"><p>Na</p></body></html>';
		const book = read(mobiFile({ html, images: [PIXEL] }));
		expect(book.html).toContain("data:image/png;base64,iVBOR");
		expect(book.html).not.toContain("tracker.example");
		expect(book.html.match(/<img/g)).toHaveLength(1);
	});

	it("shows the cover the book names", () => {
		const book = read(mobiFile({ html: "<html><body><p>Tekst</p></body></html>", images: [PIXEL], coverIndex: 0 }));
		expect(book.html.indexOf("<img")).toBeLessThan(book.html.indexOf("Tekst"));
		expect(book.html).toContain('alt="Cover"');
	});

	it("does not take a picture record that is not a picture", () => {
		const book = read(mobiFile({ html: '<html><body><p>Tekst</p><img recindex="1"></body></html>', images: [Uint8Array.from([1, 2, 3, 4, 5, 6, 7, 8, 9, 10])] }));
		expect(book.html).not.toContain("<img");
	});

	it("stops at the limit and says the book goes on, without unpacking all of it", () => {
		const long = `<html><body>${Array.from({ length: 3000 }, (_, i) => `<p>Zin ${i} van het boek.</p>`).join("")}</body></html>`;
		const book = read(mobiFile({ html: long, recordSize: 4096 }), 2000);
		expect(book.truncated).toBe(true);
		expect(book.text.length).toBeLessThanOrEqual(2000);
		expect(book.text).toContain("Zin 0 van het boek.");
	});

	it("says a locked book is locked, in the sentence a person reads", () => {
		for (const encryption of [1, 2]) expect(() => read(mobiFile({ html: HTML, encryption }))).toThrow(KINDLE_LOCKED);
	});

	it("says plainly when a book uses the Huffman compression or the newer layout", () => {
		expect(() => read(mobiFile({ html: HTML, compression: 17480 }))).toThrow(KINDLE_COMPRESSION);
		expect(() => read(mobiFile({ html: HTML, version: 8 }))).toThrow(KINDLE_NEWER);
	});

	it("refuses bytes that are not a Mobipocket book", () => {
		expect(isMobiBytes(Buffer.from("not a book at all, only some text that is long enough to try".repeat(3)))).toBe(false);
		expect(() => read(Buffer.from("x".repeat(200)))).toThrow();
		expect(() => read(new Uint8Array(0))).toThrow();
	});

	it("throws for a truncated file instead of reading past its end", () => {
		const bytes = mobiFile({ html: HTML, title: "Titel" });
		for (const cut of [10, 70, 100, 200, 300, bytes.length - 30]) {
			try {
				read(bytes.subarray(0, cut));
			} catch (error) {
				expect(error).toBeInstanceOf(Error);
			}
		}
		expect(() => read(bytes.subarray(0, 90))).toThrow();
	});

	it("throws for a book with no text and for records whose list lies", () => {
		expect(() => read(mobiFile({ html: "<html><body></body></html>" }))).toThrow(/no text/);
		const lying = Uint8Array.from(mobiFile({ html: HTML }));
		// The second record starts far past the end of the file.
		new DataView(lying.buffer).setUint32(78 + 2 * 8, 0x7fffffff);
		expect(() => read(lying)).toThrow();
	});

	it("claims more text records than the file has, and reads the ones it has", () => {
		const bytes = Uint8Array.from(mobiFile({ html: HTML }));
		// The record count in the first record, at 8 bytes into it.
		const first = new DataView(bytes.buffer).getUint32(78);
		new DataView(bytes.buffer).setUint16(first + 8, 60_000);
		expect(read(bytes).text).toContain("Eerste zin");
	});

	it("never throws anything but an error, whatever bytes it is given", () => {
		const base = mobiFile({ html: HTML, title: "Titel", author: "Schrijver", images: [PIXEL], coverIndex: 0 });
		let seed = 11;
		for (let round = 0; round < 200; round += 1) {
			const bytes = Uint8Array.from(base);
			for (let i = 0; i < 12; i += 1) {
				seed = (seed * 1103515245 + 12345) & 0x7fffffff;
				bytes[seed % bytes.length] = (seed >> 8) & 0xff;
			}
			try {
				read(bytes);
			} catch (error) {
				expect(error).toBeInstanceOf(Error);
			}
		}
	});
});
