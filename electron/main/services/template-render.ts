/**
 * What is left of the template renderer. Nothing fills a template in any more
 * (decision 85): a saved design is copied into a styled mail with its values
 * written out by services/mail-styled.ts. These two are what the rest of the
 * code still needs from it: escaping text on its way into markup, and reading
 * which placeholders a design names.
 *
 *   {{ document.name }}                         a value
 *   {{& document.name }}                        a value, raw
 *   {{#if document.reference }} ... {{/if}}     a line kept while it was present
 *   {{#unless document.reference }} ... {{/unless}}
 */

const ESCAPES: Record<string, string> = {
	"&": "&amp;",
	"<": "&lt;",
	">": "&gt;",
	'"': "&quot;",
	"'": "&#39;",
};

export function escapeHtml(value: string): string {
	return value.replace(/[&<>"']/g, (char) => ESCAPES[char]!);
}

const BLOCK = /\{\{#(if|unless)\s+([\w.]+)\s*\}\}([\s\S]*?)\{\{\/\1\}\}/g;
const VALUE = /\{\{(&?)\s*([\w.]+)\s*\}\}/g;

/** Every placeholder a template refers to, for showing what a template needs. */
export function placeholdersIn(template: string): string[] {
	const found = new Set<string>();
	for (const match of template.matchAll(VALUE)) found.add(match[2]!);
	for (const match of template.matchAll(BLOCK)) found.add(match[2]!);
	return [...found].sort();
}
