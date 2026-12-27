/**
 * The house style for an outgoing HTML message, and the plain-text twin every
 * message carries.
 *
 * Email clients ignore stylesheets and CSS variables, so the brand's light
 * palette is inlined here as values. That is the one place raw colours are
 * allowed for the same reason document-style.ts has them: the output leaves
 * the app and cannot reach the tokens.
 *
 * Nothing here fetches anything: no logo image, no web font, no pixel.
 * Read receipts and tracking are permanently out of scope.
 */
import { convert } from "html-to-text";
import { EMPTY_LINE, lineOf } from "../../shared/mail-lines";
import { VARIABLE_NAMES } from "../../shared/mail-variables";
import { escapeHtml } from "./template-render";

// The light values from brand/tokens.css, written out rather than referenced.
// This stylesheet is inlined into a message that leaves the machine, so it
// cannot use a CSS variable the recipient's client has never heard of. Keep
// these in step with the tokens by hand; there is no build step that can.
const INK = "#16161d";
const INK_MUTED = "#5d5e70";
const LINE = "#e3e2ec";

const FONT = "Inter, -apple-system, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif";

export interface CanvasShellOptions {
	/** Stylesheets for the typefaces the canvas names. Only https addresses, from `fontLinks`. */
	fontLinks?: string[];
	/** The breakpoints' media queries, from `breakpointCss`. Carries no angle brackets. */
	css?: string;
}

/**
 * A message laid out on the canvas, with nothing around it.
 *
 * The canvas is the whole message: no tinted page, no card, no accent line and
 * no footer, because whatever the author wanted there is on the canvas, and
 * the frame fills the client's width unless it was given one. What the shell
 * still does is what a body cannot do for itself: the viewport, so a phone
 * does not zoom out to a desktop width; the fonts and the media queries, which
 * only work in the head; and the message's own type on a wrapper, where a
 * block with no family of its own inherits it, the way it does on the canvas.
 */
export function canvasShell(bodyHtml: string, options: CanvasShellOptions = {}): string {
	const css = (options.css ?? "").replace(/[<>]/g, "");
	return [
		'<!doctype html><html lang="nl-BE"><head><meta charset="utf-8">',
		'<meta name="viewport" content="width=device-width, initial-scale=1">',
		...(options.fontLinks ?? []).map((href) => `<link rel="stylesheet" href="${escapeHtml(href)}">`),
		css ? `<style>${css}</style>` : "",
		"</head>",
		'<body style="margin:0;padding:0;">',
		`<div style="font-family:${FONT};font-size:15px;line-height:1.65;color:${INK};">`,
		bodyHtml,
		"</div></body></html>",
	].join("");
}

type TextLine = { depth: number; text: string };

/** How deep a line is quoted ("> > x" is two) and what is left once the markers are off. */
function splitQuote(line: string): TextLine {
	let depth = 0;
	let rest = line;
	for (;;) {
		const marker = /^\s*>\s?/.exec(rest);
		if (!marker) break;
		depth += 1;
		rest = rest.slice(marker[0].length);
	}
	return { depth, text: rest };
}

export const QUOTE_STYLE = `margin:8px 0 8px 0;padding-left:12px;border-left:2px solid ${LINE};color:${INK_MUTED};`;

/** A line that holds nothing, which is how the composer draws an empty line. */
function isBlank(line: TextLine): boolean {
	return line.depth === 0 && !line.text.trim();
}

/** The lines without the empty ones at either end, which would only add space around what is written. */
function trimBlankEnds(lines: TextLine[]): TextLine[] {
	let start = 0;
	let end = lines.length;
	while (start < end && isBlank(lines[start]!)) start += 1;
	while (end > start && isBlank(lines[end - 1]!)) end -= 1;
	return lines.slice(start, end);
}

/**
 * Lines as HTML the way the composer writes them: a `<div>` for each line and
 * `<div><br></div>` for an empty one, with no margin, so a message typed by
 * hand and one written for an agent are the same markup. A run of empty lines
 * is one empty line. A run of quoted lines is a blockquote holding the same
 * thing one level shallower, so "> > x" is a quote inside a quote rather than
 * a line that happens to start with two arrows.
 */
function renderLines(all: TextLine[]): string {
	const lines = trimBlankEnds(all);
	const out: string[] = [];
	let index = 0;
	while (index < lines.length) {
		let end = index;
		if (lines[index]!.depth > 0) {
			while (end < lines.length && lines[end]!.depth > 0) end += 1;
			const inner = lines.slice(index, end).map((line) => ({ depth: line.depth - 1, text: line.text }));
			out.push(`<blockquote style="${QUOTE_STYLE}">${renderLines(inner)}</blockquote>`);
		} else {
			let previousBlank = false;
			while (end < lines.length && lines[end]!.depth === 0) {
				const line = lines[end]!;
				if (isBlank(line)) {
					if (!previousBlank) out.push(EMPTY_LINE);
					previousBlank = true;
				} else {
					out.push(lineOf(escapeHtml(line.text)));
					previousBlank = false;
				}
				end += 1;
			}
		}
		index = end;
	}
	return out.join("");
}

/**
 * A plain-text message as the composer's lines. Typed text is not markup:
 * every line is escaped, blank lines make an empty line, and quoted lines
 * ("> ...", at any depth) become real blockquotes, so a reply that carries the
 * original under it does not show its arrows to the person reading it.
 */
export function textToHtml(text: string): string {
	return renderLines(text.replace(/\r\n/g, "\n").split("\n").map(splitQuote));
}

/**
 * A received plain-text message as markup for the reader: its own line breaks
 * kept, and every quoted run ("> ", "> > ", ">>", whatever depth the sending
 * client reached) as a nested blockquote, so a text mail and an HTML mail show
 * their history the same way. Unstyled on purpose: the frame's stylesheet owns
 * how a blockquote looks.
 */
export function plainTextToQuotedMarkup(text: string): string {
	const render = (lines: TextLine[]): string => {
		const out: string[] = [];
		let index = 0;
		while (index < lines.length) {
			let end = index;
			if (lines[index]!.depth > 0) {
				while (end < lines.length && lines[end]!.depth > 0) end += 1;
				const inner = lines.slice(index, end).map((line) => ({ depth: line.depth - 1, text: line.text }));
				out.push(`<blockquote>${render(inner)}</blockquote>`);
			} else {
				while (end < lines.length && lines[end]!.depth === 0) end += 1;
				out.push(`<div>${lines.slice(index, end).map((line) => escapeHtml(line.text)).join("\n")}</div>`);
			}
			index = end;
		}
		return out.join("");
	};
	return render(text.replace(/\r\n/g, "\n").split("\n").map(splitQuote));
}

const EMPTY_MARK = "\u0001";

/**
 * A variable's token through a conversion that writes headings in capitals,
 * which would leave {{FIRST_NAME}}, a name nothing fills in. Its letters are
 * moved to characters that have no capital and back again, so it keeps its
 * length and the lines wrap where they did. Braces that name no variable are
 * left as they are, because those have to stop the send.
 */
const VARIABLE_TOKEN = new RegExp(`\\{\\{(?:${VARIABLE_NAMES.join("|")})\\}\\}`, "g");
const HELD_TOKEN = /\{\{[\ue061-\ue07a_]+\}\}/g;

function holdTokens(html: string): string {
	return html.replace(VARIABLE_TOKEN, (token) =>
		token.replace(/[a-z]/g, (letter) => String.fromCharCode(0xe000 + letter.charCodeAt(0))),
	);
}

function releaseTokens(text: string): string {
	return text.replace(HELD_TOKEN, (token) =>
		token.replace(/[\ue061-\ue07a]/g, (letter) => String.fromCharCode(letter.charCodeAt(0) - 0xe000)),
	);
}

/** The text alternative of an HTML body, for clients that show text and for the search. */
export function htmlToText(html: string): string {
	// html-to-text reads the <br> in an empty composer line as a second line
	// break on top of the block's own, so one empty line would come out as two.
	// A marker holds the line's place and is taken out again after the layout.
	const marked = html.replace(/<div(?:\s[^>]*)?>\s*<br\s*\/?>\s*<\/div>/gi, `<div>${EMPTY_MARK}</div>`);
	const text = convert(holdTokens(marked), {
		wordwrap: 78,
		selectors: [
			{ selector: "a", options: { hideLinkHrefIfSameAsText: true } },
			{ selector: "img", format: "skip" },
			{ selector: "table", format: "dataTable" },
		],
	})
		.split(EMPTY_MARK)
		.join("")
		.trim();
	return releaseTokens(text);
}

/** The quoted original under a reply, in the form every mail client writes. */
export function quoteForReply(original: { fromLine: string; sentAt: string; text: string }): string {
	const header = `Op ${original.sentAt} schreef ${original.fromLine}:`;
	const quoted = original.text
		.replace(/\r\n/g, "\n")
		.split("\n")
		.map((line) => `> ${line}`)
		.join("\n");
	return `${header}\n${quoted}`;
}

/**
 * The same quoted original as markup, for the editor: the attribution line,
 * then the original in a blockquote with whatever it quoted nested inside.
 */
export function quoteHtmlForReply(original: { fromLine: string; sentAt: string; text: string }): string {
	const header = `Op ${original.sentAt} schreef ${original.fromLine}:`;
	const quoted = original.text
		.replace(/\r\n/g, "\n")
		.split("\n")
		.map((line) => splitQuote(`> ${line}`));
	return `${lineOf(escapeHtml(header))}${renderLines(quoted)}`;
}
