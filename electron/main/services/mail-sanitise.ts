/**
 * Makes a message body safe to show. Runs in the main process, on every read,
 * so a stricter sanitiser applies to mail that was fetched before it existed.
 *
 * Rules from .claude/rules/security.md section 4, and how each is met:
 * - Scripts, frames, objects, forms and every `on*` attribute are gone. The
 *   allow-list below is what survives; nothing else does.
 * - No remote images by default. Every http(s) `src` becomes a placeholder and
 *   is counted, so the reader can offer to load them for this one message.
 * - Links do not navigate. The `href` is moved to `data-href` and collected,
 *   with its real target, for the reader to show and open after a protocol
 *   check. A click inside the frame does nothing.
 * - Styles survive because email layout is styles, but any declaration that
 *   could fetch (`url(`, `@import`) or run (`expression(`, `behavior`) is cut.
 *
 * The output is a complete document with its own CSP meta tag, served on its
 * own origin with the same policy as a header. The only script is a
 * nonce-authorized height reporter; the opaque sandbox gives it no application
 * origin or navigation access. Four layers, each of which would be enough on
 * its own.
 */
import { randomBytes } from "node:crypto";
import sanitizeHtml from "sanitize-html";
import { FIND_SCRIPT, LINK_SCRIPT, QUOTE_SCRIPT, SWIPE_SCRIPT } from "./mail-frame-script";
import { plainTextToQuotedMarkup } from "./mail-html";

export interface SanitiseOptions {
	/** Keep http(s) image sources. Only ever set by a person, per message. */
	allowRemoteImages?: boolean;
	/** Inline attachments by Content-ID, as data URLs, for `cid:` references. */
	inlineImages?: Map<string, string>;
	/**
	 * For a copy kept as a PDF (services/mail-document.ts): `lead` is trusted
	 * markup the caller built, put before the body, and the document carries
	 * print rules and no script at all.
	 */
	print?: { lead: string };
}

export interface SanitisedBody {
	/** A full HTML document, ready for a sandboxed frame. */
	document: string;
	/** The nonce used by the trusted height-measurement script. */
	scriptNonce: string;
	/** How many http(s) images were replaced by a placeholder. */
	remoteImages: number;
	/** Whether dangerous or unusual markup was removed before rendering. */
	suspicious: boolean;
	links: { href: string; text: string }[];
}

const BLOCKED_IMAGE =
	"data:image/svg+xml," +
	encodeURIComponent(
		'<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24"><rect width="24" height="24" fill="#e8e6e1"/></svg>',
	);

const ALLOWED_TAGS = [
	"a",
	"abbr",
	"address",
	"b",
	"big",
	"blockquote",
	"br",
	"caption",
	"center",
	"cite",
	"code",
	"col",
	"colgroup",
	"dd",
	"del",
	"div",
	"dl",
	"dt",
	"em",
	"font",
	"h1",
	"h2",
	"h3",
	"h4",
	"h5",
	"h6",
	"hr",
	"i",
	"img",
	"ins",
	"kbd",
	"li",
	"mark",
	"ol",
	"p",
	"pre",
	"q",
	"s",
	"small",
	"span",
	"strike",
	"strong",
	"sub",
	"sup",
	"table",
	"tbody",
	"td",
	"tfoot",
	"th",
	"thead",
	"tr",
	"tt",
	"u",
	"ul",
	"wbr",
];

const SHARED_ATTRIBUTES = [
	"style",
	"class",
	"id",
	"dir",
	"lang",
	"title",
	"align",
	"valign",
	"width",
	"height",
	"bgcolor",
	"color",
	"border",
	"cellpadding",
	"cellspacing",
	"colspan",
	"rowspan",
	"nowrap",
];

/** Anything in a style that reaches out or runs. Stripped declaration by declaration. */
const DANGEROUS_STYLE = /url\s*\(|expression\s*\(|@import|behavior\s*:|-moz-binding|javascript:|position\s*:\s*fixed/i;

function filterStyleAttribute(value: string): string {
	return value
		.split(";")
		.map((declaration) => declaration.trim())
		.filter((declaration) => declaration && !DANGEROUS_STYLE.test(declaration))
		.join("; ");
}

/**
 * The contents of every <style> block, with the dangerous parts cut. Kept as
 * one stylesheet in the head, because email layout depends on it and the
 * sanitiser would otherwise drop the whole element.
 */
export function extractStyles(html: string): { css: string; html: string } {
	const blocks: string[] = [];
	const stripped = html.replace(/<style\b[^>]*>([\s\S]*?)<\/style\s*>/gi, (_match, css: string) => {
		blocks.push(css);
		return "";
	});
	const css = blocks
		.join("\n")
		.replace(/\/\*[\s\S]*?\*\//g, "")
		.replace(/@import[^;]*;?/gi, "")
		.replace(/@charset[^;]*;?/gi, "")
		.replace(/url\s*\([^)]*\)/gi, "none")
		.replace(/expression\s*\([^)]*\)/gi, "none")
		.replace(/behavior\s*:[^;}]*/gi, "")
		.replace(/-moz-binding\s*:[^;}]*/gi, "")
		.replace(/<\/?[a-z][^>]*>/gi, "");
	return { css, html: stripped };
}

const BASE_CSS = `
html, body { margin: 0; padding: 0; }
body { font: 15px/1.65 Inter, -apple-system, "Segoe UI", sans-serif; color: #1c1b19; background: #ffffff; padding: 24px 28px; word-wrap: break-word; overflow-wrap: anywhere; overflow-x: auto; overflow-y: hidden; }
h1, h2, h3, h4, h5, h6 { line-height: 1.3; margin: 1.2em 0 0.55em; }
h1:first-child, h2:first-child, h3:first-child, h4:first-child, h5:first-child, h6:first-child { margin-top: 0; }
p { margin: 0 0 1em; }
img { max-width: 100%; height: auto; }
a[data-href] { color: #4a3fa0; text-decoration: underline; cursor: pointer; }
/* !important because clients style their own quotes inline, each differently, and a thread should read the same whoever wrote each turn. */
blockquote { margin: 8px 0 8px 8px !important; padding: 0 0 0 12px !important; border: 0 !important; border-left: 2px solid #d9d6cf !important; color: #5c5a55 !important; }
pre { white-space: pre-wrap; }
mark.juno-find { background: #fde9a8; color: inherit; border-radius: 2px; }
mark.juno-find-current { background: #f2b34a; }
table { max-width: 100%; }
`;

/** A printed copy: paper margins, nothing clipped, and the header block the caller leads with. */
const PRINT_CSS = `
@page { size: A4; margin: 16mm 14mm; }
html, body { overflow: visible !important; }
body { padding: 0; }
.juno-mail-head { margin: 0 0 18px; padding: 0 0 12px; border-bottom: 1px solid #d9d6cf; font: 12px/1.5 Inter, -apple-system, "Segoe UI", sans-serif; color: #1c1b19; }
.juno-mail-head table { border-collapse: collapse; }
.juno-mail-head th { text-align: left; font-weight: 600; padding: 0 14px 2px 0; vertical-align: top; white-space: nowrap; color: #5c5a55; }
.juno-mail-head td { padding: 0 0 2px; }
.juno-mail-head p { margin: 8px 0 0; color: #5c5a55; }
`;

/** A printed copy runs nothing and loads nothing but what is in it. */
const PRINT_POLICY = "default-src 'none'; style-src 'unsafe-inline'; img-src data:; font-src data:; base-uri 'none'; form-action 'none'";

function printDocument(lead: string, body: string, css: string, extra = ""): string {
	return (
		'<!doctype html><html><head><meta charset="utf-8">' +
		`<meta http-equiv="Content-Security-Policy" content="${escapeAttribute(PRINT_POLICY)}">` +
		`<style>${BASE_CSS}${extra}${PRINT_CSS}</style><style>${css}</style></head><body>${lead}${body}</body></html>`
	);
}

function escapeAttribute(value: string): string {
	return value.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;");
}

export function frameCsp(allowRemoteImages: boolean, scriptNonce: string): string {
	return [
		"default-src 'none'",
		`script-src 'nonce-${scriptNonce}'`,
		"style-src 'unsafe-inline'",
		allowRemoteImages ? "img-src data: https:" : "img-src data:",
		"form-action 'none'",
		"base-uri 'none'",
	].join("; ");
}

const HEIGHT_SCRIPT =
	"(() => {" +
	"const send = () => parent.postMessage({ type: 'juno.mail.height', height: Math.max(document.documentElement.scrollHeight, document.body.scrollHeight) }, '*');" +
	"new ResizeObserver(send).observe(document.documentElement);" +
	"new ResizeObserver(send).observe(document.body);" +
	"window.addEventListener('load', send);" +
	"send();" +
	"})();";

function createNonce(): string {
	return randomBytes(18).toString("base64");
}

function decodeEntities(value: string): string {
	return value
		.replace(/&quot;/g, '"')
		.replace(/&#39;/g, "'")
		.replace(/&lt;/g, "<")
		.replace(/&gt;/g, ">")
		.replace(/&nbsp;/g, " ")
		.replace(/&amp;/g, "&");
}

/** Every anchor that kept a target, with its visible text, deduplicated by target. */
function collectLinks(body: string): { href: string; text: string }[] {
	const seen = new Map<string, { href: string; text: string }>();
	for (const match of body.matchAll(/<a\b[^>]*\bdata-href="([^"]*)"[^>]*>([\s\S]*?)<\/a>/gi)) {
		const href = decodeEntities(match[1] ?? "");
		const text = decodeEntities((match[2] ?? "").replace(/<[^>]+>/g, ""))
			.replace(/\s+/g, " ")
			.trim();
		const existing = seen.get(href);
		if (existing) {
			if (!existing.text && text) existing.text = text;
		} else {
			seen.set(href, { href, text });
		}
	}
	return [...seen.values()];
}

/** Sanitises an HTML body into a self-contained document. */
export function sanitiseHtml(raw: string, options: SanitiseOptions = {}): SanitisedBody {
	const { css, html } = extractStyles(raw);
	const scriptNonce = createNonce();
	const suspicious =
		/<(script|iframe|object|embed|form|svg|noscript)\b|\bon[a-z][\w-]*\s*=|javascript:|data:text\/html/i.test(raw);
	let remoteImages = 0;

	const body = sanitizeHtml(html, {
		allowedTags: ALLOWED_TAGS,
		allowedAttributes: {
			"*": SHARED_ATTRIBUTES,
			a: ["data-href", "name"],
			img: ["src", "alt"],
			font: ["face", "size"],
			td: ["abbr"],
			th: ["abbr", "scope"],
		},
		allowedSchemes: ["http", "https", "mailto", "tel"],
		allowedSchemesByTag: { img: ["data", "cid", "http", "https"] },
		allowProtocolRelative: false,
		// The CSS in style="" is inspected by hand below; postcss would also
		// reject unusual but harmless email markup.
		parseStyleAttributes: false,
		disallowedTagsMode: "discard",
		nonTextTags: ["script", "style", "textarea", "option", "noscript", "title", "head"],
		transformTags: {
			"*": (tagName, attribs) => {
				const next = { ...attribs };
				if (next.style !== undefined) {
					const filtered = filterStyleAttribute(next.style);
					if (filtered) next.style = filtered;
					else delete next.style;
				}
				return { tagName, attribs: next };
			},
			a: (tagName, attribs) => {
				const href = (attribs.href ?? "").trim();
				const next: Record<string, string> = {};
				for (const [key, value] of Object.entries(attribs)) {
					if (key !== "href") next[key] = value;
				}
				if (/^(https?:|mailto:|tel:)/i.test(href)) {
					next["data-href"] = href;
					next.title = href;
				}
				return { tagName, attribs: next };
			},
			img: (tagName, attribs) => {
				const src = (attribs.src ?? "").trim();
				const next: Record<string, string> = { ...attribs };
				if (/^https?:/i.test(src)) {
					if (!options.allowRemoteImages) {
						remoteImages += 1;
						next.src = BLOCKED_IMAGE;
						next.alt = attribs.alt || "Image not loaded";
					}
				} else if (/^cid:/i.test(src)) {
					const inline = options.inlineImages?.get(src.slice(4).replace(/^<|>$/g, ""));
					if (inline) next.src = inline;
					else delete next.src;
				} else if (/^data:image\//i.test(src)) {
					next.src = src;
				} else {
					delete next.src;
				}
				return { tagName, attribs: next };
			},
		},
		// An image with no source left is a hole; drop it rather than show a
		// broken-image icon for every tracking pixel.
		exclusiveFilter: (frame) => frame.tag === "img" && !frame.attribs.src,
	});

	const links = collectLinks(body);

	if (options.print) {
		return { document: printDocument(options.print.lead, body, css), scriptNonce, remoteImages, suspicious, links };
	}

	const document =
		'<!doctype html><html><head><meta charset="utf-8">' +
		`<meta http-equiv="Content-Security-Policy" content="${escapeAttribute(frameCsp(Boolean(options.allowRemoteImages), scriptNonce))}">` +
		`<style>${BASE_CSS}</style><style>${css}</style></head><body>${body}</body>` +
		`<script nonce="${scriptNonce}">${QUOTE_SCRIPT}${HEIGHT_SCRIPT}${LINK_SCRIPT}${FIND_SCRIPT}${SWIPE_SCRIPT}</script></html>`;

	return { document, scriptNonce, remoteImages, suspicious, links };
}

/**
 * A plain-text body as a document, with the same frame rules and nothing else.
 *
 * Unlike an HTML message, which was designed for white and stays white, plain
 * text has no colours of its own, so it follows the theme. The frame sees the
 * same prefers-color-scheme as the window because nativeTheme is set with the
 * setting (decision 14).
 */
const TEXT_DARK_CSS =
	"@media (prefers-color-scheme: dark) { body { background: #1c1b19; color: #e8e6e1; } blockquote { color: #9a978f !important; } a[data-href] { color: #8fb0dc; } }";

export function textDocument(text: string): string {
	return textDocumentBody(text).document;
}

export function textDocumentBody(text: string, options: Pick<SanitiseOptions, "print"> = {}): SanitisedBody {
	const scriptNonce = createNonce();
	const body = plainTextToQuotedMarkup(text);
	if (options.print) {
		// A wrapper keeps the line breaks of the text and leaves the header's own layout alone.
		const document = printDocument(options.print.lead, `<div style="white-space: pre-wrap">${body}</div>`, "");
		return { document, scriptNonce, remoteImages: 0, suspicious: false, links: [] };
	}
	const document =
		'<!doctype html><html><head><meta charset="utf-8">' +
		`<meta http-equiv="Content-Security-Policy" content="${escapeAttribute(frameCsp(false, scriptNonce))}">` +
		`<style>${BASE_CSS} body { white-space: pre-wrap; } ${TEXT_DARK_CSS}</style></head>` +
		`<body>${body}</body><script nonce="${scriptNonce}">${HEIGHT_SCRIPT}${LINK_SCRIPT}${FIND_SCRIPT}${SWIPE_SCRIPT}</script></html>`;
	return { document, scriptNonce, remoteImages: 0, suspicious: false, links: [] };
}
