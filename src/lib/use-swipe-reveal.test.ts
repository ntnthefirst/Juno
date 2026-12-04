import { describe, expect, it } from "vitest";
import { actionShown, commitAt, restAfter } from "./use-swipe-reveal";

describe("restAfter", () => {
	const width = 400;
	const reveal = 172;

	it("closes a row that was barely moved", () => {
		expect(restAfter(0, 0, width, reveal)).toBe("closed");
		expect(restAfter(39, 0, width, reveal)).toBe("closed");
	});

	it("rests open once a first action shows", () => {
		expect(restAfter(40, 0, width, reveal)).toBe("open");
		expect(restAfter(200, 0, width, reveal)).toBe("open");
	});

	it("does the action well past the actions", () => {
		expect(commitAt(width, reveal)).toBe(248);
		expect(restAfter(248, 0, width, reveal)).toBe("commit");
		expect(restAfter(400, reveal, width, reveal)).toBe("commit");
	});

	it("still asks for a push past the actions on a narrow row", () => {
		expect(commitAt(300, reveal)).toBe(220);
		expect(restAfter(200, 0, 300, reveal)).toBe("open");
	});

	it("closes an open row that is pushed back a little, and keeps one that is not", () => {
		expect(restAfter(reveal - 10, reveal, width, reveal)).toBe("open");
		expect(restAfter(reveal * 0.5, reveal, width, reveal)).toBe("closed");
		expect(restAfter(0, reveal, width, reveal)).toBe("closed");
	});
});

describe("actionShown", () => {
	it("uncovers the action nearest the edge first", () => {
		// Three actions of 52px with 4px between them, the last 4px from the edge.
		expect(actionShown(30, 4, 52)).toBeCloseTo(0.5);
		expect(actionShown(30, 60, 52)).toBe(0);
		expect(actionShown(86, 60, 52)).toBeCloseTo(0.5);
		expect(actionShown(172, 116, 52)).toBe(1);
	});

	it("has nothing to show of an action with no width", () => {
		expect(actionShown(50, 0, 0)).toBe(0);
	});
});
