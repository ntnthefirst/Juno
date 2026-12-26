import { describe, expect, it } from "vitest";
import { MAX_DATA_LINES, MAX_DATA_SOURCE, dataTree, jsonTree, xmlTree, type DataTree } from "./data-tree";

const shown = (tree: DataTree | null) =>
	tree!.lines.map((line) => "  ".repeat(line.depth) + line.tokens.map((token) => token.text).join(""));

describe("jsonTree", () => {
	it("lays a minified file out, keeping numbers and strings as written", () => {
		const tree = jsonTree('{"a":1.0,"big":12345678901234567890,"s":"x\\u0041\\n","l":[true,null,{},[]]}');
		expect(shown(tree)).toEqual([
			"{",
			'  "a": 1.0,',
			'  "big": 12345678901234567890,',
			'  "s": "x\\u0041\\n",',
			'  "l": [',
			"    true,",
			"    null,",
			"    {},",
			"    []",
			"  ]",
			"}",
		]);
		expect(tree!.lines[0]).toMatchObject({ number: 1, end: 10, children: 4 });
		expect(tree!.lines[4]).toMatchObject({ number: 5, end: 9, children: 4 });
		expect(tree!.lines[1]!.tokens.map((t) => t.kind)).toEqual(["key", "punctuation", "number", "punctuation"]);
		expect(tree!.lines[1]!.end).toBeNull();
	});

	it("reads JSON Lines", () => {
		const tree = jsonTree('{"a":1}\n{"a":2}\n\n3\n');
		expect(shown(tree)).toEqual(["{", '  "a": 1', "}", "{", '  "a": 2', "}", "3"]);
		expect(tree!.lines[3]!.end).toBe(5);
	});

	it("gives null for what is not valid", () => {
		for (const source of [
			"",
			"  ",
			"{",
			"[1,]",
			"[1 2]",
			'{"a" 1}',
			"{a:1}",
			'{"a":1}}',
			"01",
			"1.",
			"NaN",
			'"unterminated',
			'"bad \\x"',
			'"line\nbreak"',
			"{} {}",
			"{\n}\n{}",
			"{}\n{\n}",
			"tru",
		]) {
			expect(jsonTree(source), JSON.stringify(source)).toBeNull();
		}
		expect(jsonTree(" ".repeat(MAX_DATA_SOURCE + 1))).toBeNull();
	});

	it("takes very deep nesting and cuts a very long file", () => {
		const depth = 40_000;
		const deep = jsonTree("[".repeat(depth) + "]".repeat(depth));
		expect(deep!.lines).toHaveLength(depth * 2 - 1);
		expect(deep!.lines[0]!.end).toBe(depth * 2 - 2);
		const long = jsonTree(`[${"1,".repeat(MAX_DATA_LINES + 50)}1]`);
		expect(long!.truncated).toBe(true);
		expect(long!.lines).toHaveLength(MAX_DATA_LINES);
		expect(long!.lines[0]).toMatchObject({ end: MAX_DATA_LINES - 1 });
		expect(long!.lines[0]!.children).toBeGreaterThan(0);
	});
});

describe("xmlTree", () => {
	it("lays a minified file out and keeps short text on its element's line", () => {
		const tree = xmlTree('<?xml version="1.0"?><a x="1 &amp; 2"><!-- note --><b>1.0</b><c/><d></d><e><![CDATA[<x>]]></e></a>');
		expect(shown(tree)).toEqual([
			'<?xml version="1.0"?>',
			'<a x="1 &amp; 2">',
			"  <!-- note -->",
			"  <b>1.0</b>",
			"  <c/>",
			"  <d></d>",
			"  <e>",
			"    <![CDATA[<x>]]>",
			"  </e>",
			"</a>",
		]);
		expect(tree!.lines[1]).toMatchObject({ end: 9, children: 5 });
		expect(tree!.lines[1]!.tokens.map((t) => t.kind)).toEqual([
			"tag",
			"punctuation",
			"attribute",
			"punctuation",
			"attribute-value",
			"tag",
		]);
	});

	it("shows a DOCTYPE and its entities as written, never replacing them", () => {
		const tree = xmlTree(
			'<!DOCTYPE a [ <!ENTITY big "aaaa"> <!ENTITY ext SYSTEM "file:///c:/secret"> ]>\n<a>&big;&ext;</a>',
		);
		expect(shown(tree)).toEqual([
			'<!DOCTYPE a [ <!ENTITY big "aaaa"> <!ENTITY ext SYSTEM "file:///c:/secret"> ]>',
			"<a>&big;&ext;</a>",
		]);
	});

	it("gives null for what is not well formed", () => {
		for (const source of [
			"",
			"text",
			"<a>",
			"<a></b>",
			"<a/><b/>",
			"<a x=1/>",
			'<a x="1" x="2"/>',
			'<a x="<"/>',
			"<a>fish & chips</a>",
			"<a><!-- </a>",
			"<!DOCTYPE a [ <a/>",
			"<1a/>",
			"<a></a>tail",
		]) {
			expect(xmlTree(source), JSON.stringify(source)).toBeNull();
		}
	});

	it("takes very deep nesting and cuts a very long file", () => {
		const depth = 40_000;
		expect(dataTree("<a>".repeat(depth) + "</a>".repeat(depth), "xml")!.lines).toHaveLength(depth * 2 - 1);
		const long = xmlTree(`<a>${"<b/>".repeat(MAX_DATA_LINES + 5)}</a>`);
		expect(long!.truncated).toBe(true);
		expect(long!.lines).toHaveLength(MAX_DATA_LINES);
	});
});
