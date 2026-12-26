import { describe, expect, it } from "vitest";
import { drawingBuffers, type DrawingPreview } from "../../shared/model-preview";
import { MAX_PLACED_ENTITIES, MAX_SEGMENTS, readDxf } from "./dxf-read";

type Pair = [number, string | number];

const text = (value: string) => new TextEncoder().encode(value);
const pairs = (list: Pair[]) => list.map(([code, value]) => `${code}\r\n${value}\r\n`).join("");
const section = (name: string, body: string) => `${pairs([[0, "SECTION"], [2, name]])}${body}${pairs([[0, "ENDSEC"]])}`;
const entity = (type: string, ...rest: Pair[]) => pairs([[0, type], ...rest]);
const block = (name: string, body: string, base: [number, number] = [0, 0]) =>
	`${entity("BLOCK", [2, name], [10, base[0]], [20, base[1]])}${body}${entity("ENDBLK")}`;

function dxf(entities: string, blocks = "", header = ""): Uint8Array {
	return text(
		`${header ? section("HEADER", header) : ""}${blocks ? section("BLOCKS", blocks) : ""}${section("ENTITIES", entities)}${pairs([[0, "EOF"]])}`,
	);
}

function read(bytes: Uint8Array): DrawingPreview {
	const result = readDxf(bytes);
	if (!result.ok) throw new Error(`refused: ${result.reason}`);
	return result.drawing;
}

const points = (drawing: DrawingPreview, layer = 0) => [...drawing.layers[layer]!.points].map((v) => Math.round(v * 1000) / 1000 + 0);
const line = (x1: number, y1: number, x2: number, y2: number, layer = "0") =>
	entity("LINE", [8, layer], [10, x1], [20, y1], [11, x2], [21, y2]);

describe("readDxf", () => {
	it("reads lines by layer with bounds and the stated unit", () => {
		const drawing = read(dxf(line(0, 0, 4, 3, "a") + line(1, -1, 2, 2, "b"), "", pairs([[9, "$INSUNITS"], [70, 4]])));
		expect(drawing.layers.map((layer) => layer.name)).toEqual(["a", "b"]);
		expect(drawing.unit).toBe("millimeter");
		expect(drawing.segments).toBe(2);
		expect(drawing.bounds).toEqual({ min: [0, -1], max: [4, 3] });
		expect([...drawing.layers[0]!.starts]).toEqual([0, 2]);
		expect(drawingBuffers(drawing)).toHaveLength(6);
		expect(drawing.truncated).toBe(false);
		expect(structuredClone(drawing).layers[0]!.points).toEqual(drawing.layers[0]!.points);
	});

	it("bends bulges the right way, in both polyline forms", () => {
		const light = read(dxf(entity("LWPOLYLINE", [90, 2], [70, 0], [10, 0], [20, 0], [42, 1], [10, 2], [20, 0])));
		// A half circle counter-clockwise from left to right passes below.
		expect(light.bounds.min[1]).toBeCloseTo(-1);
		expect(light.bounds.max[1]).toBeCloseTo(0);
		const old = read(
			dxf(
				entity("POLYLINE", [70, 1]) +
					entity("VERTEX", [10, 0], [20, 0], [42, -1]) +
					entity("VERTEX", [10, 2], [20, 0]) +
					entity("SEQEND"),
			),
		);
		expect(old.bounds.max[1]).toBeCloseTo(1);
		expect([...old.layers[0]!.closed]).toEqual([1]);
	});

	it("samples circles, arcs, ellipses and splines", () => {
		const circle = read(dxf(entity("CIRCLE", [10, 5], [20, 5], [40, 2])));
		expect(circle.bounds).toEqual({ min: [3, 3], max: [7, 7] });
		const arc = read(dxf(entity("ARC", [10, 0], [20, 0], [40, 1], [50, 270], [51, 90])));
		expect(arc.bounds.min[0]).toBeCloseTo(0);
		expect(arc.bounds.max[0]).toBeCloseTo(1);
		const ellipse = read(dxf(entity("ELLIPSE", [10, 0], [20, 0], [11, 4], [21, 0], [40, 0.5], [41, 0], [42, 6.283185307179586])));
		expect(ellipse.bounds.max).toEqual([4, 2]);
		const spline = read(
			dxf(
				entity(
					"SPLINE",
					[71, 2],
					[40, 0], [40, 0], [40, 0], [40, 1], [40, 1], [40, 1],
					[10, 0], [20, 0], [10, 1], [20, 2], [10, 2], [20, 0],
				),
			),
		);
		expect(spline.bounds.max).toEqual([2, 1]);
		expect(points(spline).slice(-2)).toEqual([2, 0]);
		const fitted = read(dxf(entity("SPLINE", [71, 3], [11, 0], [21, 0], [11, 3], [21, 4])));
		expect(points(fitted)).toEqual([0, 0, 3, 4]);
	});

	it("places blocks with scale, turn, base point, repeats and nesting", () => {
		const blocks = block("unit", line(1, 1, 2, 1), [1, 1]) + block("outer", entity("INSERT", [8, "0"], [2, "unit"], [10, 1], [20, 0]));
		const drawing = read(dxf(entity("INSERT", [8, "walls"], [2, "outer"], [10, 10], [20, 0], [41, 2], [42, 2], [50, 90]), blocks));
		expect(drawing.layers[0]!.name).toBe("walls");
		expect(points(drawing)).toEqual([10, 2, 10, 4]);
		const repeated = read(dxf(entity("INSERT", [2, "unit"], [10, 0], [20, 0], [70, 3], [71, 2], [44, 5], [45, 7]), blocks));
		expect(repeated.segments).toBe(6);
		expect(repeated.bounds.max).toEqual([11, 7]);
	});

	it("mirrors an entity drawn facing down", () => {
		const drawing = read(dxf(entity("CIRCLE", [10, 5], [20, 0], [40, 1], [210, 0], [220, 0], [230, -1])));
		expect(drawing.bounds.min[0]).toBeCloseTo(-6);
		expect(drawing.bounds.max[0]).toBeCloseTo(-4);
	});

	it("reads text and multi-line text, and draws a dimension through its block", () => {
		const drawing = read(
			dxf(
				entity("TEXT", [10, 1], [20, 2], [40, 3], [50, 45], [1, "45%%d"]) +
					entity("MTEXT", [10, 0], [20, 0], [40, 1], [3, "{\\fArial|b0;Caf"], [1, "é}\\Pnext \\S1^2;"]) +
					entity("DIMENSION", [2, "*D1"]),
				block("*D1", line(0, 0, 9, 0)),
			),
		);
		const texts = drawing.layers[0]!.texts;
		expect(texts[0]).toEqual({ x: 1, y: 2, height: 3, rotation: 45, text: "45°" });
		expect(texts[1]!.text).toBe("Café\nnext 1/2");
		expect(drawing.segments).toBe(1);
	});

	it("puts a text where its justification says", () => {
		const drawing = read(
			dxf(
				entity("TEXT", [10, 0], [20, 0], [11, 5], [21, 5], [40, 2], [72, 1], [73, 2], [1, "midden"]) +
					entity("TEXT", [10, 0], [20, 0], [11, 5], [21, 0], [40, 2], [72, 5], [1, "passend"]) +
					entity("MTEXT", [10, 0], [20, 10], [40, 3], [71, 3], [1, "a\\Pb"]) +
					entity("MTEXT", [10, 0], [20, 10], [40, 3], [71, 8], [1, "a\\Pb"]),
			),
		);
		const texts = drawing.layers[0]!.texts;
		expect(texts[0]).toMatchObject({ x: 5, y: 4, align: "center" });
		expect(texts[1]).toEqual({ x: 0, y: 0, height: 2, rotation: 0, text: "passend" });
		expect(texts[2]).toMatchObject({ x: 0, y: 7, align: "right" });
		// Two lines standing on the point: the first is a line spacing above the second.
		expect(texts[3]).toMatchObject({ y: 15, align: "center" });
	});

	it("counts what it does not draw and leaves paper space out", () => {
		const drawing = read(
			dxf(
				line(0, 0, 1, 0) +
					entity("HATCH", [8, "0"]) +
					entity("POINT", [10, 1], [20, 1]) +
					entity("INSERT", [2, "missing"]) +
					line(0, 0, 100, 100).replace("8\r\n0\r\n", "8\r\n0\r\n67\r\n1\r\n"),
			),
		);
		expect(drawing.skipped).toBe(3);
		expect(drawing.segments).toBe(1);
	});

	it("never places a block inside itself", () => {
		const blocks =
			block("a", line(0, 0, 1, 0) + entity("INSERT", [2, "b"])) + block("b", entity("INSERT", [2, "a"]));
		const drawing = read(dxf(entity("INSERT", [2, "a"]), blocks));
		expect(drawing.segments).toBe(1);
		expect(drawing.skipped).toBe(1);
	});

	it("stops blocks that multiply, and a repeat of billions", () => {
		let blocks = block("b0", line(0, 0, 1, 0));
		for (let i = 1; i <= 10; i += 1) {
			blocks += block(`b${i}`, entity("INSERT", [2, `b${i - 1}`]).repeat(10));
		}
		const bomb = read(dxf(entity("INSERT", [2, "b10"]), blocks));
		expect(bomb.truncated).toBe(true);
		expect(bomb.segments).toBeLessThanOrEqual(Math.min(MAX_SEGMENTS, MAX_PLACED_ENTITIES));
		const empty = readDxf(dxf(entity("INSERT", [2, "e"], [70, 2_000_000_000], [71, 2_000_000_000]), block("e", "")));
		expect(empty).toEqual({ ok: false, reason: "empty" });
	});

	it("leaves out numbers that are not finite", () => {
		const drawing = read(
			dxf(
				line(0, 0, 1, 0) +
					line(0, 0, 1e300, 0) +
					entity("LINE", [10, "nan"], [20, 0], [11, 1], [21, 1]) +
					entity("CIRCLE", [10, 0], [20, 0], [40, "inf"]),
			),
		);
		expect(drawing.segments).toBe(1);
		expect(drawing.skipped).toBe(3);
		expect(drawing.bounds.max).toEqual([1, 0]);
	});

	it("refuses binary, empty and noise, and marks a cut file", () => {
		expect(readDxf(new Uint8Array(0))).toEqual({ ok: false, reason: "unreadable" });
		expect(readDxf(text("AutoCAD Binary DXF\r\n\u001a\0"))).toEqual({ ok: false, reason: "binary" });
		expect(readDxf(text("hello\nworld\n"))).toEqual({ ok: false, reason: "unreadable" });
		expect(readDxf(dxf(""))).toEqual({ ok: false, reason: "empty" });
		const whole = new TextDecoder().decode(dxf(line(0, 0, 1, 0) + line(0, 0, 2, 0)));
		const cut = read(text(whole.slice(0, whole.indexOf("ENDSEC") - 8)));
		expect(cut.truncated).toBe(true);
		expect(readDxf(text(whole.slice(0, 30)))).toEqual({ ok: false, reason: "unreadable" });
	});
});
