import { describe, expect, it } from "vitest";
import { htmlToMarkdown, markdownToHtml } from "./mail-markdown";
import { textToHtml } from "./mail-html";
import { sanitiseHtml } from "./mail-sanitise";

/** A line the way the composer writes it, and its empty line. */
const d = (html: string) => `<div>${html}</div>`;
const E = "<div><br></div>";

/** The house style every list in a written message carries. */
const lists = (html: string) => html.replace(/<(ul|ol)>/g, '<$1 style="margin:0;padding-left:24px;">');

describe("markdownToHtml", () => {
	it("makes a line for each line and an empty line between blocks, the way textToHtml does", () => {
		expect(markdownToHtml("Dag Jan,\nfijne dag\n\nTot snel")).toBe(
			`${d("Dag Jan,")}${d("fijne dag")}${E}${d("Tot snel")}`,
		);
		expect(markdownToHtml("Dag\n\nTot snel")).toBe(textToHtml("Dag\n\nTot snel"));
	});

	it("writes bold, italic, bold italic and underline with the tags the editor writes", () => {
		expect(markdownToHtml("**a** *b* ***c*** <u>d</u>")).toBe(
			d("<b>a</b> <i>b</i> <b><i>c</i></b> <u>d</u>"),
		);
		expect(markdownToHtml("**bold with *italic* inside**")).toBe(d("<b>bold with <i>italic</i> inside</b>"));
	});

	it("leaves stars that are not emphasis alone", () => {
		expect(markdownToHtml("2 * 3 * 4")).toBe(d("2 * 3 * 4"));
		expect(markdownToHtml("a ** b")).toBe(d("a ** b"));
		expect(markdownToHtml("\\*not italic\\*")).toBe(d("*not italic*"));
	});

	it("makes bullet and numbered lists, with one nested level", () => {
		expect(markdownToHtml("- een\n- twee\n  - twee a\n  - twee b\n- drie")).toBe(
			lists("<ul><li>een</li><li>twee<ul><li>twee a</li><li>twee b</li></ul></li><li>drie</li></ul>"),
		);
		expect(markdownToHtml("1. een\n2. twee")).toBe(lists("<ol><li>een</li><li>twee</li></ol>"));
		expect(markdownToHtml("1. een\n   - sub\n2. twee")).toBe(
			lists("<ol><li>een<ul><li>sub</li></ul></li><li>twee</li></ol>"),
		);
	});

	it("ends a paragraph where a list starts", () => {
		expect(markdownToHtml("Neem mee:\n- pen\n- papier")).toBe(lists(`${d("Neem mee:")}<ul><li>pen</li><li>papier</li></ul>`));
	});

	it("keeps a list going over a blank line and splits on a change of kind", () => {
		expect(markdownToHtml("- a\n\n- b")).toBe(lists("<ul><li>a</li><li>b</li></ul>"));
		expect(markdownToHtml("- a\n1. b")).toBe(lists("<ul><li>a</li></ul><ol><li>b</li></ol>"));
	});

	it("makes links from https and mailto only", () => {
		expect(markdownToHtml("[site](https://example.com/a?b=1&c=2)")).toBe(
			d('<a href="https://example.com/a?b=1&amp;c=2">site</a>'),
		);
		expect(markdownToHtml("[mail](mailto:jan@example.com)")).toBe(d('<a href="mailto:jan@example.com">mail</a>'));
		expect(markdownToHtml("[**vet**](https://example.com/x_(y))")).toBe(
			d('<a href="https://example.com/x_(y)"><b>vet</b></a>'),
		);
	});

	it("writes a link it will not make as inert text", () => {
		for (const bad of ["javascript:alert(1)", "http://example.com", "data:text/html,x", "tel:123", "//evil.test", "https://"]) {
			const html = markdownToHtml(`[klik](${bad})`);
			expect(html).not.toContain("<a ");
			expect(html).not.toContain("href");
			expect(html).toContain("[klik]");
		}
	});

	it("makes quotes, nested", () => {
		const html = markdownToHtml("> eerste\n> > diepe\n\nantwoord");
		expect(html).toMatch(/^<blockquote style="[^"]+">/);
		expect(html).toContain("eerste");
		expect(html.match(/<blockquote/g)).toHaveLength(2);
		expect(html).toContain(`</blockquote>${E}${d("antwoord")}`);
	});

	it("escapes everything else, and accepts no raw HTML", () => {
		const html = markdownToHtml(
			'<script>alert(1)</script> <img src=x onerror=alert(1)> <b>x</b> <a href="javascript:alert(1)">y</a> "q" & \'s\'',
		);
		expect(html).not.toContain("<script");
		expect(html).not.toContain("<img");
		expect(html).not.toContain("<b>");
		expect(html).not.toContain("<a ");
		expect(html).toContain("&lt;script&gt;");
		expect(html).toContain("&amp;");
		expect(html).toContain("&quot;q&quot;");
	});

	it("cannot be made to break out of an attribute or a tag", () => {
		const html = markdownToHtml('[x](https://a.test/"onmouseover="alert(1))');
		expect(html).not.toContain("<a ");
		const text = markdownToHtml("<u>a</u onclick=x> <u>b</u>");
		expect(text).not.toContain("<u onclick");
		expect(text).toContain("&lt;/u onclick=x&gt;");
		expect(markdownToHtml("# heading\n![img](https://a.test/x.png)")).not.toContain("<img");
	});

	it("does not nest links", () => {
		expect(markdownToHtml("[a [b](https://x.test) c](https://y.test)")).not.toMatch(/<a [^>]*><a /);
	});

	it("turns a variable into the chip the editor shows, and never inside an address", () => {
		const html = markdownToHtml("Dag {{first_name}},\n\n[hier](https://a.test/{{first_name}})");
		expect(html).toContain('<span data-juno-variable="first_name" contenteditable="false">First name</span>');
		expect(html).toContain('<a href="https://a.test/{{first_name}}">hier</a>');
		expect(markdownToHtml("{{unknown}}")).toBe(d("{{unknown}}"));
	});

	it("is empty for an empty body", () => {
		expect(markdownToHtml("")).toBe("");
		expect(markdownToHtml("\n\n  \n")).toBe("");
	});
});

describe("htmlToMarkdown", () => {
	it("reads what the editor writes", () => {
		const html =
			'Dag <b>Jan</b>,<div>een <i>schuine</i> en <u>onderstreepte</u> regel</div><div><br></div>' +
			'<div>met een <a href="https://example.com">link</a></div><ul><li>een</li><li>twee</li></ul>' +
			"<ol><li>a</li><li>b</li></ol>";
		expect(htmlToMarkdown(html)).toBe(
			"Dag **Jan**,\neen *schuine* en <u>onderstreepte</u> regel\n\nmet een [link](https://example.com)\n\n- een\n- twee\n\n1. a\n2. b",
		);
	});

	it("reads strong and em, and style based formatting", () => {
		expect(htmlToMarkdown("<p><strong>a</strong> <em>b</em></p>")).toBe("**a** *b*");
		expect(htmlToMarkdown('<p><span style="font-weight:700">a</span> <span style="font-style: italic">b</span></p>')).toBe(
			"**a** *b*",
		);
		expect(htmlToMarkdown('<p><b style="font-weight:normal">gewoon</b></p>')).toBe("gewoon");
	});

	it("moves whitespace outside the markers", () => {
		expect(htmlToMarkdown("<p><b>vet </b>daarna</p>")).toBe("**vet** daarna");
		expect(htmlToMarkdown("<p>a<b> </b>b</p>")).toBe("a b");
		expect(htmlToMarkdown("<p><b>a</b><b>b</b></p>")).toBe("**ab**");
	});

	it("keeps the real target of a link, and drops one it cannot write", () => {
		expect(htmlToMarkdown('<p><a href="https://example.com/a b(c)">x</a></p>')).toBe(
			"[x](https://example.com/a%20b%28c%29)",
		);
		expect(htmlToMarkdown('<p><a href="javascript:alert(1)">x</a></p>')).toBe("x");
		expect(htmlToMarkdown('<p><a data-href="https://example.com">x</a></p>')).toBe("[x](https://example.com)");
		expect(htmlToMarkdown('<p><a href="https://example.com"><img src="a.png"></a></p>')).toBe(
			"[https://example.com](https://example.com)",
		);
	});

	it("escapes text that would read as markdown", () => {
		expect(htmlToMarkdown("<p>2 * 3 [x] \\ &lt;u&gt;</p>")).toBe("2 \\* 3 \\[x\\] \\\\ \\<u>");
		expect(htmlToMarkdown("<p>- niet een lijst</p>")).toBe("\\- niet een lijst");
		expect(htmlToMarkdown("<p>1. niet</p>")).toBe("1\\. niet");
		expect(htmlToMarkdown("<p>&gt; geen quote</p>")).toBe("\\> geen quote");
	});

	it("flattens headings, tables and quotes", () => {
		expect(htmlToMarkdown("<h1>Titel</h1><p>tekst</p>")).toBe("**Titel**\n\ntekst");
		expect(
			htmlToMarkdown("<table><tr><th>Naam</th><th>Prijs</th></tr><tr><td>Pen</td><td>2</td></tr></table>"),
		).toBe("Naam | Prijs\nPen | 2");
		expect(htmlToMarkdown("<blockquote><p>een</p><p>twee</p><blockquote>diep</blockquote></blockquote>")).toBe(
			"> een\n>\n> twee\n>\n> > diep",
		);
	});

	it("reads through layout tables", () => {
		expect(
			htmlToMarkdown(
				'<table><tr><td><table><tr><td><p>Dag <b>Jan</b></p><ul><li>a</li></ul></td></tr></table></td></tr></table>',
			),
		).toBe("Dag **Jan**\n\n- a");
	});

	it("leaves out images, styles, scripts and hidden elements", () => {
		const html =
			'<style>p{color:red}</style><script>alert(1)</script><div style="display:none">preheader</div>' +
			'<p>zichtbaar<img src="https://a.test/x.png" alt="pixel"></p><span hidden>weg</span>' +
			'<div style="max-height:0;overflow:hidden">ook weg</div><p>einde</p>';
		expect(htmlToMarkdown(html)).toBe("zichtbaar\n\neinde");
	});

	it("reads nested lists one level deep and flattens deeper ones", () => {
		expect(htmlToMarkdown("<ul><li>a<ul><li>b<ul><li>c</li></ul></li></ul></li></ul>")).toBe("- a\n  - b\n  - c");
	});

	it("writes a chip as its token", () => {
		expect(
			htmlToMarkdown('<p>Dag <span data-juno-variable="first_name" contenteditable="false">First name</span>,</p>'),
		).toBe("Dag {{first_name}},");
	});

	it("reads the sanitised document of a received message", () => {
		const { document } = sanitiseHtml(
			'<html><head><style>.x{color:red}</style></head><body><p>Hallo <b>wereld</b></p>' +
				'<p><a href="https://example.com/x">link</a> <a href="javascript:alert(1)">kwaad</a></p>' +
				'<div style="display:none">verborgen</div><img src="https://tracker.test/p.gif"></body></html>',
		);
		expect(htmlToMarkdown(document)).toBe("Hallo **wereld**\n\n[link](https://example.com/x) kwaad");
	});

	it("reads a plain text body written by textToHtml", () => {
		expect(htmlToMarkdown(textToHtml("Dag\nJan\n\n> geciteerd"))).toBe("Dag\nJan\n\n> geciteerd");
	});
});

describe("round trip", () => {
	const samples = [
		"Dag Jan,\n\nBedankt voor je bericht.",
		"Regel een\nregel twee\n\nNieuwe alinea",
		"**vet** en *schuin* en <u>onderstreept</u> en ***allebei***",
		"**vet met *schuin* erin** en *schuin met **vet** erin*",
		"- een\n- twee\n  - twee a\n  - twee b\n- drie",
		"1. eerste\n2. tweede\n  - sub",
		"Intro:\n\n- a\n- b\n\nSlot",
		"Zie [de site](https://example.com/pad?a=1&b=2) of [mail](mailto:jan@example.com).",
		"> geciteerd\n>\n> tweede alinea\n>\n> > dieper\n\nantwoord",
		"2 \\* 3 en \\[haakjes\\] en \\\\ en \\<u>geen\\</u>",
		"\\- geen lijst\n\n1\\. ook niet\n\n\\> geen quote",
		"Dag {{first_name}}, groeten van {{my_name}}",
		"[**vet** in link](https://example.com)",
		"**a**\n\n**b**",
	];

	for (const sample of samples) {
		it(`is stable for ${JSON.stringify(sample.slice(0, 40))}`, () => {
			const once = htmlToMarkdown(markdownToHtml(sample));
			expect(once).toBe(sample);
			expect(htmlToMarkdown(markdownToHtml(once))).toBe(once);
		});
	}
});
