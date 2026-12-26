/**
 * glTF 2.0, as `.gltf` JSON with data addresses or as `.glb`. The default scene
 * is walked and every node's transform applied. Triangles, strips and fans are
 * read, with normals, vertex colours and the material's base colour. Textures,
 * animation, skins and morph targets are not.
 *
 * Geometry comes from the GLB's own binary chunk or a `data:` address and
 * nowhere else: a file beside this one or on the web is never opened. Draco
 * and meshopt compressed geometry is refused. The unit is the metre and Y is
 * up, both by the specification.
 */
import type { ModelMesh, ModelPreview } from "../../shared/model-preview";
import {
	IDENTITY,
	MAX_MESHES,
	MAX_NODE_DEPTH,
	MAX_NODE_VISITS,
	MAX_TRIANGLES,
	MAX_VERTICES,
	compose,
	decodeUtf8,
	determinant,
	fail,
	finishModel,
	flipWinding,
	transformNormals,
	transformPositions,
	type Affine,
} from "./model-mesh";

const MAX_JSON_BYTES = 32 * 1024 * 1024;
/** An accessor with no data of its own is all zeroes, so its size has nothing to be checked against but this. */
const MAX_UNBACKED = 1_000_000;

/** Values decoded and vertices looked through over one file, so data shared by many parts cannot go on for ever. */
const MAX_WORK = MAX_VERTICES * 32;

const COMPRESSION = ["KHR_draco_mesh_compression", "EXT_meshopt_compression", "KHR_meshopt_compression"];

type Json = Record<string, unknown>;

function object(value: unknown): Json {
	if (typeof value !== "object" || value === null || Array.isArray(value)) fail();
	return value as Json;
}

function list(value: unknown): unknown[] {
	if (value === undefined) return [];
	if (!Array.isArray(value)) fail();
	return value as unknown[];
}

/** A whole number from 0, such as an index or a count. */
function whole(value: unknown, fallback?: number): number {
	if (value === undefined && fallback !== undefined) return fallback;
	if (typeof value !== "number" || !Number.isInteger(value) || value < 0) fail();
	return value;
}

function at(values: unknown[], index: unknown): Json {
	return object(values[whole(index)]);
}

function numbers(value: unknown, length: number, fallback: number[]): number[] {
	if (value === undefined) return fallback;
	const values = list(value);
	if (values.length !== length || !values.every((v) => typeof v === "number" && Number.isFinite(v))) fail();
	return values as number[];
}

const COMPONENTS: Record<string, number> = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4 };

const READERS: Record<number, { size: number; read: (view: DataView, at: number) => number; max: number }> = {
	5120: { size: 1, read: (v, a) => v.getInt8(a), max: 127 },
	5121: { size: 1, read: (v, a) => v.getUint8(a), max: 255 },
	5122: { size: 2, read: (v, a) => v.getInt16(a, true), max: 32767 },
	5123: { size: 2, read: (v, a) => v.getUint16(a, true), max: 65535 },
	5125: { size: 4, read: (v, a) => v.getUint32(a, true), max: 4294967295 },
	5126: { size: 4, read: (v, a) => v.getFloat32(a, true), max: 1 },
};

interface Accessor {
	values: Float64Array;
	components: number;
	count: number;
}

class Asset {
	private readonly buffers = new Map<number, Uint8Array>();
	/** Exporters share one accessor between many parts, so each is decoded once. */
	private readonly accessors = new Map<number, Accessor>();
	private work = 0;

	charge(amount: number): void {
		this.work += amount;
		if (this.work > MAX_WORK) fail("too-large");
	}

	constructor(
		readonly json: Json,
		private readonly chunk: Uint8Array | null,
	) {}

	private buffer(index: number): Uint8Array {
		const known = this.buffers.get(index);
		if (known) return known;
		const buffer = at(list(this.json["buffers"]), index);
		const uri = buffer["uri"];
		let bytes: Uint8Array;
		if (uri === undefined) {
			if (index !== 0 || !this.chunk) fail();
			bytes = this.chunk;
		} else {
			if (typeof uri !== "string") fail();
			if (!uri.startsWith("data:")) fail("external-buffers");
			const comma = uri.indexOf(",");
			if (comma < 0 || !uri.slice(0, comma).endsWith(";base64")) fail();
			bytes = Buffer.from(uri.slice(comma + 1), "base64");
		}
		if (bytes.length < whole(buffer["byteLength"])) fail();
		this.buffers.set(index, bytes);
		return bytes;
	}

	private view(index: unknown): { bytes: Uint8Array; stride: number | null } {
		const view = at(list(this.json["bufferViews"]), index);
		const buffer = this.buffer(whole(view["buffer"]));
		const offset = whole(view["byteOffset"], 0);
		const length = whole(view["byteLength"]);
		if (offset + length > buffer.length) fail();
		return {
			bytes: buffer.subarray(offset, offset + length),
			stride: view["byteStride"] === undefined ? null : whole(view["byteStride"]),
		};
	}

	/** `count` elements of `components` values each, from a buffer view. */
	private values(viewIndex: unknown, offset: number, componentType: unknown, components: number, count: number): Float64Array {
		const reader = READERS[whole(componentType)];
		if (!reader) fail();
		const { bytes, stride } = this.view(viewIndex);
		const element = reader.size * components;
		const step = stride ?? element;
		if (step < element) fail();
		if (count > 0 && offset + (count - 1) * step + element > bytes.length) fail();
		const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
		const out = new Float64Array(count * components);
		for (let i = 0; i < count; i += 1) {
			for (let c = 0; c < components; c += 1) out[i * components + c] = reader.read(view, offset + i * step + c * reader.size);
		}
		return out;
	}

	accessor(index: unknown): Accessor {
		const key = whole(index);
		let known = this.accessors.get(key);
		if (!known) {
			known = this.decode(key);
			this.accessors.set(key, known);
		}
		return known;
	}

	private decode(index: number): Accessor {
		const accessor = at(list(this.json["accessors"]), index);
		const components = COMPONENTS[String(accessor["type"])];
		const count = whole(accessor["count"]);
		if (!components || !READERS[whole(accessor["componentType"])]) fail();
		// Three indices to a triangle is the most a real accessor holds.
		if (count > Math.max(MAX_VERTICES, MAX_TRIANGLES * 3)) fail("too-large");
		this.charge(count * components);

		let values: Float64Array;
		if (accessor["bufferView"] === undefined) {
			if (count > MAX_UNBACKED) fail("too-large");
			values = new Float64Array(count * components);
		} else {
			values = this.values(accessor["bufferView"], whole(accessor["byteOffset"], 0), accessor["componentType"], components, count);
		}

		if (accessor["sparse"] !== undefined) {
			const sparse = object(accessor["sparse"]);
			const changed = whole(sparse["count"]);
			if (changed > count) fail();
			const where = object(sparse["indices"]);
			const what = object(sparse["values"]);
			const indices = this.values(where["bufferView"], whole(where["byteOffset"], 0), where["componentType"], 1, changed);
			const replaced = this.values(what["bufferView"], whole(what["byteOffset"], 0), accessor["componentType"], components, changed);
			for (let i = 0; i < changed; i += 1) {
				const target = indices[i]!;
				if (target >= count) fail();
				for (let c = 0; c < components; c += 1) values[target * components + c] = replaced[i * components + c]!;
			}
		}

		const reader = READERS[whole(accessor["componentType"])]!;
		if (accessor["normalized"] === true && reader.max !== 1) {
			for (let i = 0; i < values.length; i += 1) values[i] = Math.max(values[i]! / reader.max, -1);
		}
		return { values, components, count };
	}
}

interface Primitive {
	positions: Float32Array;
	normals: Float32Array | null;
	colors: Float32Array | null;
	indices: Uint32Array | null;
	baseColor: [number, number, number, number] | null;
}

/** glTF keeps colours in linear light; what is drawn is sRGB. */
function toSrgb(value: number): number {
	if (value >= 1) return 1;
	const light = Math.max(value, 0);
	return light <= 0.0031308 ? light * 12.92 : 1.055 * light ** (1 / 2.4) - 0.055;
}

function baseColorOf(json: Json, material: unknown): [number, number, number, number] | null {
	if (material === undefined) return null;
	const found = at(list(json["materials"]), material)["pbrMetallicRoughness"];
	if (found === undefined) return null;
	const factor = object(found)["baseColorFactor"];
	if (factor === undefined) return null;
	const [r, g, b, a] = numbers(factor, 4, []);
	return [toSrgb(r!), toSrgb(g!), toSrgb(b!), a!];
}

/** The triangles of one primitive, or null when it is lines or points. */
function readPrimitive(doc: Asset, primitive: Json): Primitive | null {
	const mode = whole(primitive["mode"], 4);
	if (mode < 4 || mode > 6) return null;
	const attributes = object(primitive["attributes"]);
	if (attributes["POSITION"] === undefined) return null;
	const accessors = list(doc.json["accessors"]);
	const extensions = primitive["extensions"] === undefined ? {} : object(primitive["extensions"]);
	if (COMPRESSION.some((name) => name in extensions) && at(accessors, attributes["POSITION"])["bufferView"] === undefined) {
		fail("compressed");
	}

	const position = doc.accessor(attributes["POSITION"]);
	if (position.components !== 3 || position.count > MAX_VERTICES) fail(position.components !== 3 ? "unreadable" : "too-large");
	const count = position.count;

	let normals: Float32Array | null = null;
	if (attributes["NORMAL"] !== undefined) {
		const normal = doc.accessor(attributes["NORMAL"]);
		if (normal.components === 3 && normal.count === count) normals = Float32Array.from(normal.values);
	}

	let colors: Float32Array | null = null;
	if (attributes["COLOR_0"] !== undefined) {
		const color = doc.accessor(attributes["COLOR_0"]);
		if (color.components >= 3 && color.count === count) {
			colors = new Float32Array(count * 3);
			for (let i = 0; i < count; i += 1) {
				for (let c = 0; c < 3; c += 1) colors[i * 3 + c] = toSrgb(color.values[i * color.components + c]!);
			}
		}
	}

	let corners: Float64Array | null = null;
	if (primitive["indices"] !== undefined) {
		const index = doc.accessor(primitive["indices"]);
		if (index.components !== 1) fail();
		corners = index.values;
		for (const corner of corners) if (!Number.isInteger(corner) || corner < 0 || corner >= count) fail();
	}

	const used = corners ? corners.length : count;
	let indices: Uint32Array | null = null;
	if (mode === 4) {
		if (used / 3 > MAX_TRIANGLES) fail("too-large");
		if (corners) indices = Uint32Array.from(corners.subarray(0, used - (used % 3)));
		else if (used % 3 !== 0) fail();
	} else {
		if (used - 2 > MAX_TRIANGLES) fail("too-large");
		const out = new Uint32Array(Math.max(0, used - 2) * 3);
		let length = 0;
		const corner = (i: number) => (corners ? corners[i]! : i);
		for (let i = 0; i + 2 < used; i += 1) {
			const a = mode === 6 ? corner(0) : corner(i + (i % 2));
			const b = mode === 6 ? corner(i + 1) : corner(i + 1 - (i % 2));
			const c = corner(i + 2);
			// Strips are joined by triangles with no area.
			if (a === b || b === c || a === c) continue;
			out[length] = a;
			out[length + 1] = b;
			out[length + 2] = c;
			length += 3;
		}
		indices = out.slice(0, length);
	}

	const read: Primitive = {
		positions: Float32Array.from(position.values),
		normals,
		colors,
		indices,
		baseColor: baseColorOf(doc.json, primitive["material"]),
	};
	if (indices) onlyUsed(doc, read, indices);
	return read;
}

/** Drops the vertices no triangle of this part uses, which in a shared accessor are other parts'. */
function onlyUsed(doc: Asset, primitive: Primitive, indices: Uint32Array): void {
	const count = primitive.positions.length / 3;
	doc.charge(count);
	const renumbered = new Int32Array(count).fill(-1);
	const kept: number[] = [];
	for (let i = 0; i < indices.length; i += 1) {
		const vertex = indices[i]!;
		if (renumbered[vertex]! < 0) {
			renumbered[vertex] = kept.length;
			kept.push(vertex);
		}
		indices[i] = renumbered[vertex]!;
	}
	if (kept.length === count) {
		// Nothing to drop: put the numbers back.
		for (let i = 0; i < indices.length; i += 1) indices[i] = kept[indices[i]!]!;
		return;
	}
	const pick = (source: Float32Array): Float32Array => {
		const out = new Float32Array(kept.length * 3);
		for (let i = 0; i < kept.length; i += 1) out.set(source.subarray(kept[i]! * 3, kept[i]! * 3 + 3), i * 3);
		return out;
	};
	primitive.positions = pick(primitive.positions);
	if (primitive.normals) primitive.normals = pick(primitive.normals);
	if (primitive.colors) primitive.colors = pick(primitive.colors);
}

function nodeTransform(node: Json): Affine {
	if (node["matrix"] !== undefined) {
		const c = numbers(node["matrix"], 16, []);
		return [c[0]!, c[4]!, c[8]!, c[12]!, c[1]!, c[5]!, c[9]!, c[13]!, c[2]!, c[6]!, c[10]!, c[14]!];
	}
	const [tx, ty, tz] = numbers(node["translation"], 3, [0, 0, 0]) as [number, number, number];
	const [x, y, z, w] = numbers(node["rotation"], 4, [0, 0, 0, 1]) as [number, number, number, number];
	const [sx, sy, sz] = numbers(node["scale"], 3, [1, 1, 1]) as [number, number, number];
	return [
		(1 - 2 * (y * y + z * z)) * sx,
		2 * (x * y - z * w) * sy,
		2 * (x * z + y * w) * sz,
		tx,
		2 * (x * y + z * w) * sx,
		(1 - 2 * (x * x + z * z)) * sy,
		2 * (y * z - x * w) * sz,
		ty,
		2 * (x * z - y * w) * sx,
		2 * (y * z + x * w) * sy,
		(1 - 2 * (x * x + y * y)) * sz,
		tz,
	];
}

function sceneRoots(json: Json, nodes: unknown[]): number[] {
	const scenes = list(json["scenes"]);
	if (scenes.length > 0) return list(at(scenes, json["scene"] ?? 0)["nodes"]).map((node) => whole(node));
	const children = new Set<unknown>();
	for (const node of nodes) for (const child of list(object(node)["children"])) children.add(child);
	return nodes.map((_, index) => index).filter((index) => !children.has(index));
}

function buildModel(json: Json, chunk: Uint8Array | null): ModelPreview {
	if (String(object(json["asset"])["version"]).split(".")[0] !== "2") fail();
	if (list(json["extensionsRequired"]).some((name) => COMPRESSION.includes(String(name)))) fail("compressed");

	const doc = new Asset(json, chunk);
	const nodes = list(json["nodes"]);
	const meshList = list(json["meshes"]);
	const primitives = new Map<number, (Primitive | null)[]>();
	const meshes: ModelMesh[] = [];
	let skipped = 0;
	let visits = 0;
	let triangleTotal = 0;
	let vertexTotal = 0;

	interface Visit {
		node: number;
		parent: Affine;
		ancestors: number[];
	}
	const stack: Visit[] = sceneRoots(json, nodes)
		.map((node) => ({ node, parent: IDENTITY, ancestors: [] }))
		.reverse();
	if (stack.length > MAX_NODE_VISITS) fail("too-large");

	while (stack.length > 0) {
		const { node: index, parent, ancestors } = stack.pop()!;
		visits += 1;
		if (visits > MAX_NODE_VISITS) fail("too-large");
		if (ancestors.includes(index) || ancestors.length >= MAX_NODE_DEPTH) fail();
		const node = at(nodes, index);
		const world = compose(parent, nodeTransform(node));

		if (node["mesh"] !== undefined) {
			const meshIndex = whole(node["mesh"]);
			const mesh = at(meshList, meshIndex);
			let read = primitives.get(meshIndex);
			if (!read) {
				const written = list(mesh["primitives"]);
				if (written.length > MAX_MESHES) fail("too-large");
				read = written.map((primitive) => readPrimitive(doc, object(primitive)));
				primitives.set(meshIndex, read);
			}
			// A skinned mesh is placed by its bones, so it stays in its bind pose.
			const placed = node["skin"] === undefined ? world : IDENTITY;
			const mirrored = determinant(placed) < 0;
			for (const primitive of read) {
				if (!primitive) {
					skipped += 1;
					continue;
				}
				const vertices = primitive.positions.length / 3;
				triangleTotal += (primitive.indices ? primitive.indices.length : vertices) / 3;
				vertexTotal += vertices;
				if (triangleTotal > MAX_TRIANGLES || vertexTotal > MAX_VERTICES || meshes.length >= MAX_MESHES) fail("too-large");
				let indices = primitive.indices?.slice() ?? null;
				if (mirrored) {
					indices ??= Uint32Array.from({ length: vertices }, (_, i) => i);
					flipWinding(indices);
				}
				meshes.push({
					name: typeof node["name"] === "string" ? node["name"] : typeof mesh["name"] === "string" ? mesh["name"] : null,
					positions: transformPositions(primitive.positions, placed),
					normals: primitive.normals ? transformNormals(primitive.normals, placed) : null,
					indices,
					colors: primitive.colors?.slice() ?? null,
					baseColor: primitive.baseColor,
				});
			}
		}

		const children = list(node["children"]);
		if (stack.length + children.length > MAX_NODE_VISITS) fail("too-large");
		const below = [...ancestors, index];
		for (let i = children.length - 1; i >= 0; i -= 1) {
			stack.push({ node: whole(children[i]), parent: world, ancestors: below });
		}
	}

	return finishModel(meshes, "meter", "y", skipped);
}

function parseJson(bytes: Uint8Array): Json {
	if (bytes.length > MAX_JSON_BYTES) fail("too-large");
	try {
		return object(JSON.parse(decodeUtf8(bytes)));
	} catch {
		return fail();
	}
}

export function readGltf(bytes: Uint8Array): ModelPreview {
	return buildModel(parseJson(bytes), null);
}

export function readGlb(bytes: Uint8Array): ModelPreview {
	const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
	if (bytes.length < 20 || view.getUint32(0, true) !== 0x46546c67 || view.getUint32(4, true) !== 2) fail();
	const length = view.getUint32(8, true);
	if (length > bytes.length) fail();
	let offset = 12;
	let json: Json | null = null;
	let chunk: Uint8Array | null = null;
	while (offset + 8 <= length) {
		const size = view.getUint32(offset, true);
		const type = view.getUint32(offset + 4, true);
		if (offset + 8 + size > length) fail();
		const data = bytes.subarray(offset + 8, offset + 8 + size);
		if (type === 0x4e4f534a && !json) json = parseJson(data);
		else if (type === 0x004e4942 && !chunk) chunk = data;
		offset += 8 + size;
	}
	if (!json) fail();
	return buildModel(json, chunk);
}
