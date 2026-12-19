/**
 * How the owner likes a mail laid out and checked as it is typed. The values
 * live in the settings file, beside the theme, because they are preferences
 * of this installation and not a record of the business.
 *
 * The words the owner taught the spell checker are kept by Chromium in its own
 * dictionary file, which is what checks them, so this reads and writes that
 * list through hooks main.ts hands in (main/spelling.ts). Without them, as in
 * a test, there are no added words and nothing is applied.
 */
import type { MailWritingSettings } from "../../shared/types";
import * as settings from "./settings";

export type SpellingHooks = {
	apply(writing: MailWritingSettings): void;
	words(): Promise<string[]>;
	addWord(word: string): void;
	removeWord(word: string): void;
};

let hooks: SpellingHooks | null = null;

export function configureSpelling(next: SpellingHooks): void {
	hooks = next;
}

export async function get(): Promise<MailWritingSettings> {
	return settings.getMailWriting();
}

/** Only the fields given change. A value that is not a choice is refused. */
export async function update(patch: Partial<MailWritingSettings>): Promise<MailWritingSettings> {
	const saved = await settings.setMailWriting(patch);
	hooks?.apply(saved);
	return saved;
}

function sorted(list: Iterable<string>): string[] {
	return [...new Set(list)].sort((a, b) => a.localeCompare(b, "nl-BE", { sensitivity: "base" }));
}

/** The words added to the dictionary, sorted as a person reads a list. */
export async function words(): Promise<string[]> {
	return sorted(hooks ? await hooks.words() : []);
}

/** One word, as typed: letters, digits, an apostrophe or a hyphen, no spaces. */
function wordOf(raw: unknown): string {
	const word = typeof raw === "string" ? raw.trim() : "";
	if (!/^[\p{L}\p{N}'\u2019-]{1,64}$/u.test(word)) {
		throw new Error(`"${String(raw)}" is not one word. Give a single word with no spaces, up to 64 characters.`);
	}
	return word;
}

/** Teaches the spell checker a word, so it is no longer underlined in any language. */
export async function addWord(raw: string): Promise<string[]> {
	const word = wordOf(raw);
	const before = await words();
	hooks?.addWord(word);
	// Chromium writes its list a moment later, so the answer is worked out here.
	return sorted([...before, word]);
}

/** Takes a word back out, so it is underlined again where a dictionary does not know it. */
export async function removeWord(raw: string): Promise<string[]> {
	const word = wordOf(raw);
	const known = await words();
	if (!known.includes(word)) throw new Error(`"${word}" is not in the words you added.`);
	hooks?.removeWord(word);
	return known.filter((other) => other !== word);
}
