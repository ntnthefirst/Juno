import { describe, expect, it } from "vitest";
import { LIST_STYLE } from "../../shared/mail-list-style";
import { htmlToMarkdown, markdownToHtml } from "./mail-markdown";

describe("lists an agent writes", () => {
	it("carry the one inline style the composer writes on save", () => {
		const html = markdownToHtml("- een\n  - sub\n\n1. a\n2. b");
		const lists = html.match(/<(ul|ol)[^>]*>/g) ?? [];
		expect(lists).toHaveLength(3);
		for (const open of lists) expect(open).toContain(`style="${LIST_STYLE}"`);
	});

	it("read back as the same Markdown", () => {
		const once = htmlToMarkdown(markdownToHtml("- een\n- twee\n  - sub"));
		expect(once).toBe("- een\n- twee\n  - sub");
	});
});
