/** JSON, XML, 3D models and DXF drawings as previews, through the file worker. */
import { describe, expect, it } from "vitest";
import type { FilePreviewOptions, FilePreviewSource } from "../../shared/types";
import { freshDb } from "./file-fixtures";
import { preview as previewIn, previewForAgent as agentPreviewIn } from "./file-preview";
import { DRAWING_REFUSALS, MODEL_REFUSALS } from "./model-text";

const db = freshDb();
const preview = (source: FilePreviewSource, options?: FilePreviewOptions) => previewIn(source, db, options);
const previewForAgent = (source: FilePreviewSource) => agentPreviewIn(source, db);

function bytes(fileName: string, data: string): FilePreviewSource {
	return { kind: "bytes", fileName, data: new Uint8Array(Buffer.from(data)) };
}

const STL = "solid a\nfacet normal 0 0 1\nouter loop\nvertex 0 0 0\nvertex 10 0 0\nvertex 0 20.5 0\nendloop\nendfacet\nendsolid a\n";
const DXF = [
	["0", "SECTION"], ["2", "HEADER"], ["9", "$INSUNITS"], ["70", "4"], ["0", "ENDSEC"],
	["0", "SECTION"], ["2", "ENTITIES"],
	["0", "LINE"], ["8", "Muren"], ["10", "0"], ["20", "0"], ["11", "4000"], ["21", "0"],
	["0", "TEXT"], ["8", "Tekst"], ["10", "100"], ["20", "100"], ["40", "50"], ["1", "Keuken"],
	["0", "ENDSEC"], ["0", "EOF"],
].map((pair) => pair.join("\n")).join("\n");

describe("JSON and XML", () => {
	it("come whole, for the window to lay out", async () => {
		const long = JSON.stringify(Array.from({ length: 60_000 }, (_, index) => index));
		expect(await preview(bytes("prijzen.json", long))).toMatchObject({ kind: "data", format: "json", text: long });
		expect(await preview(bytes("ubl.xml", "<a><b>1</b></a>"))).toMatchObject({ kind: "data", format: "xml" });
	});

	it("are plain text for a tile", async () => {
		expect((await preview(bytes("goed.json", "{}"), { convert: false })).kind).toBe("text");
	});

	it("give an agent their text as it is written", async () => {
		expect(await previewForAgent(bytes("prijzen.json", '{"a":1.50}'))).toMatchObject({ kind: "text", text: '{"a":1.50}' });
	});
});

describe("a 3D model", () => {
	it("crosses from the worker as triangles, and as measures for an agent", async () => {
		const shown = await preview(bytes("beugel.stl", STL));
		expect(shown.kind).toBe("model");
		if (shown.kind !== "model") return;
		expect(shown.model.triangles).toBe(1);
		expect([...shown.model.meshes[0]!.positions]).toEqual([0, 0, 0, 10, 0, 0, 0, 20.5, 0]);

		const read = await previewForAgent(bytes("beugel.stl", STL));
		expect(read.kind).toBe("model");
		expect(read.text).toContain("10 x 20.5 x 0 (the file states no unit)");
		expect(read.text).toContain("Triangles: 1");
	});

	it("says why it cannot be drawn, and is not read for a tile", async () => {
		expect(await preview(bytes("leeg.stl", "solid x\nendsolid x\n"))).toMatchObject({ kind: "none", reason: MODEL_REFUSALS.empty });
		const outside = JSON.stringify({ asset: { version: "2.0" }, buffers: [{ uri: "vorm.bin", byteLength: 36 }], meshes: [] });
		expect((await preview(bytes("stoel.gltf", outside))).kind).toBe("none");
		expect((await preview(bytes("beugel.stl", STL), { convert: false })).kind).toBe("none");
	});
});

describe("a DXF drawing", () => {
	it("crosses as lines by layer, and as its words for an agent", async () => {
		const shown = await preview(bytes("plan.dxf", DXF));
		expect(shown.kind).toBe("drawing");
		if (shown.kind === "drawing") expect(shown.drawing.unit).toBe("millimeter");
		const read = await previewForAgent(bytes("plan.dxf", DXF));
		expect(read.text).toContain("Layers: Muren, Tekst");
		expect(read.text).toContain("Keuken");
	});

	it("says when it is a binary one", async () => {
		expect(await preview(bytes("plan.dxf", "AutoCAD Binary DXF\r\n\x1a\0"))).toMatchObject({ kind: "none", reason: DRAWING_REFUSALS.binary });
	});
});
