/**
 * The house style for an outgoing HTML message, and the plain-text twin every
 * message carries.
 *
 * Email clients ignore stylesheets and CSS variables, so the brand's light
 * palette is inlined here as values. That is the one place raw colours are
 * allowed for the same reason document-style.ts has them: the output leaves
 * the app and cannot reach the tokens.
 *
 * Nothing in the shell fetches anything: no logo image, no web font, no pixel.
 * Read receipts and tracking are permanently out of scope.
 */
import { convert } from "html-to-text";
import { escapeHtml } from "./template-render";

// The light values from brand/tokens.css, written out rather than referenced.
// This stylesheet is inlined into a message that leaves the machine, so it
// cannot use a CSS variable the recipient's client has never heard of. Keep
// these in step with the tokens by hand; there is no build step that can.
const INK = "#16161d";
const INK_MUTED = "#5d5e70";
const LINE = "#e3e2ec";
const ACCENT = "#4a3fa0";
const PAPER = "#f6f6fa";
const SURFACE = "#ffffff";

const FONT = "Inter, -apple-system, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif";

export interface MailShellOptions {
	/** The footer line: business name, address, VAT number. Escaped here. */
	footerLines: string[];
	/**
	 * Stylesheets for the typefaces the body names, linked in the head. Built
	 * by `fontLinks` in mail-layout.ts, which only ever returns https addresses.
	 */
	fontLinks?: string[];
}

/**
 * Wraps a rendered body in the house shell: the tinted page, the 600 pixel
 * card with the accent line over it, and the footer with the business under
 * it. What a plain message and a hand-written template are sent in. The body is
 * trusted HTML from a template.
 */
export function mailShell(bodyHtml: string, options: MailShellOptions): string {
	const footer = options.footerLines
		.filter((line) => line.trim())
		.map((line) => escapeHtml(line))
		.join("<br>");
	return [
		'<!doctype html><html lang="nl-BE"><head><meta charset="utf-8">',
		'<meta name="viewport" content="width=device-width, initial-scale=1">',
		// A client that will not load these falls back to the stack each block
		// names after the family, so leaving one out costs a typeface, not text.
		...(options.fontLinks ?? []).map((href) => `<link rel="stylesheet" href="${escapeHtml(href)}">`),
		"</head>",
		`<body style="margin:0;padding:0;background:${PAPER};">`,
		`<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:${PAPER};">`,
		`<tr><td align="center" style="padding:24px 12px;">`,
		`<table role="presentation" width="600" cellpadding="0" cellspacing="0" style="max-width:600px;width:100%;background:${SURFACE};border:1px solid ${LINE};border-top:3px solid ${ACCENT};">`,
		`<tr><td style="padding:32px 36px;font-family:${FONT};font-size:15px;line-height:1.65;color:${INK};">`,
		bodyHtml,
		"</td></tr>",
		footer
			? `<tr><td style="padding:16px 32px 20px;border-top:1px solid ${LINE};font-family:${FONT};font-size:12px;line-height:1.5;color:${INK_MUTED};">${footer}</td></tr>`
			: "",
		"</table></td></tr></table></body></html>",
	].join("");
}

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

/** Inline, because the message leaves the app and a stylesheet does not. */
export const PARAGRAPH_STYLE = "margin:0 0 12px 0;";

export const QUOTE_STYLE = `margin:8px 0 8px 0;padding-left:12px;border-left:2px solid ${LINE};color:${INK_MUTED};`;

/**
 * Lines as HTML. Runs of plain lines are paragraphs, split on blank lines, and
 * a run of quoted lines is a blockquote holding the same thing one level
 * shallower, so "> > x" is a quote inside a quote rather than a line that
 * happens to start with two arrows.
 */
function renderLines(lines: TextLine[]): string {
	const out: string[] = [];
	let index = 0;
	while (index < lines.length) {
		let end = index;
		if (lines[index]!.depth > 0) {
			while (end < lines.length && lines[end]!.depth > 0) end += 1;
			const inner = lines.slice(index, end).map((line) => ({ depth: line.depth - 1, text: line.text }));
			out.push(`<blockquote style="${QUOTE_STYLE}">${renderLines(inner)}</blockquote>`);
		} else {
			while (end < lines.length && lines[end]!.depth === 0) end += 1;
			const run = lines.slice(index, end).map((line) => line.text);
			for (const paragraph of run.join("\n").split(/\n\s*\n/)) {
				const trimmed = paragraph.trim();
				if (!trimmed) continue;
				const body = trimmed
					.split("\n")
					.map((line) => escapeHtml(line))
					.join("<br>");
				out.push(`<p style="${PARAGRAPH_STYLE}">${body}</p>`);
			}
		}
		index = end;
	}
	return out.join("");
}

/**
 * A plain-text message as HTML paragraphs in the shell. Typed text is not
 * markup: every line is escaped, blank lines make paragraphs, and quoted lines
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

/** The text alternative of an HTML body, for clients that show text and for the search. */
export function htmlToText(html: string): string {
	return convert(html, {
		wordwrap: 78,
		selectors: [
			{ selector: "a", options: { hideLinkHrefIfSameAsText: true } },
			{ selector: "img", format: "skip" },
			{ selector: "table", format: "dataTable" },
		],
	}).trim();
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
	return `<p style="${PARAGRAPH_STYLE}">${escapeHtml(header)}</p>${renderLines(quoted)}`;
}
