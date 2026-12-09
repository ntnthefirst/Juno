import JSZip from "jszip";
import { describe, expect, it } from "vitest";
import { sanitiseDocumentHtml } from "./file-jobs";
import { ebookAsText, ebookBody, plainText, readEpub, resolveInBook } from "./epub-read";

const PIXEL = Uint8Array.from(
	Buffer.from(
		"iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==",
		"base64",
	),
);

const CONTAINER =
	'<?xml version="1.0"?><container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container"><rootfiles><rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/></rootfiles></container>';

function opf(spine: string[], extraManifest = "") {
	return (
		'<?xml version="1.0"?><package xmlns="http://www.idpf.org/2007/opf" version="3.0"><metadata xmlns:dc="http://purl.org/dc/elements/1.1/">' +
		"<dc:title>De Lange Reis</dc:title><dc:creator>An Peeters</dc:creator></metadata><manifest>" +
		spine.map((id) => `<item id="${id}" href="${id}.xhtml" media-type="application/xhtml+xml"/>`).join("") +
		'<item id="pic" href="images/pixel.png" media-type="image/png"/>' +
		extraManifest +
		"</manifest><spine>" +
		spine.map((id) => `<itemref idref="${id}"/>`).join("") +
		"</spine></package>"
	);
}

const chapter = (body: string) =>
	`<?xml version="1.0"?><html xmlns="http://www.w3.org/1999/xhtml"><head><title>Hoofdstuk titel</title><style>p{color:red}</style></head><body>${body}</body></html>`;

async function epub(files: Record<string, string | Uint8Array>): Promise<Uint8Array> {
	const zip = new JSZip();
	zip.file("mimetype", "application/epub+zip");
	zip.file("META-INF/container.xml", CONTAINER);
	for (const [name, data] of Object.entries(files)) zip.file(name, data);
	return zip.generateAsync({ type: "uint8array" });
}

describe("readEpub", () => {
	it("draws the chapters in spine order with the title, the author and the pictures inside the book", async () => {
		const bytes = await epub({
			"OEBPS/content.opf": opf(["two", "one"]),
			"OEBPS/one.xhtml": chapter("<h1>Eerste</h1><p>Eerste tekst.</p>"),
			"OEBPS/two.xhtml": chapter(
				'<p onclick="x()">Tweede <a href="https://evil.example">tekst</a>.</p><img src="images/pixel.png" alt="p"/><img src="https://tracker.example/p.gif"/><script>x()</script>',
			),
			"OEBPS/images/pixel.png": PIXEL,
		});
		const book = await readEpub(bytes, sanitiseDocumentHtml, 10_000);
		expect(book.title).toBe("De Lange Reis");
		expect(book.author).toBe("An Peeters");
		expect(book.html.indexOf("Tweede")).toBeLessThan(book.html.indexOf("Eerste"));
		expect(book.html).toContain("data:image/png;base64,iVBOR");
		expect(book.html).not.toContain("tracker.example");
		expect(book.html).not.toContain("evil.example");
		expect(book.html).not.toContain("onclick");
		expect(book.html).not.toContain("script");
		expect(book.html).not.toContain("Hoofdstuk titel");
		expect(book.html).not.toContain("color:red");
		expect(book.truncated).toBe(false);
		expect(ebookAsText(book)).toContain("Eerste tekst.");
		expect(ebookBody(book)).toContain("<h1>De Lange Reis</h1>");
	});

	it("only draws a picture that is a picture, whatever its name says", async () => {
		const bytes = await epub({
			"OEBPS/content.opf": opf(["one"]),
			"OEBPS/one.xhtml": chapter('<p>Tekst</p><img src="images/pixel.png"/>'),
			"OEBPS/images/pixel.png": new Uint8Array(Buffer.from("<svg onload='x()'/>")),
		});
		const book = await readEpub(bytes, sanitiseDocumentHtml, 10_000);
		expect(book.html).not.toContain("<img");
	});

	it("cuts a long book at the limit and says so", async () => {
		const paragraph = `<p>${"woord ".repeat(200)}</p>`;
		const bytes = await epub({
			"OEBPS/content.opf": opf(["one", "two", "three"]),
			"OEBPS/one.xhtml": chapter(paragraph),
			"OEBPS/two.xhtml": chapter(paragraph),
			"OEBPS/three.xhtml": chapter("<p>Laatste</p>"),
		});
		const book = await readEpub(bytes, sanitiseDocumentHtml, 1500);
		expect(book.truncated).toBe(true);
		expect(book.html).not.toContain("Laatste");
		expect(ebookBody(book)).toContain("The rest of this book is not shown");
	});

	it("does not follow a reference out of the book", async () => {
		expect(resolveInBook("OEBPS/", "../../etc/passwd")).toBeNull();
		expect(resolveInBook("OEBPS/", "https://x.example/a.png")).toBeNull();
		expect(resolveInBook("OEBPS/", "../images/a%20b.png#top")).toBe("images/a b.png");
		expect(resolveInBook("OEBPS/text/", "/OEBPS/a.png")).toBe("OEBPS/a.png");
	});

	it("leaves out a chapter that unpacks to more than a chapter should, and says the book goes on", async () => {
		const bytes = await epub({
			"OEBPS/content.opf": opf(["one", "two"]),
			"OEBPS/one.xhtml": chapter(`<p>${"a".repeat(3 * 1024 * 1024)}</p>`),
			"OEBPS/two.xhtml": chapter("<p>Gewone tekst</p>"),
		});
		const book = await readEpub(bytes, sanitiseDocumentHtml, 10_000);
		expect(book.html).toContain("Gewone tekst");
		expect(book.truncated).toBe(true);
	});

	it("refuses a ZIP that is not a book", async () => {
		const zip = new JSZip();
		zip.file("hello.txt", "hi");
		await expect(readEpub(await zip.generateAsync({ type: "uint8array" }), sanitiseDocumentHtml, 1000)).rejects.toThrow();
		await expect(readEpub(new Uint8Array([1, 2, 3]), sanitiseDocumentHtml, 1000)).rejects.toThrow();
	});
});

describe("plainText", () => {
	it("puts a line to each block", () => {
		expect(plainText("<h1>Titel</h1><p>Een</p><p>Twee<br>drie</p>")).toBe("Titel\nEen\nTwee\ndrie");
	});
});
