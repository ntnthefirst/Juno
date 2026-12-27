/**
 * Chips in a text that is open for typing.
 *
 * A chip is `contenteditable="false"`, which is what makes the browser treat
 * it as one character: an arrow steps over it, Backspace takes it whole and
 * undo brings it back. Three things it does not do, and this does: put a
 * format on a locked chip, keep the caret out of one, and carry one through
 * the clipboard as something another program can read.
 */
import { escapeHtml } from "@shared/blocks";
import { chipHtml, VARIABLE_ATTRIBUTE, VARIABLE_NAMES } from "@shared/mail-variables";
import type { ComposeBlockVariable } from "@shared/types";
import { chipsBackToTokens, hasToken, textToChips, tokensToChips } from "./variable-chips";

const CHIPS = `[${VARIABLE_ATTRIBUTE}]`;

function chipAround(node: Node | null): Element | null {
	const element = node instanceof Element ? node : (node?.parentElement ?? null);
	return element?.closest(CHIPS) ?? null;
}

/** Every chip locked again: the browser can leave one open when it splits or rebuilds the markup round it. */
export function lockChips(host: HTMLElement): void {
	for (const chip of host.querySelectorAll(`${CHIPS}:not([contenteditable=false])`)) chip.setAttribute("contenteditable", "false");
}

/** The range with neither end inside a chip. A caret in one goes to the side `x` is nearer to, or after it. */
export function outsideChips(range: Range, x?: number): Range {
	const next = range.cloneRange();
	const start = chipAround(range.startContainer);
	if (range.collapsed) {
		if (!start) return next;
		const box = start.getBoundingClientRect();
		if (x !== undefined && x < box.left + box.width / 2) next.setStartBefore(start);
		else next.setStartAfter(start);
		next.collapse(true);
		return next;
	}
	const end = chipAround(range.endContainer);
	if (start) next.setStartBefore(start);
	if (end) next.setEndAfter(end);
	return next;
}

function select(range: Range): void {
	const selection = window.getSelection();
	selection?.removeAllRanges();
	selection?.addRange(range);
}

/** What is selected in this text, or null when the selection is somewhere else. */
export function selectionIn(host: HTMLElement): Range | null {
	const selection = window.getSelection();
	if (!selection || selection.rangeCount === 0 || !host.contains(selection.anchorNode)) return null;
	return selection.getRangeAt(0);
}

function settle(host: HTMLElement): void {
	lockChips(host);
	const range = selectionIn(host);
	if (range && (chipAround(range.startContainer) || chipAround(range.endContainer))) select(outsideChips(range));
}

/**
 * A formatting command on the selection, chips included. The browser passes
 * over what it may not edit, so the chips are open for as long as it runs.
 */
export function formatWithChips(host: HTMLElement, command: string, value?: string): void {
	for (const chip of host.querySelectorAll(CHIPS)) chip.removeAttribute("contenteditable");
	document.execCommand(command, false, value);
	settle(host);
}

/** Markup put in at the caret, as one step to undo, with the caret after it. */
function insertMarkup(host: HTMLElement, markup: string): void {
	document.execCommand("insertHTML", false, markup);
	// Straight after a chip the browser leaves the caret inside it, where
	// nothing can be typed.
	settle(host);
}

/** A variable at the caret, in place of what is selected. */
export function insertChip(host: HTMLElement, name: ComposeBlockVariable): void {
	const range = selectionIn(host);
	if (range) select(outsideChips(range));
	insertMarkup(host, chipHtml(name));
}

/** The caret at the end of the text. */
export function caretToEnd(host: HTMLElement): void {
	const range = document.createRange();
	const items = host.matches("ul, ol") ? host.querySelectorAll("li") : null;
	range.selectNodeContents(items && items.length > 0 ? items[items.length - 1]! : host);
	range.collapse(false);
	select(range);
}

/** The token the caret stands right after, turned into its chip. Undo gives the braces back, and they are then left alone. */
export function chipFromTyping(host: HTMLElement, tokenAtEnd: (text: string) => ComposeBlockVariable | null): void {
	const range = selectionIn(host);
	const node = range?.startContainer;
	if (!range?.collapsed || !(node instanceof Text)) return;
	const name = tokenAtEnd(node.data.slice(0, range.startOffset));
	if (!name) return;
	const token = document.createRange();
	token.setStart(node, range.startOffset - `{{${name}}}`.length);
	token.setEnd(node, range.startOffset);
	select(token);
	insertMarkup(host, chipHtml(name));
}

/** The markup of an open text with every chip as its token. */
export function markupOf(host: HTMLElement): string {
	const copy = host.cloneNode(true) as HTMLElement;
	// A span the browser added inside a chip would end the chip's own early.
	for (const span of copy.querySelectorAll(`${CHIPS} span`)) span.replaceWith(...span.childNodes);
	return chipsBackToTokens(copy.innerHTML);
}

/** The words of an open text with every chip as its token. */
export function wordsOf(host: HTMLElement): string {
	const copy = host.cloneNode(true) as HTMLElement;
	for (const chip of copy.querySelectorAll(CHIPS)) chip.replaceWith(`{{${chip.getAttribute(VARIABLE_ATTRIBUTE) ?? ""}}}`);
	return copy.textContent ?? "";
}

/* -------------------------------------------------------------- clipboard */

const KEPT = new Set(["B", "STRONG", "I", "EM", "U", "S", "A"]);
const LINES = new Set(["P", "DIV", "LI", "TR", "H1", "H2", "H3", "H4", "H5", "H6", "BLOCKQUOTE", "PRE", "ADDRESS", "UL", "OL", "TABLE"]);
const DROPPED = new Set(["SCRIPT", "STYLE", "HEAD", "TITLE", "TEMPLATE", "IFRAME", "OBJECT", "SVG", "NOSCRIPT"]);

/**
 * What is selected, put on the clipboard: chips in the markup, so a paste here
 * or in the composer gets chips, and tokens in the words, so a paste anywhere
 * else gets what the text really holds. False when there is no chip in it, and
 * the browser's own copy is the better one.
 */
export function copyWithChips(host: HTMLElement, data: DataTransfer): boolean {
	const found = selectionIn(host);
	if (!found || found.collapsed) return false;
	const range = outsideChips(found);
	const holder = document.createElement("div");
	holder.append(range.cloneContents());
	if (!holder.querySelector(CHIPS)) return false;
	// A selection inside a bold run is bold, and its contents alone do not say so.
	const common = range.commonAncestorContainer;
	for (let node = common instanceof Element ? common : common.parentElement; node && node !== host; node = node.parentElement) {
		if (!KEPT.has(node.tagName)) continue;
		const wrap = node.cloneNode(false) as Element;
		wrap.append(...holder.childNodes);
		holder.append(wrap);
	}
	data.setData("text/html", holder.innerHTML);
	for (const line of holder.querySelectorAll("br")) line.replaceWith("\n");
	for (const line of holder.querySelectorAll("div, li")) if (line.previousSibling) line.prepend("\n");
	data.setData("text/plain", wordsOf(holder));
	return true;
}

/** Copied markup down to what a text keeps: its words, breaks, the plain formats and links that go somewhere safe. */
function cleaned(node: Node, list: boolean): string {
	if (node instanceof Text) return escapeHtml(node.data.replace(/\s*\n\s*/g, " "));
	if (!(node instanceof Element) || DROPPED.has(node.tagName.toUpperCase())) return "";
	const variable = node.getAttribute(VARIABLE_ATTRIBUTE);
	if (variable && (VARIABLE_NAMES as readonly string[]).includes(variable)) return chipHtml(variable as ComposeBlockVariable);
	if (node.tagName === "BR") return "<br>";
	let inside = "";
	let ended = false;
	for (const child of node.childNodes) {
		const piece = cleaned(child, list);
		if (!piece) continue;
		const line = child instanceof Element && LINES.has(child.tagName) && !(list && /^(LI|UL|OL)$/.test(child.tagName));
		inside += (line || ended) && inside && !inside.endsWith("<br>") ? `<br>${piece}` : piece;
		ended = line;
	}
	if (list && node.tagName === "LI") return `<li>${inside}</li>`;
	if (!KEPT.has(node.tagName)) return inside;
	const tag = node.tagName.toLowerCase();
	if (tag !== "a") return `<${tag}>${inside}</${tag}>`;
	const href = node.getAttribute("href") ?? "";
	return /^(https:\/\/|mailto:)/i.test(href) ? `<a href="${escapeHtml(href).replace(/"/g, "&quot;")}">${inside}</a>` : inside;
}

/**
 * The markup to paste when what was copied names a variable, as a chip or as
 * its token, or null when it does not and the browser's own paste will do.
 *
 * The clipboard can hold anything a web page put there, so its markup is read
 * by the parser, which runs nothing, and written again from the few tags a
 * text keeps.
 */
export function pasteWithChips(host: HTMLElement, data: DataTransfer): string | null {
	const html = data.getData("text/html");
	if (html.includes(VARIABLE_ATTRIBUTE) || hasToken(html)) {
		const fragment = /<!--StartFragment-->([\s\S]*)<!--EndFragment-->/.exec(html)?.[1] ?? html;
		const markup = cleaned(new DOMParser().parseFromString(fragment, "text/html").body, host.matches("ul, ol"));
		if (markup.includes(VARIABLE_ATTRIBUTE) || hasToken(markup)) return tokensToChips(markup);
	}
	const text = data.getData("text/plain");
	return hasToken(text) ? textToChips(text).replace(/\r?\n/g, "<br>") : null;
}

/** Pastes markup made here. */
export function pasteMarkup(host: HTMLElement, markup: string): void {
	const range = selectionIn(host);
	if (range) select(outsideChips(range));
	insertMarkup(host, markup);
}

/** The caret where a press landed, kept out of a chip. Null when the press missed the text. */
export function caretAt(host: HTMLElement, x: number, y: number): Range | null {
	const at = document.caretRangeFromPoint(x, y);
	return at && host.contains(at.startContainer) ? outsideChips(at, x) : null;
}
