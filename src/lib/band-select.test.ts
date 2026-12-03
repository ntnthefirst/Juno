import { describe, expect, it } from "vitest";
import { bandBox, bandHits, bandSelection, boxesTouch, edgeScroll } from "./band-select";

const row = (id: string, top: number) => ({ id, box: { left: 0, right: 300, top, bottom: top + 36 } });
const rows = [row("a", 0), row("b", 36), row("c", 72), row("d", 108)];

describe("the rectangle", () => {
	it("is the same whichever corner the drag began in", () => {
		expect(bandBox({ x: 200, y: 90 }, { x: 40, y: 10 })).toEqual({ left: 40, top: 10, right: 200, bottom: 90 });
		expect(bandBox({ x: 40, y: 10 }, { x: 200, y: 90 })).toEqual({ left: 40, top: 10, right: 200, bottom: 90 });
	});

	it("touches a row it overlaps and not one it only meets at an edge", () => {
		const band = { left: 10, top: 36, right: 50, bottom: 72 };
		expect(boxesTouch(band, rows[1]!.box)).toBe(true);
		expect(boxesTouch(band, rows[0]!.box)).toBe(false);
		expect(boxesTouch(band, rows[2]!.box)).toBe(false);
	});

	it("takes every row it crosses, in the order of the list", () => {
		expect(bandHits(bandBox({ x: 20, y: 100 }, { x: 60, y: 40 }), rows)).toEqual(["b", "c"]);
		expect(bandHits(bandBox({ x: 400, y: 0 }, { x: 500, y: 200 }), rows)).toEqual([]);
	});
});

describe("what a rectangle selects", () => {
	const ordered = ["a", "b", "c", "d"];

	it("is the rows it touches when nothing was held", () => {
		expect(bandSelection([], ["b", "c"], ordered)).toEqual({ selected: ["b", "c"], anchor: "b", focus: "c" });
	});

	it("adds to what was held, in the order of the list, without doubling a row", () => {
		expect(bandSelection(["d", "b"], ["b", "c"], ordered).selected).toEqual(["b", "c", "d"]);
	});

	it("gives back what was held when the rectangle leaves every row", () => {
		expect(bandSelection(["d"], [], ordered)).toEqual({ selected: ["d"], anchor: "d", focus: "d" });
		expect(bandSelection([], [], ordered)).toEqual({ selected: [], anchor: null, focus: null });
	});

	it("keeps a held row the list no longer draws", () => {
		expect(bandSelection(["gone"], ["a"], ordered).selected).toEqual(["gone", "a"]);
	});
});

describe("scrolling at the edge", () => {
	it("leaves the list alone in the middle", () => {
		expect(edgeScroll(300, 100, 600)).toBe(0);
	});

	it("scrolls faster the further into the edge the pointer is, and no faster past it", () => {
		const near = edgeScroll(590, 100, 600);
		const at = edgeScroll(600, 100, 600);
		expect(near).toBeGreaterThan(0);
		expect(at).toBeGreaterThan(near);
		expect(edgeScroll(900, 100, 600)).toBe(at);
		expect(edgeScroll(100, 100, 600)).toBe(-at);
	});
});
