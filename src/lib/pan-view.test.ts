import { describe, expect, it } from "vitest";
import { arrowOf, clampPan, drawingFit, modelFit, NO_PAN, panAfterZoom, turned } from "./pan-view";

const view = { width: 1000, height: 500 };

describe("where a model or a drawing stands", () => {
	it("fits the box around a model in the shorter side, however it is turned", () => {
		expect(modelFit(100, view)).toBeCloseTo(4.85);
	});

	it("fits a drawing by whichever side is tight, with room around it", () => {
		expect(drawingFit(7000, 100, view)).toBeCloseTo(880 / 7000);
		expect(drawingFit(100, 380, view)).toBeCloseTo(1);
		expect(drawingFit(880, 0, view)).toBeCloseTo(1);
		expect(drawingFit(0, 0, view)).toBe(1);
	});

	it("keeps what is under the pointer there through a zoom", () => {
		const pan = { x: 30, y: -10 };
		const at = { x: 200, y: 100 };
		const next = panAfterZoom(pan, at, 2);
		// A point of the drawing, seen from its middle: before and after, times the zoom.
		expect((at.x - next.x) / 2).toBeCloseTo(at.x - pan.x);
		expect((at.y - next.y) / 2).toBeCloseTo(at.y - pan.y);
		expect(panAfterZoom(pan, NO_PAN, 3)).toEqual({ x: 90, y: -30 });
	});

	it("does not let it be pushed out of sight", () => {
		expect(clampPan({ x: 5000, y: -5000 }, 2000, 800, view)).toEqual({ x: 1000, y: -400 });
		expect(clampPan({ x: 5000, y: 20 }, 10, 10, view)).toEqual({ x: 250, y: 20 });
	});

	it("turns all the way around and stops straight above", () => {
		expect(turned({ yaw: 6, pitch: 1.5 }, 1, 1)).toEqual({ yaw: 7 % (Math.PI * 2), pitch: Math.PI / 2 });
		expect(turned({ yaw: 0, pitch: 0 }, 0, -9).pitch).toBe(-Math.PI / 2);
	});

	it("knows the arrow keys", () => {
		expect(arrowOf("ArrowLeft")).toEqual({ x: -1, y: 0 });
		expect(arrowOf("ArrowDown")).toEqual({ x: 0, y: 1 });
		expect(arrowOf("a")).toBeNull();
	});
});
