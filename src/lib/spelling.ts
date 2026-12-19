import type { SpellingAtPointer } from "@shared/types";
import type { MenuItem } from "../components/Menu";

const NOTHING: SpellingAtPointer = { word: "", suggestions: [] };

/**
 * The word a right click landed on, if the spell checker does not know it.
 * Ask it while the click is handled, and only when the page leaves the click
 * alone: Chromium says which word it was only for a right click nobody
 * cancelled (main/spelling.ts). A locked app, or anything else that fails,
 * is no word.
 */
export async function wordAtPointer(): Promise<SpellingAtPointer> {
	try {
		return await window.juno.spelling.atPointer();
	} catch {
		return NOTHING;
	}
}

/** What choosing a spelling item does. The surface that shows the menu carries it out. */
export type SpellingAction = { type: "replace"; text: string } | { type: "add" } | { type: "none" };

export type SpellingItem = Omit<MenuItem, "onSelect"> & { action: SpellingAction };

/** The corrections at the top of a right-click menu, then a way to teach the checker the word. */
export function spellingItems(found: SpellingAtPointer): SpellingItem[] {
	if (!found.word) return [];
	const suggestions: SpellingItem[] =
		found.suggestions.length > 0
			? found.suggestions.map((suggestion, index) => ({
					id: `spelling-${index}`,
					label: suggestion,
					action: { type: "replace", text: suggestion },
				}))
			: [{ id: "spelling-none", label: "No suggestions", disabled: true, action: { type: "none" } }];
	return [
		...suggestions,
		{
			id: "spelling-add",
			label: "Add to dictionary",
			icon: "add",
			description: `Stop underlining "${clip(found.word)}"`,
			separatorBefore: true,
			action: { type: "add" },
		},
	];
}

function clip(word: string): string {
	return word.length > 24 ? `${word.slice(0, 23)}...` : word;
}

/**
 * Selects the word in a text field, around the caret. Chromium selects a word
 * it underlines when it is right-clicked, so this is usually already true; a
 * keyboard menu or a click beside the word is what it is for.
 */
export function selectWordInField(field: HTMLInputElement | HTMLTextAreaElement, word: string): boolean {
	const { value } = field;
	const start = field.selectionStart ?? 0;
	const end = field.selectionEnd ?? start;
	if (value.slice(start, end) === word) return true;
	let best = -1;
	for (let at = value.indexOf(word); at !== -1; at = value.indexOf(word, at + 1)) {
		if (best === -1 || Math.abs(at - start) < Math.abs(best - start)) best = at;
	}
	if (best === -1) return false;
	field.setSelectionRange(best, best + word.length);
	return true;
}

/** The same in an editable element: the word around the caret, unless it is already selected. */
export function selectWordInEditable(word: string): boolean {
	const selection = window.getSelection();
	if (!selection || selection.rangeCount === 0) return false;
	if (selection.toString() === word) return true;
	selection.collapseToStart();
	selection.modify("move", "backward", "word");
	selection.modify("extend", "forward", "word");
	// On Windows a word takes the space after it along; the correction should not.
	while (selection.toString().length > word.length && /\s$/.test(selection.toString())) {
		selection.modify("extend", "backward", "character");
	}
	return selection.toString() === word;
}

/** Replaces what is selected, as typing would, so Ctrl and Z takes it back. */
export function typeOverSelection(text: string): void {
	document.execCommand("insertText", false, text);
}
