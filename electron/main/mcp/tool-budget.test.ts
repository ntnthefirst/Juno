/**
 * What the tool list costs (decision 86).
 *
 * A client reads every tool's name, description and schema when it connects,
 * before it has been asked anything, and pays for all of it on every
 * conversation. Nothing else notices when a description grows by a paragraph
 * or a schema repeats itself, so the size has a ceiling here. Raising it is
 * allowed; it is a choice, and this is where it is made.
 */
import { describe, expect, it, vi } from "vitest";

// Listing tools reads no lock state, but the host imports the module that keeps it.
vi.mock("../services/lock", () => ({ isLocked: () => false }));

const { listTools } = await import("./host");
const { contentOf, toolsAsListed } = await import("./http-server");

/** The list as 1.4.3 sent it, with 249 tools. Eleven tools later it has to be smaller still. */
const BYTES_IN_1_4_3 = 212_043;

/** About one percent over what the list weighs now, so a new tool fits and a careless paragraph does not. */
const BUDGET = 208_000;

function bytes(value: unknown): number {
	return Buffer.byteLength(JSON.stringify(value));
}

describe("the size of the tool list", () => {
	const tools = toolsAsListed(listTools());

	it("stays under its budget, and under what it was before the tools were added", () => {
		const size = bytes({ tools });
		expect(size).toBeLessThan(BYTES_IN_1_4_3);
		expect(size, `The tool list is ${size} bytes. Shorten a description, or raise BUDGET on purpose.`).toBeLessThanOrEqual(BUDGET);
	});

	it("has no tool that is a page of text by itself", () => {
		const heavy = tools.map((tool) => [tool.name, bytes(tool)] as const).filter(([, size]) => size > 5_500);
		expect(heavy).toEqual([]);
	});

	it("says the approval sentence in one clause", () => {
		const waiting = tools.filter((tool) => tool.description.includes("Requires approval"));
		expect(waiting.length).toBeGreaterThan(100);
		for (const tool of waiting) {
			const sentence = tool.description.slice(tool.description.lastIndexOf("Requires approval"));
			expect(sentence.length, tool.name).toBeLessThan(90);
		}
	});

	it("leaves the default hint unsaid on a write and says it on a read", () => {
		for (const tool of tools) {
			if (tool.annotations.readOnlyHint) expect(tool.annotations, tool.name).toMatchObject({ destructiveHint: false });
			else expect("destructiveHint" in tool.annotations, tool.name).toBe(false);
		}
	});
});

describe("the size of a result", () => {
	it("is its JSON once, with no indentation, less than half of what it was", () => {
		const rows = Array.from({ length: 5 }, (_, index) => ({
			id: `0190a000-0000-7000-8000-00000000000${index}`,
			name: `Client ${index} bvba`,
			status: null,
			city: "Gent",
			email: `info${index}@example.be`,
			projectCount: 2,
			openProjectCount: 1,
			lastActivityAt: "2026-11-30T09:00:00.000Z",
		}));
		const now = bytes({ content: contentOf(rows) });
		// What 1.4.3 sent for the same rows: indented text, and the rows again as structuredContent.
		const before = bytes({
			content: [{ type: "text", text: JSON.stringify(rows, null, "\t") }],
			structuredContent: { items: rows },
		});
		expect(now).toBeLessThan(before / 2);
		expect(contentOf(rows)).toEqual([{ type: "text", text: JSON.stringify(rows) }]);
	});
});
