/**
 * A message is laid out one way, whoever wrote it: a `<div>` for each line, an
 * empty `<div><br></div>` for a blank one and no margin. These hold a plain
 * draft, a Markdown draft and what the composer saves to the same markup, and
 * hold reading it back and writing it again steady.
 */
import { describe, expect, it } from "vitest";
import { htmlToText, quoteHtmlForReply, textToHtml } from "./mail-html";
import { htmlToMarkdown, markdownToHtml } from "./mail-markdown";

const d = (html: string) => `<div>${html}</div>`;
const E = "<div><br></div>";

/** What the composer saves for the same text: lines in divs, Enter twice for an empty line. */
const TYPED = `${d("Dag Jan,")}${E}${d("Tot snel")}`;

describe("one markup for every writer", () => {
	it("makes a plain draft, a Markdown draft and a typed one the same", () => {
		expect(textToHtml("Dag Jan,\n\nTot snel")).toBe(TYPED);
		expect(markdownToHtml("Dag Jan,\n\nTot snel")).toBe(TYPED);
	});

	it("writes a line for each line of text and of Markdown", () => {
		expect(textToHtml("een\ntwee\ndrie")).toBe(`${d("een")}${d("twee")}${d("drie")}`);
		expect(markdownToHtml("een\ntwee\ndrie")).toBe(`${d("een")}${d("twee")}${d("drie")}`);
	});

	it("has no paragraph and no margin in anything it writes", () => {
		for (const html of [textToHtml("a\n\nb\n> q"), markdownToHtml("a\n\nb\n\n> q\n\n- x"), quoteHtmlForReply({ fromLine: "K", sentAt: "1 okt", text: "x" })]) {
			expect(html).not.toContain("<p");
			expect(html).not.toMatch(/<div[^>]*style=/);
		}
	});

	it("keeps emphasis on both lines when it runs over a line break", () => {
		expect(markdownToHtml("**a\nb**")).toBe(`${d("<b>a</b>")}${d("<b>b</b>")}`);
		expect(markdownToHtml("[een\ntwee](https://example.com)")).toBe(
			`${d('<a href="https://example.com">een</a>')}${d('<a href="https://example.com">twee</a>')}`,
		);
	});

	it("turns a blank line between blocks into one empty line, and none under a line", () => {
		const list = markdownToHtml("Intro:\n- a\n\nSlot");
		expect(list).toBe(`${d("Intro:")}<ul style="margin:0;padding-left:24px;"><li>a</li></ul>${E}${d("Slot")}`);
		expect(markdownToHtml("a\n\n\n\nb")).toBe(`${d("a")}${E}${d("b")}`);
		expect(markdownToHtml("\n\na\n\n")).toBe(d("a"));
	});

	it("collapses runs of empty lines in plain text and drops them at either end", () => {
		expect(textToHtml("a\n\n\n\nb")).toBe(`${d("a")}${E}${d("b")}`);
		expect(textToHtml("\n\na\n\n")).toBe(d("a"));
		expect(textToHtml("a\n\n> q")).toBe(`${d("a")}${E}${textToHtml("> q")}`);
	});

	it("keeps a quote's own blank lines to one, and nests quotes", () => {
		const html = textToHtml("> a\n>\n>\n>\n> b\n> > c");
		expect(html.match(/<blockquote/g)).toHaveLength(2);
		expect(html).toContain(`${d("a")}${E}${d("b")}`);
		expect(html.match(/<div><br><\/div>/g)).toHaveLength(1);
	});

	it("writes the line that introduces a quote as a line of its own", () => {
		const html = quoteHtmlForReply({ fromLine: "Kris", sentAt: "1 okt 2026", text: "Top" });
		expect(html.startsWith(`${d("Op 1 okt 2026 schreef Kris:")}<blockquote`)).toBe(true);
	});
});

describe("the plain text twin", () => {
	it("has a line for each line and one empty line for an empty one", () => {
		expect(htmlToText(TYPED)).toBe("Dag Jan,\n\nTot snel");
		expect(htmlToText(markdownToHtml("a\nb\n\nc"))).toBe("a\nb\n\nc");
		expect(htmlToText(`${d("a")}<div dir="auto"><br/></div>${d("b")}`)).toBe("a\n\nb");
	});

	it("keeps a list and a quote readable", () => {
		const text = htmlToText(markdownToHtml("Neem mee:\n- pen\n- papier\n\n> eerder\n>\n> bericht"));
		expect(text).toContain("Neem mee:\n * pen\n * papier");
		expect(text).toContain("> eerder\n> \n> bericht");
	});

	it("leaves the paragraphs of an older draft as they were", () => {
		expect(htmlToText("<p>Dag</p><p>Tot zo.</p>")).toBe("Dag\n\nTot zo.");
	});
});

describe("reading a body back and writing it again", () => {
	const typed = [
		TYPED,
		`${d("een")}${d("twee")}${E}${d("drie")}`,
		`${d("Neem mee:")}<ul style="margin:0;padding-left:24px;"><li>pen</li><li>papier</li></ul>${d("Slot")}`,
		`${d("Neem mee:")}${E}<ul style="margin:0;padding-left:24px;"><li>pen</li></ul>${E}${d("Slot")}`,
		`${d("Dank")}${E}${d("Op 1 okt schreef Kris:")}<blockquote><div>Top</div><div><br></div><div>Bericht</div></blockquote>`,
		`<ol style="margin:0;padding-left:24px;"><li>a</li></ol><ul style="margin:0;padding-left:24px;"><li>b</li></ul>`,
		`${d("<b>vet</b> en <i>schuin</i>")}${d('<a href="https://example.com">link</a>')}`,
	];

	for (const html of typed) {
		it(`is steady for ${JSON.stringify(html.slice(0, 50))}`, () => {
			const markdown = htmlToMarkdown(html);
			const again = markdownToHtml(markdown);
			expect(htmlToMarkdown(again)).toBe(markdown);
			expect(markdownToHtml(htmlToMarkdown(again))).toBe(again);
		});
	}

	it("reads an empty line as a blank one and a line under a line as a new line", () => {
		expect(htmlToMarkdown(TYPED)).toBe("Dag Jan,\n\nTot snel");
		expect(htmlToMarkdown(`${d("een")}${d("twee")}`)).toBe("een\ntwee");
	});

	it("writes the same Markdown for a Markdown body, a plain one and a typed one", () => {
		expect(htmlToMarkdown(markdownToHtml("Dag Jan,\n\nTot snel"))).toBe("Dag Jan,\n\nTot snel");
		expect(htmlToMarkdown(textToHtml("Dag Jan,\n\nTot snel"))).toBe("Dag Jan,\n\nTot snel");
		expect(htmlToMarkdown(TYPED)).toBe("Dag Jan,\n\nTot snel");
	});

	it("does not gain or lose a blank line between a line and a list", () => {
		const tight = "Neem mee:\n- pen\n- papier";
		const apart = "Neem mee:\n\n- pen\n- papier";
		expect(htmlToMarkdown(markdownToHtml(tight))).toBe(tight);
		expect(htmlToMarkdown(markdownToHtml(apart))).toBe(apart);
	});

	it("still reads paragraphs and the bare lists of an older draft or a received message", () => {
		expect(htmlToMarkdown("<p>Dag Jan,</p><p>Tot snel</p>")).toBe("Dag Jan,\n\nTot snel");
		expect(htmlToMarkdown("<p>Neem mee:</p><ul><li>pen</li></ul><p>Slot</p>")).toBe("Neem mee:\n\n- pen\n\nSlot");
		expect(htmlToMarkdown("<p><br></p><p>Dag</p>")).toBe("Dag");
		expect(htmlToMarkdown("<p>Dank</p><p>Op 1 okt schreef Kris:</p><blockquote><p>Top</p></blockquote>")).toBe(
			"Dank\n\nOp 1 okt schreef Kris:\n\n> Top",
		);
	});
});
