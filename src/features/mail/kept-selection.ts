/** A place in the words of an element: how many characters come before it, and whether it starts a run of text. */
type TextPlace = { at: number; starts: boolean };

function placeOf(host: HTMLElement, node: Node | null, offset: number): TextPlace | null {
	if (!(node instanceof Text) || !host.contains(node) || node.length === 0) return null;
	let at = offset;
	const walker = document.createTreeWalker(host, NodeFilter.SHOW_TEXT);
	for (let text = walker.nextNode(); text && text !== node; text = walker.nextNode()) at += (text as Text).length;
	return { at, starts: offset === 0 };
}

function nodeAt(host: HTMLElement, place: TextPlace): [Text, number] | null {
	let before = 0;
	const walker = document.createTreeWalker(host, NodeFilter.SHOW_TEXT);
	for (let node = walker.nextNode(); node; node = walker.nextNode()) {
		const text = node as Text;
		const offset = place.at - before;
		// The end of one line and the start of the next are the same count apart.
		if (place.starts ? offset === 0 && text.length > 0 : offset > 0 && offset <= text.length) return [text, offset];
		before += text.length;
	}
	return null;
}

/**
 * Does something that rebuilds the lines of an editor and leaves its words
 * alone, such as turning a line into a list, and puts the selection back on
 * the same words. The browser writes such a line anew and drops the caret at
 * its start, so what is remembered is a place in the words and not a node. A
 * caret on an empty line has no words to go by and stays where the browser
 * puts it, which is that line.
 */
export function keepingSelection(host: HTMLElement, work: () => void): void {
	const selection = window.getSelection();
	const anchor = selection ? placeOf(host, selection.anchorNode, selection.anchorOffset) : null;
	const focus = selection ? placeOf(host, selection.focusNode, selection.focusOffset) : null;
	work();
	const from = anchor && nodeAt(host, anchor);
	const to = focus && nodeAt(host, focus);
	if (selection && from && to) selection.setBaseAndExtent(from[0], from[1], to[0], to[1]);
}
