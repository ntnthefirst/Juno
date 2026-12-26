import { describe, expect, it } from "vitest";
import { edgePath, layoutConversation } from "./conversation-graph";

const node = (id: string, inReplyTo: string | null = null) => ({ id, messageId: `<${id}>`, inReplyTo });

describe("layoutConversation", () => {
	it("keeps a plain back and forth on one line", () => {
		const graph = layoutConversation([node("a"), node("b", "<a>"), node("c", "<b>")]);
		expect(graph.lanes).toBe(1);
		expect(graph.rows.map((row) => [row.lane, row.parent])).toEqual([
			[0, null],
			[0, 0],
			[0, 1],
		]);
	});

	it("opens a branch for a second answer to the same message", () => {
		const graph = layoutConversation([node("a"), node("b", "<a>"), node("c", "<a>"), node("d", "<b>")]);
		expect(graph.lanes).toBe(2);
		expect(graph.rows.map((row) => row.lane)).toEqual([0, 0, 1, 0]);
		expect(graph.rows[2]!.parent).toBe(0);
		expect(graph.rows[3]!.parent).toBe(1);
	});

	it("carries on along a branch", () => {
		const graph = layoutConversation([node("a"), node("b", "<a>"), node("c", "<a>"), node("d", "<c>")]);
		expect(graph.rows.map((row) => row.lane)).toEqual([0, 0, 1, 1]);
	});

	it("hangs a message with an unknown parent from the one before it", () => {
		const graph = layoutConversation([node("a"), { id: "b", messageId: null, inReplyTo: "<elsewhere>" }]);
		expect(graph.rows[1]).toMatchObject({ lane: 0, parent: 0 });
	});
});

describe("edgePath", () => {
	it("is a straight line within a lane", () => {
		expect(edgePath({ x: 16, y: 190 }, { x: 16, y: 46 }, 60)).toBe("M 16 190 V 46");
	});

	it("leaves the parent at once and runs up its own lane to a newer message above it", () => {
		expect(edgePath({ x: 16, y: 190 }, { x: 34, y: 46 }, 60)).toBe("M 16 190 C 16 160, 34 160, 34 130 V 46");
	});

	it("does the same downwards", () => {
		expect(edgePath({ x: 16, y: 46 }, { x: 34, y: 190 }, 60)).toBe("M 16 46 C 16 76, 34 76, 34 106 V 190");
	});

	it("never bends past the child", () => {
		expect(edgePath({ x: 16, y: 100 }, { x: 34, y: 60 }, 60)).toBe("M 16 100 C 16 80, 34 80, 34 60");
	});
});
