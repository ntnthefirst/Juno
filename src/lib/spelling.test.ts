import { describe, expect, it } from "vitest";
import { spellingItems } from "./spelling";

describe("spellingItems", () => {
	it("offers nothing for a word the checker knows", () => {
		expect(spellingItems({ word: "", suggestions: [] })).toEqual([]);
	});

	it("lists the corrections in order, then a way to add the word", () => {
		const items = spellingItems({ word: "vandaagg", suggestions: ["vandaag", "vandagen"] });
		expect(items.map((item) => item.label)).toEqual(["vandaag", "vandagen", "Add to dictionary"]);
		expect(items[0]?.action).toEqual({ type: "replace", text: "vandaag" });
		expect(items[2]).toMatchObject({ action: { type: "add" }, separatorBefore: true, description: 'Stop underlining "vandaagg"' });
	});

	it("says so when there is no correction, and shortens a long word", () => {
		const items = spellingItems({ word: "x".repeat(40), suggestions: [] });
		expect(items[0]).toMatchObject({ label: "No suggestions", disabled: true, action: { type: "none" } });
		expect(items[1]?.description).toBe(`Stop underlining "${"x".repeat(23)}..."`);
	});
});
