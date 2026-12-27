/**
 * The variables of a mail on the canvas, drawn as chips.
 *
 * What a block stores, and what is sent, is the {{name}} token, and it stays
 * that (decision 85). A chip exists on screen only: a token becomes one when
 * a text is drawn or opened, and every chip becomes its token again when the
 * text is written back. The names, the labels and the marked span are the
 * plain composer's (shared/mail-variables.ts), so braces that are not one of
 * those names are ordinary text here as they are there.
 */
import { escapeHtml } from "@shared/blocks";
import { chipHtml, VARIABLE_ATTRIBUTE, VARIABLE_LABELS, VARIABLE_NAMES } from "@shared/mail-variables";
import type { ComposeBlockVariable } from "@shared/types";

const NAMES = VARIABLE_NAMES.join("|");

/** A whole tag, quoted values included, or a token outside one. A token in a link's address is an address, not a chip. */
const TAG_OR_TOKEN = new RegExp(String.raw`<!--[\s\S]*?-->|<\/?[a-z](?:"[^"]*"|'[^']*'|[^'">])*>|\{\{(${NAMES})\}\}`, "gi");

const TOKEN = new RegExp(String.raw`\{\{(${NAMES})\}\}`);
const TOKEN_AT_END = new RegExp(String.raw`\{\{(${NAMES})\}\}$`);

/** A chip as the browser may have left it: bold or a link put on the chip alone sits inside its span. */
const CHIP = new RegExp(String.raw`<span\b[^>]*\b${VARIABLE_ATTRIBUTE}="(${NAMES})"[^>]*>([\s\S]*?)<\/span>`, "gi");

function isVariable(name: string): name is ComposeBlockVariable {
	return (VARIABLE_NAMES as readonly string[]).includes(name);
}

/** Whether a text names one of the variables, as a token. */
export function hasToken(text: string): boolean {
	return TOKEN.test(text);
}

/** The variable whose token a text ends with, for the moment its last brace is typed. */
export function tokenAtEnd(text: string): ComposeBlockVariable | null {
	const name = TOKEN_AT_END.exec(text)?.[1] ?? "";
	return isVariable(name) ? name : null;
}

/** Markup with each token in its words drawn as a chip. Tags, and tokens inside them, are left as they are. */
export function tokensToChips(html: string): string {
	return html.replace(TAG_OR_TOKEN, (match, name: string | undefined) => (name && isVariable(name) ? chipHtml(name) : match));
}

/** Plain words as markup, each token a chip. */
export function textToChips(text: string): string {
	return tokensToChips(escapeHtml(text));
}

/**
 * Markup with each chip written as its token. What was put on the chip alone
 * (a bold, a link) goes round the token, which is what it means in the mail.
 */
export function chipsBackToTokens(html: string): string {
	return html.replace(CHIP, (_chip, name: string, inside: string) => {
		const tags = inside.match(/<[^>]+>/g) ?? [];
		const opening = tags.filter((tag) => !tag.startsWith("</")).join("");
		const closing = tags.filter((tag) => tag.startsWith("</")).join("");
		return `${opening}{{${name.toLowerCase()}}}${closing}`;
	});
}

/** The same markup with a sentence on every chip, for a text at rest: what it is, or that it has nothing to put in. */
export function describeChips(html: string, missing: readonly ComposeBlockVariable[]): string {
	return html.replace(
		new RegExp(`(<span ${VARIABLE_ATTRIBUTE}="(${NAMES})")`, "g"),
		(_all, start: string, name: string) => {
			const variable = name as ComposeBlockVariable;
			const title = missing.includes(variable)
				? `${VARIABLE_LABELS[variable]} has no value for this message yet`
				: `${VARIABLE_LABELS[variable]}, filled in when the message is sent`;
			return `${start} title="${title}"`;
		},
	);
}

/**
 * How a chip looks on the sheet.
 *
 * It is a run of the text it stands in: the family, size, weight and line of
 * those words are its own, and it wraps where they would, so a heading is as
 * tall and a line breaks about where it will in the mail. Padding on an inline box
 * adds nothing to the height of its line. Its own opaque ground and its edge
 * keep it readable on whatever the section is filled with, and the colours
 * are the sheet's, which is light in both themes.
 *
 * A stylesheet and not classes, because the chips are in the author's markup,
 * and a variable with no value is a rule here rather than an attribute there,
 * so it can change while a text is open without touching what is being typed.
 */
export function chipCss(missing: readonly ComposeBlockVariable[]): string {
	const chip = `[data-canvas-content] [${VARIABLE_ATTRIBUTE}]`;
	const open = `[data-canvas-content] [contenteditable=true] [${VARIABLE_ATTRIBUTE}]`;
	const rules = [
		`${chip}{margin:0 .1em;padding:.06em .3em;border-radius:var(--radius-sm);background:var(--canvas-chip);color:var(--canvas-chip-ink);outline:1px solid color-mix(in srgb,var(--canvas-chip-ink) 30%,transparent);outline-offset:-1px;-webkit-box-decoration-break:clone;box-decoration-break:clone}`,
		`${chip} *{color:inherit}`,
		// A click takes the whole chip, so the next Delete or letter replaces it.
		`${open}{user-select:all;cursor:default}`,
		`${open}::selection,${open} *::selection{background:var(--canvas-chip-ink);color:var(--canvas-chip)}`,
	];
	for (const name of missing) {
		rules.push(
			`[data-canvas-content] [${VARIABLE_ATTRIBUTE}="${name}"]{background:var(--canvas-chip-empty);color:var(--canvas-chip-empty-ink);outline:1px dashed var(--canvas-chip-empty-ink)}`,
		);
	}
	return rules.join("");
}
