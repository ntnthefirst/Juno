import { describe, expect, it } from "vitest";
import type { DrawingPreview, ModelPreview } from "@shared/model-preview";
import { drawingNote, drawingSummary, formatMeasure, formatSize, modelNote, modelSummary } from "./model-measures";

const model = (over: Partial<ModelPreview> = {}): ModelPreview => ({
	meshes: [],
	triangles: 1248,
	vertices: 0,
	bounds: { min: [-42, -42, 0], max: [42, 42, 15] },
	unit: "millimeter",
	upAxis: "z",
	skipped: 0,
	...over,
});

const layer = { name: "0", points: new Float32Array(), starts: new Uint32Array([0]), closed: new Uint8Array(), texts: [] };
const drawing = (over: Partial<DrawingPreview> = {}): DrawingPreview => ({
	layers: [layer, layer, layer, layer, layer],
	segments: 214,
	bounds: { min: [0, 0], max: [7000, 4600] },
	unit: "millimeter",
	skipped: 0,
	truncated: false,
	...over,
});

describe("what a model's preview says", () => {
	it("gives its measures and triangles", () => {
		expect(modelSummary(model())).toBe("84 × 84 × 15 mm · 1.248 triangles");
		expect(modelSummary(model({ unit: null, triangles: 1 }))).toBe("84 × 84 × 15, no unit in the file · 1 triangle");
	});

	it("keeps the decimals that say something", () => {
		expect([7000.4, 120.46, 8.254, 84.00001, 0.012345, 0].map(formatMeasure)).toEqual(["7.000", "120,5", "8,25", "84", "0,0123", "0"]);
		expect(formatSize([0, 0], [2.5, 1], "meter")).toBe("2,5 × 1 m");
	});

	it("says what is not drawn, in the singular too", () => {
		expect(modelNote(model())).toBeNull();
		expect(modelNote(model({ skipped: 1 }))).toMatch(/^1 line, point or empty face in this model is not drawn\./);
		expect(modelNote(model({ skipped: 1200 }))).toMatch(/^1\.200 lines, points or empty faces/);
	});
});

describe("what a drawing's preview says", () => {
	it("gives its lines, layers and measures", () => {
		expect(drawingSummary(drawing())).toBe("214 lines on 5 layers · 7.000 × 4.600 mm");
		expect(drawingSummary(drawing({ segments: 1, layers: [layer], unit: null }))).toBe("1 line on 1 layer · 7.000 × 4.600, no unit in the file");
	});

	it("says what is left out and when it was cut", () => {
		expect(drawingNote(drawing())).toBeNull();
		expect(drawingNote(drawing({ skipped: 3 }))).toBe(
			"3 objects in this drawing are of a kind Juno does not draw. Open it in its app to see them.",
		);
		expect(drawingNote(drawing({ skipped: 1 }))).toMatch(/^1 object in this drawing is .* to see it\.$/);
		expect(drawingNote(drawing({ skipped: 2, truncated: true }))).toMatch(/^This is the first part of the drawing\. .* 2 objects/);
	});
});
