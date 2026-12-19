import type { SpellLanguage } from "./types";

/**
 * Which language a message is written in, worked out from its small words.
 *
 * Hunspell does not detect a language: with Dutch and English loaded at once
 * it accepts a word either one knows, so "hoe" typed for "how" and "want"
 * typed in a Dutch sentence both pass. Checking a message in the one language
 * it is written in is what catches them, and the commonest words of a
 * language are what give it away after a sentence.
 *
 * Words both languages use ("in", "is", "of", "we", "was", "over", "week") are
 * left out of both lists, because they say nothing about which one it is.
 */
const COMMON: Record<SpellLanguage, ReadonlySet<string>> = {
	nl: new Set(
		[
			"de", "het", "een", "en", "van", "ik", "je", "jij", "u", "wij", "zij", "dat", "die", "niet", "op",
			"te", "voor", "met", "zijn", "er", "maar", "om", "ook", "als", "dan", "aan", "bij", "nog", "naar",
			"wel", "uit", "hoe", "wat", "mijn", "uw", "jullie", "onze", "ons", "hebben", "heb", "heeft", "kan",
			"kunnen", "zal", "zullen", "wordt", "worden", "graag", "groeten", "beste", "bedankt", "dank", "goed",
			"deze", "dit", "al", "waren", "zo", "moet", "mag", "tot", "daar", "hier", "nu",
			"mee", "ben", "bent", "gaat", "wil", "willen", "zou", "zouden", "geen", "veel", "alvast", "hartelijke",
			"vriendelijke", "dag", "morgen", "volgende", "vraag", "laat", "weten", "omdat", "zodat",
		],
	),
	en: new Set(
		[
			"the", "a", "an", "and", "to", "it", "that", "for", "you", "i", "with", "on", "be", "this", "are",
			"have", "has", "not", "but", "or", "as", "at", "by", "from", "your", "our", "will", "can", "would",
			"could", "please", "thanks", "thank", "regards", "dear", "hi", "hello", "my", "us", "they",
			"were", "do", "does", "if", "so", "what", "when", "there", "here", "about", "know", "should",
			"which", "their", "them", "been", "just", "all", "any", "some", "more", "than", "into", "also",
			"look", "forward", "attached", "best", "sincerely", "next", "tomorrow", "today",
		],
	),
};

/** Fewer than this many telling words and the message has not said enough yet. */
const ENOUGH = 3;

/** The leader needs this many times the words of the other to be trusted. */
const MARGIN = 2;

const WORD = /[\p{L}']+/gu;

/**
 * The language among `among` that the text is written in, or null when it
 * has not said enough yet or reads as a mix. With one language there is
 * nothing to choose.
 */
export function detectSpellLanguage(text: string, among: readonly SpellLanguage[]): SpellLanguage | null {
	if (among.length === 0) return null;
	if (among.length === 1) return among[0] ?? null;

	const counts = new Map<SpellLanguage, number>(among.map((language) => [language, 0]));
	for (const match of text.toLowerCase().matchAll(WORD)) {
		const word = match[0];
		for (const language of among) {
			if (COMMON[language].has(word)) counts.set(language, (counts.get(language) ?? 0) + 1);
		}
	}

	const ranked = [...counts.entries()].sort((a, b) => b[1] - a[1]);
	const [first, second] = ranked;
	if (!first || first[1] < ENOUGH) return null;
	if (second && first[1] < second[1] * MARGIN) return null;
	return first[0];
}

/** The language's name as the interface says it. */
export function spellLanguageName(language: SpellLanguage): string {
	return language === "nl" ? "Dutch" : "English";
}
