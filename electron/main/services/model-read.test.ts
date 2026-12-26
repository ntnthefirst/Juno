import JSZip from "jszip";
import { describe, expect, it } from "vitest";
import type { ModelFormat, ModelPreview, ModelRefusal } from "../../shared/model-preview";
import { modelBuffers } from "../../shared/model-preview";
import { readModel } from "./model-read";

const text = (value: string) => new TextEncoder().encode(value);

async function read(bytes: Uint8Array, format: ModelFormat): Promise<ModelPreview> {
	const result = await readModel(bytes, format);
	if (!result.ok) throw new Error(`refused: ${result.reason}`);
	return result.model;
}

async function refusal(bytes: Uint8Array, format: ModelFormat): Promise<ModelRefusal | "read"> {
	const result = await readModel(bytes, format);
	return result.ok ? "read" : result.reason;
}

function binaryStl(triangles: number[][], declared = triangles.length): Uint8Array {
	const bytes = new Uint8Array(84 + triangles.length * 50);
	const view = new DataView(bytes.buffer);
	view.setUint32(80, declared, true);
	triangles.forEach((triangle, t) => triangle.forEach((value, i) => view.setFloat32(84 + t * 50 + 12 + i * 4, value, true)));
	return bytes;
}

const ONE = [0, 0, 0, 1, 0, 0, 0, 2, 0];

const asciiStl = `solid a
 facet normal 0 0 1
  outer loop
   vertex 0 0 0
   vertex 1 0 0
   vertex 0 2 0
  endloop
 endfacet
endsolid a
`;

describe("every format", () => {
	for (const format of ["stl", "obj", "ply", "3mf", "gltf", "glb"] as const) {
		it(`refuses empty input and noise as ${format}`, async () => {
			expect(await refusal(new Uint8Array(0), format)).toBe("unreadable");
			const noise = new Uint8Array(200).map((_, i) => (i * 97 + 13) & 0xff);
			expect(["unreadable", "empty"]).toContain(await refusal(noise, format));
		});
	}
});

describe("STL", () => {
	it("reads binary with bounds and no unit", async () => {
		const model = await read(binaryStl([ONE]), "stl");
		expect(model.triangles).toBe(1);
		expect(model.vertices).toBe(3);
		expect(model.bounds).toEqual({ min: [0, 0, 0], max: [1, 2, 0] });
		expect(model.unit).toBeNull();
		expect(model.upAxis).toBe("z");
		expect(modelBuffers(model)).toHaveLength(1);
		expect(structuredClone(model).meshes[0]!.positions).toEqual(model.meshes[0]!.positions);
	});

	it("reads ASCII", async () => {
		expect((await read(text(asciiStl), "stl")).bounds.max).toEqual([1, 2, 0]);
	});

	it("refuses cut files, lying headers and positions that are not numbers", async () => {
		expect(await refusal(binaryStl([ONE, ONE]).slice(0, 120), "stl")).toBe("unreadable");
		expect(await refusal(binaryStl([ONE], 4_000_000_000), "stl")).toBe("unreadable");
		expect(await refusal(text(asciiStl.slice(0, 80)), "stl")).toBe("unreadable");
		expect(await refusal(binaryStl([[NaN, 0, 0, 1, 0, 0, 0, 1, 0]]), "stl")).toBe("unreadable");
		expect(await refusal(text(asciiStl.replace("1 0 0", "inf 0 0")), "stl")).toBe("unreadable");
		expect(await refusal(text("solid a\nendsolid a\n"), "stl")).toBe("empty");
		expect(await refusal(binaryStl([]), "stl")).toBe("empty");
	});
});

describe("OBJ", () => {
	const square = "mtllib a.mtl\nv 0 0 0\nv 1 0 0\nv 1 1 0\nv 0 1 0\n";

	it("cuts larger faces into triangles and counts negative indices from the end", async () => {
		const model = await read(text(`${square}vn 0 0 1\nf 1/1/1 2//1 3 4\nf -4 -3 -2\nl 1 2\n`), "obj");
		expect(model.triangles).toBe(3);
		expect([...model.meshes[0]!.indices!]).toEqual([0, 1, 2, 0, 2, 3, 0, 1, 2]);
		expect(model.skipped).toBe(1);
		expect(model.upAxis).toBe("y");
	});

	it("reads vertex colours", async () => {
		const model = await read(text("v 0 0 0 1 0 0\nv 1 0 0 0 1 0\nv 0 1 0 0 0 1\nf 1 2 3\n"), "obj");
		expect([...model.meshes[0]!.colors!]).toEqual([1, 0, 0, 0, 1, 0, 0, 0, 1]);
	});

	it("refuses an index that points at nothing, and says when there are no faces", async () => {
		expect(await refusal(text(`${square}f 1 2 9\n`), "obj")).toBe("unreadable");
		expect(await refusal(text(`${square}f 0 1 2\n`), "obj")).toBe("unreadable");
		expect(await refusal(text(`${square}f -9 1 2\n`), "obj")).toBe("unreadable");
		expect(await refusal(text("v 0 0\nf 1 1 1\n"), "obj")).toBe("unreadable");
		expect(await refusal(text(square), "obj")).toBe("empty");
	});
});

function plyHeader(format: string, vertices: number, faces: number): string {
	return [
		"ply",
		`format ${format} 1.0`,
		"comment x",
		`element vertex ${vertices}`,
		"property float x",
		"property float y",
		"property float z",
		"property uchar red",
		"property uchar green",
		"property uchar blue",
		`element face ${faces}`,
		"property list uchar int vertex_indices",
		"end_header",
		"",
	].join("\n");
}

function binaryPly(little: boolean): Uint8Array {
	const header = text(plyHeader(little ? "binary_little_endian" : "binary_big_endian", 3, 1));
	const body = new DataView(new ArrayBuffer(3 * 15 + 13));
	[[0, 0, 0], [1, 0, 0], [0, 1, 0]].forEach((vertex, i) => {
		vertex.forEach((value, c) => body.setFloat32(i * 15 + c * 4, value, little));
		body.setUint8(i * 15 + 12, 255);
	});
	body.setUint8(45, 3);
	[0, 1, 2].forEach((index, i) => body.setInt32(46 + i * 4, index, little));
	return new Uint8Array([...header, ...new Uint8Array(body.buffer)]);
}

describe("PLY", () => {
	const ascii = `${plyHeader("ascii", 3, 1)}0 0 0 255 0 0\n1 0 0 0 255 0\n0 1 0 0 0 255\n3 0 1 2\n`;

	it("reads ASCII and binary in both byte orders", async () => {
		for (const bytes of [text(ascii), binaryPly(true), binaryPly(false)]) {
			const model = await read(bytes, "ply");
			expect(model.triangles).toBe(1);
			expect(model.bounds.max).toEqual([1, 1, 0]);
			expect(model.meshes[0]!.colors![0]).toBeCloseTo(1);
		}
	});

	it("refuses cut files and counts the bytes cannot hold", async () => {
		expect(await refusal(binaryPly(true).slice(0, -3), "ply")).toBe("unreadable");
		expect(await refusal(text(ascii.slice(0, -6)), "ply")).toBe("unreadable");
		expect(await refusal(text(plyHeader("ascii", 5_000_000, 1)), "ply")).toBe("unreadable");
		expect(await refusal(text(plyHeader("ascii", 900_000_000, 1)), "ply")).toBe("too-large");
		expect(await refusal(text(ascii.replace("3 0 1 2", "200 0 1 2")), "ply")).toBe("unreadable");
		expect(await refusal(text(ascii.replace("3 0 1 2", "3 0 1 7")), "ply")).toBe("unreadable");
		expect(await refusal(text(ascii.replace("0 0 0 255", "nan 0 0 255")), "ply")).toBe("unreadable");
		expect(await refusal(text(plyHeader("ascii", 0, 0)), "ply")).toBe("empty");
	});
});

const meshXml = `<mesh><vertices><vertex x="0" y="0" z="0"/><vertex x="1" y="0" z="0"/><vertex x="0" y="1" z="0"/></vertices><triangles><triangle v1="0" v2="1" v3="2"/></triangles></mesh>`;

async function threeMf(files: Record<string, string>): Promise<Uint8Array> {
	const zip = new JSZip();
	for (const [name, content] of Object.entries(files)) zip.file(name, content);
	return zip.generateAsync({ type: "uint8array", compression: "DEFLATE" });
}

const model = (resources: string, build: string, unit = "inch") =>
	`<?xml version="1.0"?><model unit="${unit}" xmlns:p="x"><resources>${resources}</resources><build>${build}</build></model>`;

describe("3MF", () => {
	it("places build items and components with their transforms, unit and colour", async () => {
		const bytes = await threeMf({
			"_rels/.rels": `<Relationships><Relationship Target="/3D/main.model" Type="http://schemas.microsoft.com/3dmanufacturing/2013/01/3dmodel"/></Relationships>`,
			"3D/main.model": model(
				`<basematerials id="9"><base name="r" displaycolor="#FF0000"/></basematerials>
				<object id="1" pid="9" pindex="0">${meshXml}</object>
				<object id="2"><components><component objectid="1" transform="1 0 0 0 1 0 0 0 1 10 0 0"/><component objectid="1" p:path="/3D/other.model"/></components></object>`,
				`<item objectid="2" transform="1 0 0 0 1 0 0 0 1 0 0 5"/>`,
			),
			"3D/other.model": model(`<object id="1">${meshXml}</object>`, ""),
		});
		const read3 = await read(bytes, "3mf");
		expect(read3.unit).toBe("inch");
		expect(read3.upAxis).toBe("z");
		expect(read3.triangles).toBe(2);
		expect(read3.bounds).toEqual({ min: [0, 0, 5], max: [11, 1, 5] });
		expect(read3.meshes[0]!.baseColor).toEqual([1, 0, 0, 1]);
	});

	it("refuses components that loop, fan out without end, or point at nothing", async () => {
		const loop = model(
			`<object id="1"><components><component objectid="2"/></components></object><object id="2"><components><component objectid="1"/></components></object>`,
			`<item objectid="1"/>`,
		);
		expect(await refusal(await threeMf({ "3D/3dmodel.model": loop }), "3mf")).toBe("unreadable");
		let fan = `<object id="0">${meshXml}</object>`;
		for (let i = 1; i <= 30; i += 1) {
			fan += `<object id="${i}"><components><component objectid="${i - 1}"/><component objectid="${i - 1}"/></components></object>`;
		}
		expect(await refusal(await threeMf({ "3D/3dmodel.model": model(fan, `<item objectid="30"/>`) }), "3mf")).toBe("too-large");
		expect(await refusal(await threeMf({ "3D/3dmodel.model": model("", `<item objectid="4"/>`) }), "3mf")).toBe("unreadable");
		expect(await refusal(await threeMf({ "3D/3dmodel.model": model("", "") }), "3mf")).toBe("empty");
	});

	it("refuses a cut ZIP, cut XML and a ZIP with no model", async () => {
		const good = model(`<object id="1">${meshXml}</object>`, `<item objectid="1"/>`);
		const bytes = await threeMf({ "3D/3dmodel.model": good });
		expect(await refusal(bytes.slice(0, bytes.length - 40), "3mf")).toBe("unreadable");
		expect(await refusal(await threeMf({ "3D/3dmodel.model": good.slice(0, -30) }), "3mf")).toBe("unreadable");
		expect(await refusal(await threeMf({ "a.txt": "x" }), "3mf")).toBe("unreadable");
	});

	it("stops at a header that claims more than the limit", async () => {
		const bytes = await threeMf({ "3D/3dmodel.model": model("", "") });
		const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
		for (let at = 0; at + 46 < bytes.length; at += 1) {
			if (view.getUint32(at, true) === 0x02014b50) view.setUint32(at + 24, 1_000_000_000, true);
		}
		expect(await refusal(bytes, "3mf")).toBe("too-large");
	});
});

type Json = Record<string, unknown>;

/** Three positions, then three 16-bit indices and two bytes of padding. */
function geometry(): Uint8Array {
	const bytes = new Uint8Array(44);
	const view = new DataView(bytes.buffer);
	[0, 0, 0, 1, 0, 0, 0, 1, 0].forEach((value, i) => view.setFloat32(i * 4, value, true));
	[0, 1, 2].forEach((value, i) => view.setUint16(36 + i * 2, value, true));
	return bytes;
}

function document(over: Json = {}, uri = true): Json {
	return {
		asset: { version: "2.0" },
		scene: 0,
		scenes: [{ nodes: [0] }],
		nodes: [{ mesh: 0, translation: [0, 0, 3], scale: [2, 2, 2] }],
		meshes: [{ name: "part", primitives: [{ attributes: { POSITION: 0 }, indices: 1, material: 0 }] }],
		materials: [{ pbrMetallicRoughness: { baseColorFactor: [0, 1, 0.2140411, 1] } }],
		accessors: [
			{ bufferView: 0, componentType: 5126, count: 3, type: "VEC3" },
			{ bufferView: 1, componentType: 5123, count: 3, type: "SCALAR" },
		],
		bufferViews: [
			{ buffer: 0, byteLength: 36 },
			{ buffer: 0, byteOffset: 36, byteLength: 6 },
		],
		buffers: [
			{ byteLength: 44, ...(uri ? { uri: `data:application/octet-stream;base64,${Buffer.from(geometry()).toString("base64")}` } : {}) },
		],
		...over,
	};
}

const gltf = (over: Json = {}) => text(JSON.stringify(document(over)));

function glb(json: Json, chunk: Uint8Array): Uint8Array {
	const raw = JSON.stringify(json);
	const head = text(raw.padEnd(Math.ceil(raw.length / 4) * 4, " "));
	const bytes = new Uint8Array(12 + 8 + head.length + 8 + chunk.length);
	const view = new DataView(bytes.buffer);
	view.setUint32(0, 0x46546c67, true);
	view.setUint32(4, 2, true);
	view.setUint32(8, bytes.length, true);
	view.setUint32(12, head.length, true);
	view.setUint32(16, 0x4e4f534a, true);
	bytes.set(head, 20);
	view.setUint32(20 + head.length, chunk.length, true);
	view.setUint32(24 + head.length, 0x004e4942, true);
	bytes.set(chunk, 28 + head.length);
	return bytes;
}

describe("glTF and GLB", () => {
	it("reads both with node transforms and the base colour", async () => {
		for (const [bytes, format] of [
			[gltf(), "gltf"],
			[glb(document({}, false), geometry()), "glb"],
		] as const) {
			const result = await read(bytes, format);
			expect(result.bounds).toEqual({ min: [0, 0, 3], max: [2, 2, 3] });
			expect(result.unit).toBe("meter");
			expect(result.upAxis).toBe("y");
			// Half way in sRGB is a fifth of the light.
			const [r, g, b, a] = result.meshes[0]!.baseColor!;
			expect([r, g, a]).toEqual([0, 1, 1]);
			expect(b).toBeCloseTo(0.5);
			expect(result.meshes[0]!.name).toBe("part");
		}
	});

	it("reads strips, fans, unindexed triangles and sparse values, and skips lines", async () => {
		const primitives = [
			{ attributes: { POSITION: 0 }, mode: 5 },
			{ attributes: { POSITION: 0 }, mode: 6 },
			{ attributes: { POSITION: 0 } },
			{ attributes: { POSITION: 0 }, mode: 1 },
		];
		const accessors = [
			{
				bufferView: 0,
				componentType: 5126,
				count: 3,
				type: "VEC3",
				sparse: { count: 1, indices: { bufferView: 1, componentType: 5123 }, values: { bufferView: 0, byteOffset: 12 } },
			},
		];
		const result = await read(gltf({ meshes: [{ primitives }], accessors }), "gltf");
		expect(result.triangles).toBe(3);
		expect(result.skipped).toBe(1);
		expect([...result.meshes[0]!.positions.subarray(0, 3)]).toEqual([2, 0, 3]);
	});

	it("keeps only the vertices a part's triangles use", async () => {
		const accessors = [
			{ bufferView: 0, componentType: 5126, count: 3, type: "VEC3" },
			{ bufferView: 1, componentType: 5123, count: 3, type: "SCALAR" },
		];
		const views = [
			{ buffer: 0, byteLength: 36 },
			{ buffer: 1, byteLength: 6 },
		];
		const corners = Buffer.from(new Uint16Array([2, 2, 1]).buffer).toString("base64");
		const buffers = [
			(document()["buffers"] as Json[])[0],
			{ byteLength: 6, uri: `data:application/octet-stream;base64,${corners}` },
		];
		const result = await read(gltf({ accessors, bufferViews: views, buffers }), "gltf");
		expect(result.vertices).toBe(2);
		expect([...result.meshes[0]!.indices!]).toEqual([0, 0, 1]);
		expect([...result.meshes[0]!.positions]).toEqual([0, 2, 3, 2, 0, 3]);
	});

	it("turns the triangles of a mirrored node", async () => {
		const result = await read(gltf({ nodes: [{ mesh: 0, scale: [-1, 1, 1] }] }), "gltf");
		expect([...result.meshes[0]!.indices!]).toEqual([0, 2, 1]);
	});

	it("says why it will not draw compressed or separate geometry", async () => {
		expect(await refusal(gltf({ extensionsRequired: ["KHR_draco_mesh_compression"] }), "gltf")).toBe("compressed");
		expect(await refusal(gltf({ extensionsRequired: ["EXT_meshopt_compression"] }), "gltf")).toBe("compressed");
		for (const uri of ["model.bin", "https://example.com/a.bin", "file:///c:/a.bin"]) {
			expect(await refusal(gltf({ buffers: [{ byteLength: 44, uri }] }), "gltf")).toBe("external-buffers");
		}
	});

	it("refuses node cycles, counts past the data and cut files", async () => {
		expect(await refusal(gltf({ nodes: [{ children: [1] }, { children: [0] }] }), "gltf")).toBe("unreadable");
		const many = [{ bufferView: 0, componentType: 5126, count: 4000, type: "VEC3" }];
		expect(await refusal(gltf({ accessors: many }), "gltf")).toBe("unreadable");
		const huge = [{ componentType: 5126, count: 5_000_000, type: "VEC3" }];
		expect(await refusal(gltf({ accessors: huge }), "gltf")).toBe("too-large");
		expect(await refusal(gltf({ nodes: [] , scenes: [{ nodes: [] }] }), "gltf")).toBe("empty");
		const whole = glb(document({}, false), geometry());
		expect(await refusal(whole.slice(0, -10), "glb")).toBe("unreadable");
		expect(await refusal(gltf().slice(0, 100), "gltf")).toBe("unreadable");
	});
});
