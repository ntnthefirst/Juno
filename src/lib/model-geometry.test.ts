import { describe, expect, it } from "vitest";
import type { DrawingPreview, ModelMesh, ModelPreview } from "@shared/model-preview";
import { drawingSegments, edgeIndices, modelBatches } from "./model-geometry";

const mesh = (over: Partial<ModelMesh> = {}): ModelMesh => ({
	name: null,
	positions: new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0]),
	normals: null,
	indices: null,
	colors: null,
	baseColor: null,
	...over,
});

const model = (meshes: ModelMesh[]): ModelPreview => ({
	meshes,
	triangles: meshes.length,
	vertices: meshes.length * 3,
	bounds: { min: [0, 0, 0], max: [1, 1, 0] },
	unit: null,
	upAxis: "z",
	skipped: 0,
});

describe("a model for the graphics card", () => {
	it("hands a few parts over as they are, without a copy", () => {
		const part = mesh({ colors: new Float32Array([1, 0, 0, 0, 0.5, 0, 0, 0, 1]), baseColor: [0, 1, 0, 1] });
		const [batch] = modelBatches(model([part]));
		expect(batch!.positions).toBe(part.positions);
		expect([...batch!.colors!]).toEqual([255, 0, 0, 255, 0, 128, 0, 255, 0, 0, 255, 255]);
		expect(batch!.color).toEqual([0, 1, 0]);
	});

	it("puts many parts into one, each with its own colour and corners", () => {
		const parts = Array.from({ length: 40 }, (_, index) =>
			mesh({
				indices: index % 2 ? new Uint32Array([2, 1, 0]) : null,
				normals: index === 1 ? new Float32Array([0, 0, 1, 0, 0, 1, 0, 0, 1]) : null,
				baseColor: index === 1 ? [1, 0, 0, 1] : null,
			}),
		);
		const batches = modelBatches(model(parts));
		expect(batches).toHaveLength(1);
		const { positions, indices, normals, colors } = batches[0]!;
		expect(positions).toHaveLength(40 * 9);
		expect([...indices!.slice(0, 6)]).toEqual([0, 1, 2, 5, 4, 3]);
		expect([...normals!.slice(0, 12)]).toEqual([0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 1]);
		expect([...colors!.slice(8, 16)]).toEqual([0, 0, 0, 0, 255, 0, 0, 255]);
	});

	it("draws the three sides of each triangle", () => {
		expect([...edgeIndices(mesh())]).toEqual([0, 1, 1, 2, 2, 0]);
		expect([...edgeIndices(mesh({ indices: new Uint32Array([2, 0, 1]) }))]).toEqual([2, 0, 0, 1, 1, 2]);
	});
});

describe("a drawing for the graphics card", () => {
	it("is its lines one by one, a closed one back to its start", () => {
		const drawing: DrawingPreview = {
			layers: [
				{
					name: "0",
					points: new Float32Array([0, 0, 1, 0, 1, 1, 5, 5, 6, 6]),
					starts: new Uint32Array([0, 3, 5]),
					closed: new Uint8Array([1, 0]),
					texts: [],
				},
			],
			segments: 4,
			bounds: { min: [0, 0], max: [6, 6] },
			unit: null,
			skipped: 0,
			truncated: false,
		};
		expect([...drawingSegments(drawing)]).toEqual([0, 0, 1, 0, 1, 0, 1, 1, 1, 1, 0, 0, 5, 5, 6, 6]);
	});
});
