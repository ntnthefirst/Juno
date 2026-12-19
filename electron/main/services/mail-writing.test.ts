/**
 * The writing settings reach the spell checker, and the words the owner adds
 * are checked before Chromium is handed one. Chromium itself is stood in for
 * by a list, because tests run with no session.
 */
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { beforeEach, describe, expect, it } from "vitest";
import type { MailWritingSettings } from "../../shared/types";
import { configureSettings } from "./settings";
import * as writing from "./mail-writing";

let dictionary: string[];
let applied: MailWritingSettings[];

beforeEach(() => {
	configureSettings(mkdtempSync(join(tmpdir(), "juno-writing-")));
	dictionary = [];
	applied = [];
	writing.configureSpelling({
		apply: (settings) => applied.push(settings),
		words: async () => [...dictionary],
		addWord: (word) => dictionary.push(word),
		removeWord: (word) => {
			dictionary = dictionary.filter((other) => other !== word);
		},
	});
});

describe("mail writing", () => {
	it("hands every saved change to the spell checker", async () => {
		const saved = await writing.update({ spellLanguages: ["en"] });
		expect(saved.spellLanguages).toEqual(["en"]);
		expect(applied).toEqual([saved]);
	});

	it("hands nothing on when a change is refused", async () => {
		await expect(writing.update({ spellLanguages: [] })).rejects.toThrow(/at least one/);
		expect(applied).toEqual([]);
	});

	it("adds a word once and lists the words sorted", async () => {
		await writing.addWord("Juno");
		await writing.addWord("  offerteaanvraag ");
		expect(await writing.addWord("Juno")).toEqual(["Juno", "offerteaanvraag"]);
		expect(await writing.words()).toEqual(["Juno", "offerteaanvraag"]);
	});

	it("refuses what is not one word", async () => {
		await expect(writing.addWord("two words")).rejects.toThrow(/not one word/);
		await expect(writing.addWord("")).rejects.toThrow(/not one word/);
		await expect(writing.addWord("x".repeat(65))).rejects.toThrow(/not one word/);
		expect(await writing.addWord("e-mailadres")).toEqual(["e-mailadres"]);
		expect(dictionary).toEqual(["e-mailadres"]);
	});

	it("removes a word that was added and refuses one that was not", async () => {
		await writing.addWord("Juno");
		expect(await writing.removeWord("Juno")).toEqual([]);
		await expect(writing.removeWord("Juno")).rejects.toThrow(/not in the words you added/);
	});
});
