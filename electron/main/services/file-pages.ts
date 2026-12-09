/**
 * The pages a preview draws for files that are not documents themselves: a
 * saved message, a calendar's events, a file of contact cards, a font. Each
 * is built here from data that was already read, every piece of text goes
 * through `escapeHtml`, and the page is served with a policy that runs
 * nothing and loads nothing from outside it (decision 76).
 *
 * No Electron import, so every rule here is covered by a test.
 */
import type { IcsEvent } from "./calendar-ics";
import type { VcardEntry } from "./vcard";

export function escapeHtml(value: string): string {
	return value
		.replace(/&/g, "&amp;")
		.replace(/</g, "&lt;")
		.replace(/>/g, "&gt;")
		.replace(/"/g, "&quot;")
		.replace(/'/g, "&#39;");
}

/**
 * The policy of a page made here. `sandbox` with no allowances is added to the
 * header only, where it belongs, and makes the page an opaque origin that runs
 * no script, submits no form and cannot navigate the window.
 */
export const PAGE_POLICY =
	"default-src 'none'; style-src 'unsafe-inline'; img-src data:; base-uri 'none'; form-action 'none'";
/** A font's specimen also loads the font, from the page itself. */
export const FONT_PAGE_POLICY = `${PAGE_POLICY}; font-src data:`;

const PAGE_CSS = `
html { background: #ffffff; }
body { margin: 0 auto; max-width: 760px; padding: 40px 48px; color: #1c1b19; background: #ffffff;
  font: 15px/1.6 "Segoe UI", -apple-system, Inter, sans-serif; word-wrap: break-word; overflow-wrap: anywhere; }
h1, h2, h3, h4, h5, h6 { line-height: 1.3; margin: 1.2em 0 0.5em; }
p { margin: 0 0 0.8em; }
img { max-width: 100%; height: auto; }
table { border-collapse: collapse; margin: 0 0 1em; max-width: 100%; }
td, th { border: 1px solid #d9d6cf; padding: 4px 8px; vertical-align: top; }
.juno-head { margin: 0 0 24px; padding: 0 0 16px; border-bottom: 1px solid #d9d6cf; }
.juno-head h1 { margin: 0 0 12px; font-size: 20px; }
.juno-head table, .juno-head td { border: 0; padding: 1px 12px 1px 0; margin: 0; }
.juno-head td:first-child { color: #6b6862; white-space: nowrap; }
.juno-muted { color: #6b6862; }
.juno-item { padding: 12px 0; border-bottom: 1px solid #ebe8e1; }
.juno-item h2 { margin: 0 0 4px; font-size: 16px; }
.juno-item p { margin: 0; }
.juno-pre { white-space: pre-wrap; margin: 0; font: inherit; }
`;

export function documentPage(title: string, body: string, options: { policy?: string; css?: string } = {}): string {
	return (
		`<!doctype html><html><head><meta charset="utf-8">` +
		`<meta http-equiv="Content-Security-Policy" content="${options.policy ?? PAGE_POLICY}">` +
		`<title>${escapeHtml(title)}</title><style>${PAGE_CSS}${options.css ?? ""}</style></head><body>${body}</body></html>`
	);
}

/** Plain text as paragraphs, with its line breaks kept. */
export function textAsHtml(text: string): string {
	return `<p class="juno-pre">${escapeHtml(text.trim())}</p>`;
}

/* -------------------------------------------------------------- message */

export interface MessageSummary {
	subject: string | null;
	from: string | null;
	to: string | null;
	cc: string | null;
	/** UTC ISO-8601, or null when the message has no readable date. */
	date: string | null;
	/** The body as sanitised HTML, or null when it has only text. */
	html: string | null;
	text: string | null;
	attachments: string[];
}

function when(iso: string): string {
	const date = new Date(iso);
	if (Number.isNaN(date.getTime())) return iso;
	return date.toLocaleString("en-GB", { dateStyle: "long", timeStyle: "short" });
}

export function messageBody(message: MessageSummary): string {
	const rows: [string, string | null][] = [
		["From", message.from],
		["To", message.to],
		["Cc", message.cc],
		["Date", message.date ? when(message.date) : null],
		["Attached", message.attachments.length > 0 ? message.attachments.join(", ") : null],
	];
	const head =
		`<div class="juno-head"><h1>${escapeHtml(message.subject || "(no subject)")}</h1><table>` +
		rows
			.filter(([, value]) => value)
			.map(([label, value]) => `<tr><td>${label}</td><td>${escapeHtml(value!)}</td></tr>`)
			.join("") +
		"</table></div>";
	const body = message.html ?? (message.text ? textAsHtml(message.text) : '<p class="juno-muted">This message has no text.</p>');
	return head + body;
}

/** The message as lines, for an agent and for recognising a file Juno already has. */
export function messageAsText(message: MessageSummary): string {
	return [
		message.subject ? `Subject: ${message.subject}` : null,
		message.from ? `From: ${message.from}` : null,
		message.to ? `To: ${message.to}` : null,
		message.cc ? `Cc: ${message.cc}` : null,
		message.date ? `Date: ${message.date}` : null,
		message.attachments.length > 0 ? `Attached: ${message.attachments.join(", ")}` : null,
		"",
		message.text ?? "",
	]
		.filter((line) => line !== null)
		.join("\n")
		.trim();
}

/* ------------------------------------------------------------- calendar */

/** A local date and time as "4 Dec 2026, 09:00", or the date alone for a day. */
function localWhen(local: string, allDay: boolean): string {
	const match = /^(\d{4})-(\d{2})-(\d{2})(?:T(\d{2}):(\d{2}))?/.exec(local);
	if (!match) return local;
	const months = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
	const date = `${Number(match[3])} ${months[Number(match[2]) - 1] ?? match[2]} ${match[1]}`;
	return allDay || !match[4] ? date : `${date}, ${match[4]}:${match[5]}`;
}

export function eventWhen(event: IcsEvent): string {
	const start = localWhen(event.startLocal, event.allDay);
	if (event.allDay) {
		// An all-day event ends the morning after its last day.
		const last = new Date(`${event.endLocal.slice(0, 10)}T00:00:00Z`);
		last.setUTCDate(last.getUTCDate() - 1);
		const lastDay = localWhen(last.toISOString().slice(0, 10), true);
		return lastDay === start || event.endLocal.slice(0, 10) <= event.startLocal.slice(0, 10) ? start : `${start} to ${lastDay}`;
	}
	const sameDay = event.startLocal.slice(0, 10) === event.endLocal.slice(0, 10);
	const end = sameDay ? event.endLocal.slice(11, 16) : localWhen(event.endLocal, false);
	return `${start} to ${end}`;
}

/** Most events a calendar page lists. A year of a busy diary is fewer. */
export const MAX_EVENTS = 500;

export function calendarBody(events: IcsEvent[], total: number): string {
	if (events.length === 0) return '<p class="juno-muted">This calendar file has no events.</p>';
	const items = events
		.map((event) => {
			const lines = [
				`<p>${escapeHtml(eventWhen(event))}${event.allDay ? "" : ` <span class="juno-muted">${escapeHtml(event.timezone)}</span>`}</p>`,
				event.rrule ? '<p class="juno-muted">Repeats</p>' : "",
				event.location ? `<p>${escapeHtml(event.location)}</p>` : "",
				event.notes ? `<p class="juno-pre juno-muted">${escapeHtml(event.notes)}</p>` : "",
			].join("");
			return `<div class="juno-item"><h2>${escapeHtml(event.title || "(no title)")}</h2>${lines}</div>`;
		})
		.join("");
	const count = total === 1 ? "1 event" : `${total} events`;
	const more = total > events.length ? ` The first ${events.length} are shown.` : "";
	return `<div class="juno-head"><h1>${count}</h1><p class="juno-muted">${more.trim() || "Import it from Calendar to add them."}</p></div>${items}`;
}

export function calendarAsText(events: IcsEvent[]): string {
	return events
		.map((event) =>
			[event.title || "(no title)", eventWhen(event), event.rrule ? "Repeats" : null, event.location, event.notes]
				.filter(Boolean)
				.join("\n"),
		)
		.join("\n\n");
}

/* ------------------------------------------------------------- contacts */

export function contactsBody(cards: VcardEntry[], truncated: boolean): string {
	if (cards.length === 0) return '<p class="juno-muted">This file has no contact cards.</p>';
	const items = cards
		.map((card) => {
			const work = [card.title, card.organisation].filter(Boolean).join(", ");
			const lines = [work, ...card.emails, ...card.phones, ...card.addresses]
				.filter(Boolean)
				.map((line) => `<p>${escapeHtml(line!)}</p>`)
				.join("");
			const note = card.note ? `<p class="juno-pre juno-muted">${escapeHtml(card.note)}</p>` : "";
			return `<div class="juno-item"><h2>${escapeHtml(card.name)}</h2>${lines}${note}</div>`;
		})
		.join("");
	const count = cards.length === 1 ? "1 card" : `${cards.length} cards`;
	const more = truncated ? '<p class="juno-muted">The file holds more. These are the first.</p>' : "";
	return `<div class="juno-head"><h1>${count}</h1>${more}</div>${items}`;
}

/* ----------------------------------------------------------------- font */

const FONT_TYPES: Record<string, string> = {
	ttf: "font/ttf",
	otf: "font/otf",
	woff: "font/woff",
	woff2: "font/woff2",
};

/** The largest font drawn as a specimen. A family with every script is a few megabytes. */
export const MAX_FONT_BYTES = 12 * 1024 * 1024;

/**
 * A font drawn at a few sizes. The bytes are the page's own, as a data
 * address, and the browser reads them in a page that runs nothing; a font
 * that will not load falls back to the page's own face, and the line under
 * the heading says which is which.
 */
export function fontSpecimen(name: string, extension: string, bytes: Uint8Array): { body: string; css: string } {
	const type = FONT_TYPES[extension] ?? "font/ttf";
	const data = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength).toString("base64");
	const css =
		`@font-face { font-family: "Juno specimen"; src: url("data:${type};base64,${data}"); }\n` +
		`.juno-font { font-family: "Juno specimen", serif; }\n` +
		`.juno-font p { margin: 0 0 16px; line-height: 1.25; }`;
	const sizes = [64, 40, 28, 20, 15];
	const sample = "Sphinx of black quartz, judge my vow";
	const body =
		`<div class="juno-head"><h1>${escapeHtml(name)}</h1><p class="juno-muted">Every line below is drawn in this font.</p></div>` +
		`<div class="juno-font">` +
		`<p style="font-size:40px">ABCDEFGHIJKLMNOPQRSTUVWXYZ<br>abcdefghijklmnopqrstuvwxyz<br>0123456789 &amp; @ ? ! . , ; :</p>` +
		sizes.map((size) => `<p style="font-size:${size}px">${escapeHtml(sample)}</p>`).join("") +
		`<p style="font-size:20px">Àéèêëïôùûç ÄÖÜß Ññ €</p>` +
		`</div>`;
	return { body, css };
}

/* ------------------------------------------------------------- markdown */

/** Inline marks of an already escaped line. A link keeps its words and loses its target, a picture its description. */
function markdownInline(escaped: string): string {
	return escaped
		.replace(/!\[([^\]]*)\]\([^)]*\)/g, "$1")
		.replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
		.replace(/`([^`]+)`/g, "<code>$1</code>")
		.replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>")
		.replace(/(^|[^*])\*([^*\s][^*]*)\*/g, "$1<em>$2</em>");
}

/** The most characters of Markdown drawn for an agent. A longer file is cut, and the page says so. */
const MAX_MARKDOWN_CHARACTERS = 60_000;

/**
 * Markdown as a page for the drawing window. Every character of the source is
 * escaped before any mark is read, so HTML written in the file is text on the
 * page, a link has no address, and a picture is its description: nothing
 * points anywhere. Headings, lists, quotes, rules and code blocks are the
 * parts that decide how it looks.
 */
export function markdownBody(source: string): string {
	const cut = source.length > MAX_MARKDOWN_CHARACTERS;
	const lines = (cut ? source.slice(0, MAX_MARKDOWN_CHARACTERS) : source).replace(/\r\n?/g, "\n").split("\n");
	const out: string[] = [];
	let paragraph: string[] = [];
	let list: { tag: "ul" | "ol"; items: string[] } | null = null;
	const flushParagraph = () => {
		if (paragraph.length > 0) out.push(`<p>${markdownInline(paragraph.map(escapeHtml).join(" "))}</p>`);
		paragraph = [];
	};
	const flushList = () => {
		if (list) {
			out.push(`<${list.tag}>${list.items.map((item) => `<li>${markdownInline(escapeHtml(item))}</li>`).join("")}</${list.tag}>`);
		}
		list = null;
	};
	for (let index = 0; index < lines.length; index += 1) {
		const line = lines[index]!;
		if (/^\s*(```|~~~)/.test(line)) {
			flushParagraph();
			flushList();
			const code: string[] = [];
			index += 1;
			while (index < lines.length && !/^\s*(```|~~~)/.test(lines[index]!)) {
				code.push(lines[index]!);
				index += 1;
			}
			out.push(`<pre class="juno-code">${escapeHtml(code.join("\n"))}</pre>`);
			continue;
		}
		const heading = /^(#{1,6})\s+(.*?)\s*#*\s*$/.exec(line);
		const bullet = /^\s*[-*+]\s+(.*)$/.exec(line);
		const numbered = /^\s*\d+[.)]\s+(.*)$/.exec(line);
		const quote = /^\s*>\s?(.*)$/.exec(line);
		if (heading) {
			flushParagraph();
			flushList();
			const level = heading[1]!.length;
			out.push(`<h${level}>${markdownInline(escapeHtml(heading[2]!))}</h${level}>`);
		} else if (/^\s*([-*_])(\s*\1){2,}\s*$/.test(line)) {
			flushParagraph();
			flushList();
			out.push("<hr>");
		} else if (bullet || numbered) {
			flushParagraph();
			const tag = bullet ? "ul" : "ol";
			if (list && list.tag !== tag) flushList();
			list ??= { tag, items: [] };
			list.items.push((bullet ?? numbered)![1]!);
		} else if (quote) {
			flushParagraph();
			flushList();
			out.push(`<blockquote>${markdownInline(escapeHtml(quote[1]!))}</blockquote>`);
		} else if (line.trim() === "") {
			flushParagraph();
			flushList();
		} else {
			flushList();
			paragraph.push(line.trim());
		}
	}
	flushParagraph();
	flushList();
	if (cut) out.push('<p class="juno-muted">The file is longer. This is the start of it.</p>');
	const css =
		"<style>.juno-code{background:#f3f1ec;padding:12px;border-radius:6px;white-space:pre-wrap;font:13px/1.5 Consolas,monospace}" +
		"blockquote{margin:0 0 0.8em;padding-left:12px;border-left:3px solid #d9d6cf;color:#6b6862}" +
		"code{font:13px Consolas,monospace;background:#f3f1ec;padding:0 3px}</style>";
	return css + out.join("");
}
