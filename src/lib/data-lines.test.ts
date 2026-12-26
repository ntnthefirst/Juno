import { describe, expect, it } from "vitest";
import { jsonTree, xmlTree } from "../../electron/shared/data-tree";
import {
	ancestorsOf,
	collapseAll,
	colouredTokens,
	findMatches,
	foldedTail,
	itemsLabel,
	lineText,
	markedPieces,
	visibleLines,
	wholeText,
} from "./data-lines";

const json = jsonTree('{"a":1,"b":{"c":[true,null]},"d":{}}')!.lines;
const texts = json.map(lineText);
const at = (text: string) => texts.indexOf(text);

describe("folding", () => {
	it("shows every line while nothing is folded", () => {
		expect(visibleLines(json, new Set())).toEqual(json.map((_, index) => index));
	});

	it("hides what a folded line holds, its closing line included", () => {
		const shown = visibleLines(json, new Set([at('"b": {')]));
		expect(shown.map((index) => texts[index])).toEqual(["{", '"a": 1,', '"b": {', '"d": {}', "}"]);
	});

	it("says what is folded, with the comma of the closing line", () => {
		const open = at('"b": {');
		const tail = foldedTail(json, open, "json").map((token) => token.text);
		expect(lineText(json[open]!) + tail.join("")).toBe('"b": { ... },');
	});

	it("writes a folded element without spaces", () => {
		const lines = xmlTree("<a><b>x</b><c/></a>")!.lines;
		const tail = foldedTail(lines, 0, "xml").map((token) => token.text);
		expect(lineText(lines[0]!) + tail.join("")).toBe("<a>...</a>");
	});

	it("collapses everything but the one root", () => {
		expect([...collapseAll(json)]).toEqual([at('"b": {'), at('"c": [')]);
	});

	it("collapses each value of JSON Lines", () => {
		const lines = jsonTree('{"a":1}\n{"a":2}')!.lines;
		expect([...collapseAll(lines)]).toEqual([0, 3]);
	});

	it("names every line that holds another, for its closing line too", () => {
		expect(ancestorsOf(json, at("true,"))).toEqual([0, at('"b": {'), at('"c": [')]);
		expect(ancestorsOf(json, json.length - 1)).toEqual([0]);
	});

	it("counts one item in the singular", () => {
		expect(itemsLabel(1)).toBe("1 item");
		expect(itemsLabel(5)).toBe("5 items");
	});
});

describe("colouredTokens", () => {
	it("splits a declaration without changing its words", () => {
		const text = '<?xml version="1.0" encoding="UTF-8"?>';
		const tokens = colouredTokens([{ kind: "tag", text }]);
		expect(tokens.map((token) => token.text).join("")).toBe(text);
		expect(tokens.filter((token) => token.kind === "attribute").map((token) => token.text)).toEqual(["version", "encoding"]);
	});
});

describe("finding", () => {
	it("finds every place, whatever the case", () => {
		expect(findMatches(["Noir noir", "none"], "NOIR")).toEqual([
			{ line: 0, start: 0 },
			{ line: 0, start: 5 },
		]);
		expect(findMatches(["a"], "")).toEqual([]);
	});

	it("marks a match that runs across tokens", () => {
		const pieces = markedPieces(
			[
				{ kind: "key", text: '"ab"' },
				{ kind: "punctuation", text: ": " },
			],
			[2],
			3,
			2,
		);
		expect(pieces.map((piece) => [piece.text, piece.mark])).toEqual([
			['"a', null],
			['b"', "current"],
			[":", "current"],
			[" ", null],
		]);
	});
});

describe("copying the whole file", () => {
	it("gives text that reads back as the same data", () => {
		expect(JSON.parse(wholeText(json))).toEqual({ a: 1, b: { c: [true, null] }, d: {} });
	});
});
