/**
 * How the composer lays a message out: one `<div>` for each line the person
 * typed, `<div><br></div>` for an empty line and no margin anywhere. A body
 * written for an agent (plain text or Markdown) is built from the same two
 * pieces, so a draft reads the same whoever wrote it, and so does a reply's
 * first line in the window.
 */
export const EMPTY_LINE = "<div><br></div>";

/** One line of a message, its text already escaped or already markup. */
export function lineOf(html: string): string {
	return `<div>${html}</div>`;
}
