/** What an agent is shown of a 3D model and of a DXF drawing. */
import { describe, expect, it } from "vitest";
import type { DrawingPreview, ModelMesh, ModelPreview } from "../../shared/model-preview";
import { drawingSvg, escapeXml } from "./drawing-svg";
import { drawModel, type ModelPixels } from "./model-picture";

const mesh = (positions: number[], over: Partial<ModelMesh> = {}): ModelMesh => ({
	name: null,
	positions: new Float32Array(positions),
	normals: null,
	indices: null,
	colors: null,
	baseColor: null,
	...over,
});

/** A square of side 10 lying at `z`. */
const square = (z: number, over: Partial<ModelMesh> = {}) =>
	mesh([0, 0, z, 10, 0, z, 10, 10, z, 0, 10, z], { indices: new Uint32Array([0, 1, 2, 0, 2, 3]), ...over });

const model = (meshes: ModelMesh[], top = 0): ModelPreview => ({
	meshes,
	triangles: 2,
	vertices: 4,
	bounds: { min: [0, 0, 0], max: [10, 10, top] },
	unit: null,
	upAxis: "z",
	skipped: 0,
});

const middle = ({ width, height, rgba }: ModelPixels) => [...rgba.slice((Math.floor(height / 2) * width + Math.floor(width / 2)) * 4).slice(0, 4)];

describe("a model as a picture", () => {
	it("is lit on white, within the size asked for", () => {
		const picture = drawModel(model([square(0)]), 200);
		expect(Math.max(picture.width, picture.height)).toBe(200);
		expect(picture.rgba).toHaveLength(picture.width * picture.height * 4);
		expect([...picture.rgba.slice(0, 4)]).toEqual([255, 255, 255, 255]);
		// Looked down on, so nearly the lightest grey, with no gap where the two triangles meet.
		expect(middle(picture)[0]).toBeGreaterThan(190);
		expect(middle(picture)[0]).toBeLessThan(205);
	});

	it("shows what is in front, whatever the order in the file, and both sides of a face", () => {
		const red = square(1, { baseColor: [1, 0, 0, 1] });
		const blue = square(0, { baseColor: [0, 0, 1, 1], indices: new Uint32Array([0, 2, 1, 0, 3, 2]) });
		for (const meshes of [[red, blue], [blue, red]]) {
			const [r, , b] = middle(drawModel(model(meshes, 1), 120));
			expect(r).toBeGreaterThan(200);
			expect(b).toBe(0);
		}
		expect(middle(drawModel(model([blue]), 120))[2]).toBeGreaterThan(200);
	});

	it("does not trip over a model with no size", () => {
		expect(drawModel(model([mesh([1, 1, 1, 1, 1, 1, 1, 1, 1])]), 64).width).toBeGreaterThan(0);
	});
});

const drawing = (over: Partial<DrawingPreview["layers"][number]> = {}): DrawingPreview => ({
	layers: [
		{
			name: "0",
			points: new Float32Array([0, 0, 100, 0, 100, 50, 0, 0, 0.001, 0]),
			starts: new Uint32Array([0, 3, 5]),
			closed: new Uint8Array([1, 0]),
			texts: [],
			...over,
		},
	],
	segments: 4,
	bounds: { min: [0, 0], max: [100, 50] },
	unit: null,
	skipped: 0,
	truncated: false,
});

describe("a drawing as an SVG", () => {
	it("draws its lines with Y up, and leaves out one too short to see", () => {
		const svg = drawingSvg(drawing());
		expect(svg).toMatch(/^<svg xmlns="http:\/\/www\.w3\.org\/2000\/svg" width="1568" height="\d+" viewBox="0 0 3136 1664">/);
		expect(svg).toContain('<path d="M96 1568L3040 1568L3040 96Z"/>');
		expect(svg.match(/M/g)).toHaveLength(1);
	});

	it("escapes the words and keeps their lines, turn and side", () => {
		const text = { x: 50, y: 25, height: 5, rotation: 90, align: "center" as const, text: "<script>&\u0000\n\"b\"" };
		const svg = drawingSvg(drawing({ texts: [text, { ...text, height: 0.01, text: "tiny" }] }));
		expect(svg).toContain('rotate(-90)" y="0"');
		expect(svg).toContain('text-anchor="middle">&lt;script&gt;&amp;</text>');
		expect(svg).toContain("&quot;b&quot;");
		expect(svg).not.toContain("<script");
		expect(svg).not.toContain("tiny");
		expect(escapeXml("a\u0008\ud800b")).toBe("ab");
	});

	it("stays bounded at the most lines a drawing may have", () => {
		const count = 500_000;
		const points = new Float32Array(count * 4);
		for (let i = 0; i < points.length; i += 1) points[i] = ((i * 7919) % 100_003) / 1000.03;
		const svg = drawingSvg(
			drawing({ points, starts: Uint32Array.from({ length: count + 1 }, (_, i) => i * 2), closed: new Uint8Array(count) }),
		);
		expect(svg.length).toBeLessThan(12_000_000);
	});
});
