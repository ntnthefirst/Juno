import { describe, expect, it } from "vitest";
import { detectSpellLanguage, spellLanguageName } from "./spell-language";

const BOTH = ["nl", "en"] as const;

describe("detectSpellLanguage", () => {
	it("reads a Dutch message as Dutch", () => {
		expect(
			detectSpellLanguage("Beste Jan, bedankt voor je mail. Ik stuur de offerte morgen door. Groeten", BOTH),
		).toBe("nl");
	});

	it("reads an English message as English", () => {
		expect(detectSpellLanguage("Hi Anna, thanks for the update. I will send the quote tomorrow. Best regards", BOTH)).toBe(
			"en",
		);
	});

	it("waits until the message has said enough", () => {
		expect(detectSpellLanguage("", BOTH)).toBeNull();
		expect(detectSpellLanguage("Beste Jan", BOTH)).toBeNull();
		expect(detectSpellLanguage("Offerte 2026", BOTH)).toBeNull();
	});

	it("does not choose for a message that is half one and half the other", () => {
		expect(detectSpellLanguage("Ik stuur de offerte. I will send the quote.", BOTH)).toBeNull();
	});

	it("ignores words both languages use and reads letters with accents as one word", () => {
		expect(detectSpellLanguage("is in of we me is in of", BOTH)).toBeNull();
		expect(detectSpellLanguage("Café één, dat is het voor nu", BOTH)).toBe("nl");
	});

	it("has nothing to choose with one language", () => {
		expect(detectSpellLanguage("The quote is attached.", ["nl"])).toBe("nl");
		expect(detectSpellLanguage("anything", [])).toBeNull();
	});

	it("names each language", () => {
		expect(spellLanguageName("nl")).toBe("Dutch");
		expect(spellLanguageName("en")).toBe("English");
	});
});
