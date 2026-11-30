import { describe, expect, it } from "vitest";
import { escapeHtml, placeholdersIn } from "./template-render";

describe("escapeHtml", () => {
	it("escapes every character that matters", () => {
		expect(escapeHtml(`<a href="x">Tom & 'Co'</a>`)).toBe("&lt;a href=&quot;x&quot;&gt;Tom &amp; &#39;Co&#39;&lt;/a&gt;");
	});
});

describe("placeholdersIn", () => {
	it("lists every path a template refers to", () => {
		expect(
			placeholdersIn("{{ client.name }} {{#if client.vatNumber}}{{ client.vatNumber }}{{/if}}"),
		).toEqual(["client.name", "client.vatNumber"]);
	});
});
