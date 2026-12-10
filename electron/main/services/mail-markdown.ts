/**
 * Mail bodies as Markdown, for an agent.
 *
 * An agent reads and writes the same formatting the compose editor offers:
 * bold, italic, underline, bullet and numbered lists, links and quotes. The
 * subset is small and fixed, so what an agent writes is what the editor can
 * show and what the editor wrote can be read back.
 *
 * Writing (`markdownToHtml`): the HTML is built here, from parsed tokens, with
 * a fixed set of tags. Every piece of text goes through escapeHtml, a link is
 * kept only when its address is https or mailto, and the only raw HTML that is
 * understood is `<u>`. There is no passthrough, so the output is safe by
 * construction and nothing needs to be sanitised after it.
 *
 * Reading (`htmlToMarkdown`): walks a parsed document and writes the same
 * subset back. Anything outside it is flattened to its text: headings become a
 * bold line, a table becomes one line per row, pictures, styles, scripts and
 * hidden elements are left out.
 *
 * Known limit: emphasis that nests with partly overlapping edges, such as bold
 * text that ends where an italic run inside it also ends, can come out with a
 * stray star. Text that is written one construct at a time is stable.
 */
import { DomUtils, parseDocument } from "htmlparser2";
import type { ChildNode, Element } from "domhandler";
import type { ComposeBlockVariable } from "../../shared/types";
import { LIST_STYLE } from "../../shared/mail-list-style";
import { chipHtml, VARIABLE_ATTRIBUTE, VARIABLE_NAMES } from "../../shared/mail-variables";
import { EMPTY_LINE, lineOf } from "../../shared/mail-lines";
import { QUOTE_STYLE } from "./mail-html";
import { escapeHtml } from "./template-render";

// ---------------------------------------------------------------------------
// Markdown to HTML
// ---------------------------------------------------------------------------

const TOKEN = new RegExp(`\\{\\{(${VARIABLE_NAMES.join("|")})\\}\\}`, "g");
const PUNCTUATION = /[!-/:-@[-`{-~]/;

/** A variable written as {{name}} becomes the chip the editor shows; the fill step reads either. */
function escapeText(text: string): string {
	return escapeHtml(text).replace(TOKEN, (_token, name: string) => chipHtml(name as ComposeBlockVariable));
}

function isSpace(char: string | undefined): boolean {
	return char === undefined || /\s/.test(char);
}

function hasControl(text: string): boolean {
	return [...text].some((char) => char.charCodeAt(0) < 32 || char.charCodeAt(0) === 127);
}

/** The address of a link, or null when it is not one Juno writes into a message. */
function safeHref(raw: string): string | null {
	const url = raw.trim();
	if (!url || /[\s<>"`\\]/.test(url) || hasControl(url)) return null;
	let parsed: URL;
	try {
		parsed = new URL(url);
	} catch {
		return null;
	}
	if (parsed.protocol === "https:") return parsed.hostname ? url : null;
	if (parsed.protocol === "mailto:") return url.length > "mailto:".length ? url : null;
	return null;
}

/**
 * Where the closing stars of an emphasis that opened at `start` are, if
 * anywhere. A run of stars closes only when text comes right before it, and a
 * longer run than the opener closes with its last stars, so the first ones
 * close whatever was opened inside.
 */
function findCloser(text: string, start: number, size: number): number | null {
	let k = start;
	while (k < text.length) {
		const char = text[k];
		if (char === "\\") {
			k += 2;
			continue;
		}
		if (char !== "*") {
			k += 1;
			continue;
		}
		let end = k;
		while (text[end] === "*") end += 1;
		const length = end - k;
		if (k > start && !isSpace(text[k - 1])) {
			if (size === 1) {
				if (length === 1) return k;
				if (length >= 3) return end - 1;
			} else if (size === 2) {
				if (length >= 2) return end - 2;
			} else if (length >= 3) {
				return end - 3;
			}
		}
		k = end;
	}
	return null;
}

function emphasisAt(text: string, index: number, length: number): { html: string; end: number } | null {
	if (isSpace(text[index + length])) return null;
	const sizes = length === 1 ? [1] : length === 2 ? [2] : [3, 2, 1];
	for (const size of sizes) {
		const start = index + size;
		const closer = findCloser(text, start, size);
		if (closer === null) continue;
		const content = text.slice(start, closer);
		if (!content || /\s$/.test(content)) continue;
		const inner = inlineHtml(content, true);
		const html = size === 3 ? `<b><i>${inner}</i></b>` : size === 2 ? `<b>${inner}</b>` : `<i>${inner}</i>`;
		return { html, end: closer + size };
	}
	return null;
}

function linkAt(text: string, index: number): { html: string; end: number } | null {
	let depth = 0;
	let close = -1;
	for (let j = index; j < text.length; j += 1) {
		const char = text[j];
		if (char === "\\") {
			j += 1;
			continue;
		}
		if (char === "[") depth += 1;
		else if (char === "]") {
			depth -= 1;
			if (depth === 0) {
				close = j;
				break;
			}
		}
	}
	if (close < 0 || text[close + 1] !== "(") return null;
	let end = -1;
	let parens = 1;
	for (let k = close + 2; k < text.length; k += 1) {
		const char = text[k];
		if (char === "(") parens += 1;
		else if (char === ")") {
			parens -= 1;
			if (parens === 0) {
				end = k;
				break;
			}
		}
	}
	if (end < 0) return null;
	const label = text.slice(index + 1, close);
	const href = safeHref(text.slice(close + 2, end));
	// A link that is not allowed is not dropped silently: its source stays on the
	// page as plain text, so the person reading the draft sees what was asked for.
	if (href === null) return { html: escapeText(text.slice(index, end + 1)), end: end + 1 };
	const shown = label.trim() ? inlineHtml(label, false) : escapeText(href);
	return { html: `<a href="${escapeHtml(href)}">${shown}</a>`, end: end + 1 };
}

/** One paragraph of Markdown as inline HTML. A newline is kept for the caller to turn into a break. */
function inlineHtml(text: string, allowLinks: boolean): string {
	let out = "";
	let literal = "";
	const flush = () => {
		if (literal) {
			out += escapeText(literal);
			literal = "";
		}
	};
	let i = 0;
	while (i < text.length) {
		const char = text[i]!;
		const next = text[i + 1];
		if (char === "\\" && next !== undefined && PUNCTUATION.test(next)) {
			literal += next;
			i += 2;
			continue;
		}
		if (char === "*") {
			let end = i;
			while (text[end] === "*") end += 1;
			let length = end - i;
			if (length > 3) {
				literal += "*".repeat(length - 3);
				i += length - 3;
				length = 3;
			}
			const found = emphasisAt(text, i, length);
			if (found) {
				flush();
				out += found.html;
				i = found.end;
			} else {
				literal += "*".repeat(length);
				i += length;
			}
			continue;
		}
		if (char === "[" && allowLinks) {
			const found = linkAt(text, i);
			if (found) {
				flush();
				out += found.html;
				i = found.end;
				continue;
			}
		}
		if (char === "<" && text.slice(i, i + 3).toLowerCase() === "<u>") {
			const close = /<\/u>/i.exec(text.slice(i + 3));
			if (close && close.index > 0) {
				flush();
				out += `<u>${inlineHtml(text.slice(i + 3, i + 3 + close.index), allowLinks)}</u>`;
				i += 3 + close.index + 4;
				continue;
			}
		}
		literal += char;
		i += 1;
	}
	flush();
	return out;
}

/**
 * Inline HTML cut at its line breaks, each line closing the tags still open
 * and the next one opening them again, so emphasis that runs over a line break
 * stays emphasis on both lines.
 */
function splitLines(html: string): string[] {
	const lines: string[] = [];
	const open: { name: string; tag: string }[] = [];
	let current = "";
	for (const token of html.match(/<\/?[a-z][^>]*>|\n|[^<\n]+/gi) ?? []) {
		if (token === "\n") {
			lines.push(current + [...open].reverse().map((entry) => `</${entry.name}>`).join(""));
			current = open.map((entry) => entry.tag).join("");
			continue;
		}
		current += token;
		const tag = /^<(\/)?([a-z][a-z0-9]*)/i.exec(token);
		if (!tag) continue;
		if (tag[1]) open.pop();
		else open.push({ name: tag[2]!.toLowerCase(), tag: token });
	}
	lines.push(current);
	return lines;
}

/** A paragraph of Markdown as the composer's lines, one `<div>` for each line it was written on. */
function lineHtml(lines: string[]): string {
	return splitLines(inlineHtml(lines.map((line) => line.trim()).join("\n"), true))
		.map(lineOf)
		.join("");
}

/** An item's text. An item is one list entry, so its lines stay together inside the one `<li>`. */
function itemHtml(lines: string[]): string {
	return inlineHtml(lines.map((line) => line.trim()).join("\n"), true).replace(/\n/g, "<br>");
}

const QUOTE_LINE = /^ {0,3}>[ \t]?/;
const ITEM_LINE = /^([ \t]*)(-|\d{1,9}\.)[ \t]+(.*)$/;

type Item = { lines: string[]; children: List[] };
type List = { ordered: boolean; items: Item[] };

function indentOf(whitespace: string): number {
	return whitespace.replace(/\t/g, "  ").length;
}

function startsBlock(line: string): boolean {
	return QUOTE_LINE.test(line) || ITEM_LINE.test(line);
}

/** Reads one list from the lines, at index, and says where it stopped. One nesting level is understood. */
function readList(lines: string[], from: number): { list: List; end: number } {
	const first = ITEM_LINE.exec(lines[from]!)!;
	const list: List = { ordered: first[2] !== "-", items: [] };
	let i = from;
	while (i < lines.length) {
		let line = lines[i]!;
		if (!line.trim()) {
			let peek = i + 1;
			while (peek < lines.length && !lines[peek]!.trim()) peek += 1;
			if (peek >= lines.length || !ITEM_LINE.test(lines[peek]!)) break;
			i = peek;
			line = lines[i]!;
		}
		const item = ITEM_LINE.exec(line);
		if (item) {
			const ordered = item[2] !== "-";
			const nested = indentOf(item[1]!) >= 2 && list.items.length > 0;
			if (!nested) {
				if (ordered !== list.ordered) break;
				list.items.push({ lines: [item[3]!], children: [] });
			} else {
				const parent = list.items[list.items.length - 1]!;
				let child = parent.children[parent.children.length - 1];
				if (!child || child.ordered !== ordered) {
					child = { ordered, items: [] };
					parent.children.push(child);
				}
				child.items.push({ lines: [item[3]!], children: [] });
			}
			i += 1;
			continue;
		}
		if (list.items.length > 0 && indentOf(/^[ \t]*/.exec(line)![0]) >= 2) {
			const parent = list.items[list.items.length - 1]!;
			const child = parent.children[parent.children.length - 1];
			(child ? child.items[child.items.length - 1]! : parent).lines.push(line);
			i += 1;
			continue;
		}
		break;
	}
	return { list, end: i };
}

function listHtml(list: List): string {
	const tag = list.ordered ? "ol" : "ul";
	const items = list.items
		.map((item) => `<li>${itemHtml(item.lines)}${item.children.map(listHtml).join("")}</li>`)
		.join("");
	return `<${tag} style="${LIST_STYLE}">${items}</${tag}>`;
}

function blocksHtml(lines: string[]): string {
	const out: string[] = [];
	// A blank line between two blocks is one empty line, as typing Enter twice is.
	// One at either end of the text would only add space around it, so it is dropped.
	let blank = false;
	const add = (html: string) => {
		if (blank && out.length > 0) out.push(EMPTY_LINE);
		blank = false;
		out.push(html);
	};
	let i = 0;
	while (i < lines.length) {
		const line = lines[i]!;
		if (!line.trim()) {
			blank = true;
			i += 1;
			continue;
		}
		if (QUOTE_LINE.test(line)) {
			const inner: string[] = [];
			while (i < lines.length && QUOTE_LINE.test(lines[i]!)) {
				inner.push(lines[i]!.replace(QUOTE_LINE, ""));
				i += 1;
			}
			add(`<blockquote style="${QUOTE_STYLE}">${blocksHtml(inner)}</blockquote>`);
			continue;
		}
		if (ITEM_LINE.test(line)) {
			const { list, end } = readList(lines, i);
			add(listHtml(list));
			i = end;
			continue;
		}
		const paragraph: string[] = [];
		while (i < lines.length && lines[i]!.trim() && !startsBlock(lines[i]!)) {
			paragraph.push(lines[i]!);
			i += 1;
		}
		add(lineHtml(paragraph));
	}
	return out.join("");
}

/**
 * The editor's HTML for a body written in the Markdown subset, laid out the
 * way the composer lays out what a person types: a `<div>` for each line and
 * `<div><br></div>` for the blank line between two blocks, with no margin. A
 * list or a quote straight under a line gets no empty line between. `<b>`,
 * `<i>`, `<u>`, `<ul>` and `<ol>` with `<li>`, `<a href>` and `<blockquote>`
 * are the only other markup.
 */
export function markdownToHtml(markdown: string): string {
	return blocksHtml(markdown.replace(/\r\n?/g, "\n").split("\n"));
}

// ---------------------------------------------------------------------------
// HTML to Markdown
// ---------------------------------------------------------------------------

/**
 * What a body is read as. `gap` is a blank line that was really there, an empty
 * line of the composer or the margin of a `<p>`, and is what separates blocks
 * that would otherwise sit directly under each other.
 */
type Block =
	| { t: "p"; text: string }
	| { t: "list"; ordered: boolean; items: Block[][] }
	| { t: "quote"; blocks: Block[] }
	| { t: "gap" };

const GAP: Block = { t: "gap" };

type Wrapped = { open: string; close: string; lead: string; core: string; trail: string };
type Piece = string | Wrapped;
type Context = { bold: boolean; italic: boolean; underline: boolean; link: boolean };

const SKIPPED = new Set([
	"script",
	"style",
	"head",
	"title",
	"meta",
	"link",
	"noscript",
	"template",
	"svg",
	"iframe",
	"object",
	"embed",
	"img",
	"picture",
	"video",
	"audio",
	"canvas",
	"map",
	"input",
	"button",
	"select",
	"textarea",
]);

const BLOCKS = new Set([
	"p",
	"div",
	"ul",
	"ol",
	"li",
	"table",
	"thead",
	"tbody",
	"tfoot",
	"tr",
	"td",
	"th",
	"caption",
	"blockquote",
	"h1",
	"h2",
	"h3",
	"h4",
	"h5",
	"h6",
	"pre",
	"hr",
	"section",
	"article",
	"header",
	"footer",
	"main",
	"aside",
	"nav",
	"address",
	"figure",
	"figcaption",
	"details",
	"summary",
	"form",
	"fieldset",
	"dl",
	"dt",
	"dd",
	"center",
	"body",
	"html",
]);

const HEADINGS = new Set(["h1", "h2", "h3", "h4", "h5", "h6"]);
const LINK_SCHEMES = new Set(["https:", "http:", "mailto:", "tel:"]);
const NO_FORMAT: Context = { bold: false, italic: false, underline: false, link: false };

function isElement(node: ChildNode): node is Element {
	return DomUtils.isTag(node);
}

function tagOf(element: Element): string {
	return element.name.toLowerCase();
}

function styleOf(element: Element): string {
	return (element.attribs.style ?? "").toLowerCase();
}

function isHidden(element: Element): boolean {
	if (element.attribs.hidden !== undefined) return true;
	return /display\s*:\s*none|visibility\s*:\s*hidden|mso-hide\s*:\s*all|font-size\s*:\s*0(?:px|pt|em)?\s*(?:;|!|$)|opacity\s*:\s*0\s*(?:;|!|$)|max-height\s*:\s*0(?:px|pt)?\s*(?:;|!|$)/.test(
		styleOf(element),
	);
}

function variableOf(element: Element): ComposeBlockVariable | null {
	const name = element.attribs[VARIABLE_ATTRIBUTE];
	return name && (VARIABLE_NAMES as readonly string[]).includes(name) ? (name as ComposeBlockVariable) : null;
}

function hasBlockInside(element: Element): boolean {
	return element.children.some(
		(child) => isElement(child) && (BLOCKS.has(tagOf(child)) || hasBlockInside(child)),
	);
}

/** Zero width characters mailers use to pad a preview line: they carry no text. */
function isInvisible(code: number): boolean {
	return (code >= 0x200b && code <= 0x200f) || code === 0x034f || code === 0x00ad || code === 0x2060 || code === 0xfeff;
}

function textOf(raw: string): string {
	const visible = [...raw].filter((char) => !isInvisible(char.charCodeAt(0))).join("");
	return visible.split(String.fromCharCode(0xa0)).join(" ").replace(/[ \t\r\n\f]+/g, " ");
}

function escapeMarkdown(text: string): string {
	return text.replace(/[\\*[\]<]/g, "\\$&");
}

/** A line that would read as a list item or a quote is written with the marker escaped. */
function escapeLineStart(line: string): string {
	return line
		.replace(/^(\d{1,9})\.(?=\s)/, "$1\\.")
		.replace(/^-(?=\s)/, "\\-")
		.replace(/^>/, "\\>");
}

/** Whitespace goes outside the markers, and a paragraph break inside splits the wrap in two. */
function wrap(open: string, close: string, inner: string): Piece {
	if (/\n[ \t]*\n/.test(inner)) {
		return inner
			.split(/(\n[ \t]*\n)/)
			.map((part, index) => (index % 2 === 1 ? part : wrapOne(open, close, part)))
			.map(pieceText)
			.join("");
	}
	return wrapOne(open, close, inner);
}

function wrapOne(open: string, close: string, inner: string): Piece {
	const match = /^(\s*)([\s\S]*?)(\s*)$/.exec(inner)!;
	if (!match[2]) return inner;
	return { open, close, lead: match[1]!, core: match[2], trail: match[3]! };
}

function pieceText(piece: Piece): string {
	return typeof piece === "string" ? piece : `${piece.lead}${piece.open}${piece.core}${piece.close}${piece.trail}`;
}

/** Joins the pieces, merging two neighbouring runs with the same markers into one. */
function joinPieces(pieces: Piece[]): string {
	const merged: Piece[] = [];
	for (const piece of pieces) {
		const last = merged[merged.length - 1];
		if (
			typeof piece !== "string" &&
			last !== undefined &&
			typeof last !== "string" &&
			last.open === piece.open &&
			last.close === piece.close &&
			last.trail === "" &&
			piece.lead === ""
		) {
			last.core += piece.core;
			last.trail = piece.trail;
		} else {
			merged.push(typeof piece === "string" ? piece : { ...piece });
		}
	}
	return merged.map(pieceText).join("");
}

function linkTarget(element: Element): string | null {
	const raw = (element.attribs["data-href"] ?? element.attribs.href ?? "").trim();
	if (!raw || hasControl(raw)) return null;
	try {
		return LINK_SCHEMES.has(new URL(raw).protocol) ? raw : null;
	} catch {
		return null;
	}
}

function escapeUrl(url: string): string {
	return url.replace(/[\s()<>\\]/g, (char) => `%${char.charCodeAt(0).toString(16).toUpperCase().padStart(2, "0")}`);
}

function formatOf(element: Element, tag: string): { bold: boolean; italic: boolean; underline: boolean } {
	const style = styleOf(element);
	const weight = /font-weight\s*:\s*(normal|lighter|[1-5]00)\b/.test(style);
	return {
		bold: weight ? false : tag === "b" || tag === "strong" || /font-weight\s*:\s*(bold|bolder|[6-9]00)\b/.test(style),
		italic: /font-style\s*:\s*normal/.test(style) ? false : tag === "i" || tag === "em" || /font-style\s*:\s*italic/.test(style),
		underline: tag !== "a" && (tag === "u" || /text-decoration[^;]*underline/.test(style)),
	};
}

/** The children without a closing line break that only holds the caret in an editor's last line. */
function withoutTrailingBreak(children: ChildNode[]): ChildNode[] {
	let last = children.length - 1;
	while (last >= 0 && children[last]!.type === "text" && !textOf((children[last] as { data: string }).data).trim()) last -= 1;
	if (last > 0 && isElement(children[last]!) && tagOf(children[last] as Element) === "br") {
		return children.slice(0, last);
	}
	return children;
}

function inlinePieces(nodes: ChildNode[], context: Context): Piece[] {
	const out: Piece[] = [];
	for (const node of nodes) {
		if (node.type === "text") {
			const text = textOf((node as { data: string }).data);
			if (text) out.push(escapeMarkdown(text));
			continue;
		}
		if (!isElement(node)) continue;
		const tag = tagOf(node);
		if (SKIPPED.has(tag) || isHidden(node)) continue;
		if (tag === "br") {
			out.push("\n");
			continue;
		}
		const variable = variableOf(node);
		if (variable) {
			out.push(`{{${variable}}}`);
			continue;
		}
		if (BLOCKS.has(tag)) {
			out.push("\n", ...inlinePieces(node.children, context), "\n");
			continue;
		}
		const format = formatOf(node, tag);
		const next: Context = {
			...context,
			bold: context.bold || format.bold,
			italic: context.italic || format.italic,
			underline: context.underline || format.underline,
			link: context.link || tag === "a",
		};
		let pieces: Piece[] = inlinePieces(node.children, next);
		if (tag === "a" && !context.link) {
			const target = linkTarget(node);
			if (target) {
				const label = joinPieces(pieces).replace(/\s*\n\s*/g, " ").trim() || escapeMarkdown(target);
				pieces = [`[${label}](${escapeUrl(target)})`];
			}
		}
		if (format.underline && !context.underline) pieces = [wrap("<u>", "</u>", joinPieces(pieces))];
		if (format.italic && !context.italic) pieces = [wrap("*", "*", joinPieces(pieces))];
		if (format.bold && !context.bold) pieces = [wrap("**", "**", joinPieces(pieces))];
		out.push(...pieces);
	}
	return out;
}

/**
 * Splits an inline run on its blank lines. A single line break stays inside
 * the paragraph, and an empty line at either end of the run is kept as a gap,
 * because it decides whether a list or a quote next to it was set apart.
 */
function paragraphs(pieces: Piece[]): Block[] {
	const joined = joinPieces(pieces);
	const lines = joined.split("\n").map((line) => line.replace(/ {2,}/g, " ").trim());
	// The last line break only ends the last line. An empty line after it is a blank one.
	if (/\n[ \t]*$/.test(joined)) lines.pop();
	const blocks: Block[] = [];
	if (lines.length > 0 && lines[0] === "") blocks.push(GAP);
	let group: string[] = [];
	const close = () => {
		if (group.length) blocks.push({ t: "p", text: group.map(escapeLineStart).join("\n") });
		group = [];
	};
	for (const line of lines) {
		if (line) group.push(line);
		else close();
	}
	close();
	if (lines.length > 0 && lines[lines.length - 1] === "") blocks.push(GAP);
	return blocks;
}

function endsWithBreak(pieces: Piece[]): boolean {
	const last = pieces[pieces.length - 1];
	if (last === undefined) return true;
	return typeof last === "string" ? last.endsWith("\n") : last.trail.endsWith("\n");
}

function blockText(block: Block): string {
	if (block.t === "gap") return "";
	if (block.t === "p") return block.text.replace(/\s*\n\s*/g, " ");
	if (block.t === "quote") return withoutGaps(block.blocks).map(blockText).join(" ");
	return block.items.map((item) => withoutGaps(item).map(blockText).join(" ")).join("; ");
}

function withoutGaps(blocks: Block[]): Block[] {
	return blocks.filter((block) => block.t !== "gap");
}

/**
 * A list a client drew itself has a margin of its own and so is set apart from
 * what is around it. Juno writes `margin:0` on its lists, so those sit directly
 * under the line above them, as they do in the composer.
 */
function isTight(element: Element): boolean {
	return /(?:^|;)\s*margin\s*:\s*0(?:px)?\s*(?:;|!|$)/.test(styleOf(element));
}

function tableRows(table: Element): Element[] {
	const rows: Element[] = [];
	for (const child of table.children) {
		if (!isElement(child)) continue;
		const tag = tagOf(child);
		if (tag === "tr") rows.push(child);
		else if (tag === "thead" || tag === "tbody" || tag === "tfoot") rows.push(...tableRows(child));
	}
	return rows;
}

/**
 * A row of one cell is a layout wrapper, so its content is read as it is. A
 * row of several is data, written as one line with the cells split by " | ".
 */
function tableBlocks(table: Element): Block[] {
	const blocks: Block[] = [];
	let lines: string[] = [];
	const flush = () => {
		if (lines.length) blocks.push({ t: "p", text: lines.join("\n") });
		lines = [];
	};
	for (const row of tableRows(table)) {
		if (isHidden(row)) continue;
		const cells = row.children.filter(
			(cell): cell is Element => isElement(cell) && (tagOf(cell) === "td" || tagOf(cell) === "th") && !isHidden(cell),
		);
		if (cells.length === 1) {
			flush();
			blocks.push(...blocksOf(cells[0]!.children));
			continue;
		}
		const texts = cells
			.map((cell) => blocksOf(cell.children).map(blockText).join(" ").trim())
			.filter((text) => text);
		if (texts.length) lines.push(texts.join(" | "));
	}
	flush();
	return blocks;
}

function preBlock(element: Element): Block[] {
	const text = DomUtils.textContent(element).replace(/\r\n?/g, "\n");
	const lines = text.split("\n").map((line) => escapeLineStart(escapeMarkdown(line).trimEnd()));
	return lines.some((line) => line.trim()) ? [{ t: "p", text: lines.join("\n").trim() }] : [];
}

function blocksOf(nodes: ChildNode[]): Block[] {
	const blocks: Block[] = [];
	let run: Piece[] = [];
	const flush = () => {
		if (run.length) blocks.push(...paragraphs(run));
		run = [];
	};
	for (const node of nodes) {
		if (node.type === "text") {
			const text = textOf((node as { data: string }).data);
			if (text.trim() || !endsWithBreak(run)) run.push(escapeMarkdown(text));
			continue;
		}
		if (!isElement(node)) continue;
		const tag = tagOf(node);
		if (SKIPPED.has(tag) || isHidden(node)) continue;
		if (tag === "br") {
			run.push("\n");
			continue;
		}
		if (variableOf(node)) {
			run.push(...inlinePieces([node], NO_FORMAT));
			continue;
		}
		if (!BLOCKS.has(tag)) {
			if (tag !== "a" && hasBlockInside(node)) {
				flush();
				blocks.push(...blocksOf(node.children));
			} else {
				run.push(...inlinePieces([node], NO_FORMAT));
			}
			continue;
		}
		if (tag === "ul" || tag === "ol") {
			flush();
			const items = node.children
				.filter((child): child is Element => isElement(child) && tagOf(child) === "li" && !isHidden(child))
				.map((item) => withoutGaps(blocksOf(item.children)))
				.filter((item) => item.length > 0);
			if (items.length) {
				const tight = isTight(node);
				if (!tight) blocks.push(GAP);
				blocks.push({ t: "list", ordered: tag === "ol", items });
				if (!tight) blocks.push(GAP);
			}
		} else if (tag === "blockquote") {
			flush();
			const inner = blocksOf(node.children);
			if (inner.length) blocks.push({ t: "quote", blocks: inner });
		} else if (HEADINGS.has(tag)) {
			flush();
			const text = joinPieces(inlinePieces(node.children, { ...NO_FORMAT, bold: true }));
			blocks.push(GAP, ...paragraphs([wrap("**", "**", text)]), GAP);
		} else if (tag === "table") {
			flush();
			blocks.push(GAP, ...tableBlocks(node), GAP);
		} else if (tag === "pre") {
			flush();
			blocks.push(GAP, ...preBlock(node), GAP);
		} else if (tag === "hr") {
			flush();
			blocks.push(GAP);
		} else if (tag === "p") {
			// A paragraph has a margin, so it is set apart from what is around it.
			flush();
			blocks.push(GAP, ...blocksOf(withoutTrailingBreak(node.children)), GAP);
		} else if (hasBlockInside(node)) {
			flush();
			blocks.push(...blocksOf(node.children));
		} else {
			// A block with only inline content is one line, which is what an editor
			// writes for each press of Enter. An empty one is a blank line.
			if (!endsWithBreak(run)) run.push("\n");
			run.push(...inlinePieces(withoutTrailingBreak(node.children), NO_FORMAT), "\n");
		}
	}
	flush();
	return blocks;
}

const INDENT = "  ";

function listLines(block: Extract<Block, { t: "list" }>, depth: number): string[] {
	const lines: string[] = [];
	block.items.forEach((item, index) => {
		const marker = block.ordered ? `${index + 1}. ` : "- ";
		let first = true;
		const put = (text: string) => {
			text.split("\n").forEach((line) => {
				lines.push(first ? marker + line : INDENT + line);
				first = false;
			});
		};
		for (const part of item) {
			if (part.t === "gap") continue;
			if (part.t === "p") put(part.text);
			else if (part.t === "quote") for (const inner of withoutGaps(part.blocks)) put(blockText(inner));
			else {
				// Past one level of nesting the items stay at the same level.
				const nested = listLines(part, 1);
				if (first) put("");
				for (const line of nested) lines.push(depth === 0 ? INDENT + line : line);
			}
		}
	});
	return lines;
}

type Shown = Exclude<Block, { t: "gap" }>;

/**
 * Whether a blank line goes between two blocks that follow each other. One
 * does when a gap was read between them, and always between two paragraphs, two
 * quotes or two lists of one kind, which would otherwise run into one. A list or
 * a quote straight under a line, or a list beside one of the other kind, is
 * written with none, so reading it back makes the same markup.
 */
function needsBlank(before: Shown, after: Shown, gap: boolean): boolean {
	if (gap) return true;
	if (before.t === "p" && after.t === "p") return true;
	if (before.t === "quote" && after.t === "quote") return true;
	return before.t === "list" && after.t === "list" && before.ordered === after.ordered;
}

function renderBlocks(blocks: Block[]): string {
	const shown: { block: Shown; gap: boolean }[] = [];
	let gap = false;
	for (const block of blocks) {
		if (block.t === "gap") {
			gap = shown.length > 0;
			continue;
		}
		shown.push({ block, gap });
		gap = false;
	}
	let out = "";
	shown.forEach(({ block, gap: before }, index) => {
		if (index > 0) out += needsBlank(shown[index - 1]!.block, block, before) ? "\n\n" : "\n";
		if (block.t === "p") out += block.text;
		else if (block.t === "list") out += listLines(block, 0).join("\n");
		else {
			out += renderBlocks(block.blocks)
				.split("\n")
				.map((line) => (line ? `> ${line}` : ">"))
				.join("\n");
		}
	});
	return out;
}

/**
 * A message body as the Markdown subset. Takes the HTML of a draft or the
 * sanitised document of a received message. A variable chip is written as its
 * {{name}} token, so a draft read back and written again keeps it.
 */
export function htmlToMarkdown(html: string): string {
	const document = parseDocument(html);
	const body = DomUtils.findOne((node) => node.name.toLowerCase() === "body", document.children, true);
	const blocks = blocksOf(body ? body.children : document.children);
	return renderBlocks(blocks)
		.replace(/\n{3,}/g, "\n\n")
		.trim();
}
