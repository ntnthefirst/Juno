import { describe, expect, it } from "vitest";
import { LIST_MARKERS, markerOf } from "./list-marker";

describe("markerOf", () => {
	it("reads back every marker the menu writes", () => {
		for (const marker of LIST_MARKERS) expect(markerOf(marker.ordered, marker.type)).toBe(marker.id);
	});

	it("takes the browser's own markers as a dot and as numbers", () => {
		expect(markerOf(false, "disc")).toBe("dot");
		expect(markerOf(false, "circle")).toBe("dot");
		expect(markerOf(true, "decimal")).toBe("numbers");
		expect(markerOf(true, "lower-latin")).toBe("letters");
	});

	it("reads a quoted marker in single quotes", () => {
		expect(markerOf(false, "'- '")).toBe("dash");
	});

	it("names nothing for a marker the menu does not offer", () => {
		expect(markerOf(true, "upper-roman")).toBeNull();
		expect(markerOf(false, '"> "')).toBeNull();
		// A dash left on a list that was turned into a numbered one is not numbers.
		expect(markerOf(true, '"- "')).toBeNull();
	});
});
