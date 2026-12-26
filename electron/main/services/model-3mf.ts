/**
 * 3MF: a ZIP holding XML model parts. The build lists which objects are placed
 * and where; an object is a mesh or a list of other objects, which may live in
 * another part (the production extension, as slicers write it). The unit is
 * stated (millimetres when left out) and Z is up.
 *
 * A part is inflated with a count kept of what comes out, so a ZIP that lies
 * about its sizes stops at the limit. An object's colour comes from a base
 * material or a colour group; colours set per triangle and textures are not
 * read.
 */
import { Parser } from "htmlparser2";
import JSZip from "jszip";
import type { ModelMesh, ModelPreview, ModelUnit } from "../../shared/model-preview";
import { isZipBytes, zipEntrySizes } from "./file-kind";
import {
	FloatList,
	IDENTITY,
	IndexList,
	MAX_MESHES,
	MAX_NODE_DEPTH,
	MAX_NODE_VISITS,
	MAX_TRIANGLES,
	MAX_VERTICES,
	compose,
	determinant,
	fail,
	finishModel,
	finite,
	flipWinding,
	transformPositions,
	type Affine,
} from "./model-mesh";

/** Everything inflated out of one 3MF, counted as it comes. */
export const MAX_ZIP_INFLATED = 256 * 1024 * 1024;
const MAX_ZIP_ENTRIES = 4096;
const MAX_PARTS = 256;
const MAX_XML_DEPTH = 32;

const UNITS: readonly ModelUnit[] = ["micron", "millimeter", "centimeter", "inch", "foot", "meter"];

type Color = [number, number, number, number];

interface Reference {
	/** The part the object is in, or null for the same part. */
	path: string | null;
	id: string;
	transform: Affine;
}

interface SourceObject {
	name: string | null;
	positions: Float32Array | null;
	indices: Uint32Array | null;
	components: Reference[];
	color: Color | null;
}

interface Part {
	unit: ModelUnit;
	objects: Map<string, SourceObject>;
	build: Reference[];
}

function zipPath(path: string): string {
	return path.replace(/^\/+/, "");
}

function transformOf(text: string | undefined): Affine {
	if (text === undefined) return IDENTITY;
	const t = text.trim().split(/\s+/).map(finite);
	if (t.length !== 12) fail();
	// The file writes row vectors: translation is the last three numbers.
	return [t[0]!, t[3]!, t[6]!, t[9]!, t[1]!, t[4]!, t[7]!, t[10]!, t[2]!, t[5]!, t[8]!, t[11]!];
}

function colorOf(text: string | undefined): Color | null {
	const match = /^#([0-9a-f]{6})([0-9a-f]{2})?$/i.exec(text ?? "");
	if (!match) return null;
	const rgb = Number.parseInt(match[1]!, 16);
	return [(rgb >> 16) / 255, ((rgb >> 8) & 255) / 255, (rgb & 255) / 255, match[2] ? Number.parseInt(match[2], 16) / 255 : 1];
}

function attributeByLocalName(attributes: Record<string, string>, local: string): string | undefined {
	for (const key in attributes) {
		if (key === local || key.endsWith(`:${local}`)) return attributes[key];
	}
	return undefined;
}

interface Budget {
	inflated: number;
	vertices: number;
	triangles: number;
}

function parsePart(xml: string, budget: Budget): Part {
	// The last tag is missing from a file that was cut short.
	if (!/<\/(?:[\w.-]+:)?model\s*>/.test(xml.slice(-4096))) fail();
	const part: Part = { unit: "millimeter", objects: new Map(), build: [] };
	const colors = new Map<string, Color[]>();
	let group: Color[] | null = null;
	let object: SourceObject | null = null;
	let vertices: FloatList | null = null;
	let triangles: IndexList | null = null;
	let depth = 0;

	const reference = (attributes: Record<string, string>): Reference => {
		const id = attributes["objectid"];
		if (!id) fail();
		const path = attributeByLocalName(attributes, "path");
		return { id, path: path ? zipPath(path) : null, transform: transformOf(attributes["transform"]) };
	};

	const parser = new Parser(
		{
			onopentag(name, attributes) {
				depth += 1;
				if (depth > MAX_XML_DEPTH) fail();
				const tag = name.slice(name.indexOf(":") + 1);
				if (tag === "vertex" && vertices) {
					budget.vertices += 1;
					if (budget.vertices > MAX_VERTICES) fail("too-large");
					vertices.push3(finite(attributes["x"]), finite(attributes["y"]), finite(attributes["z"]));
				} else if (tag === "triangle" && triangles) {
					budget.triangles += 1;
					if (budget.triangles > MAX_TRIANGLES) fail("too-large");
					const v = [finite(attributes["v1"]), finite(attributes["v2"]), finite(attributes["v3"])];
					for (const index of v) if (!Number.isInteger(index) || index < 0 || index >= MAX_VERTICES) fail();
					triangles.triangle(v[0]!, v[1]!, v[2]!);
				} else if (tag === "object") {
					const id = attributes["id"];
					if (!id || part.objects.size >= MAX_NODE_VISITS) fail();
					const pid = attributes["pid"];
					object = {
						name: attributes["name"] ?? null,
						positions: null,
						indices: null,
						components: [],
						color: (pid ? colors.get(pid)?.[Number(attributes["pindex"] ?? "0")] : null) ?? null,
					};
					part.objects.set(id, object);
				} else if (tag === "mesh" && object) {
					vertices = new FloatList();
					triangles = new IndexList();
				} else if (tag === "component" && object) {
					if (object.components.length >= MAX_NODE_VISITS) fail("too-large");
					object.components.push(reference(attributes));
				} else if (tag === "item") {
					if (part.build.length >= MAX_NODE_VISITS) fail("too-large");
					part.build.push(reference(attributes));
				} else if (tag === "model") {
					const unit = attributes["unit"] as ModelUnit | undefined;
					if (unit !== undefined) {
						if (!UNITS.includes(unit)) fail();
						part.unit = unit;
					}
				} else if (tag === "basematerials" || tag === "colorgroup") {
					group = [];
					if (attributes["id"]) colors.set(attributes["id"], group);
				} else if ((tag === "base" || tag === "color") && group && group.length < 4096) {
					group.push(colorOf(attributes[tag === "base" ? "displaycolor" : "color"]) ?? [0.7, 0.7, 0.7, 1]);
				}
			},
			onclosetag(name) {
				depth -= 1;
				const tag = name.slice(name.indexOf(":") + 1);
				if (tag === "mesh" && object && vertices && triangles) {
					object.positions = vertices.take();
					object.indices = triangles.take(vertices.length / 3);
					vertices = null;
					triangles = null;
				} else if (tag === "object") {
					object = null;
				} else if (tag === "basematerials" || tag === "colorgroup") {
					group = null;
				}
			},
		},
		{ xmlMode: true, decodeEntities: true },
	);
	parser.write(xml);
	parser.end();
	return part;
}

/** One entry as text, stopping as soon as the archive's total passes the limit. */
function inflate(entry: JSZip.JSZipObject, budget: Budget): Promise<string> {
	return new Promise((resolve, reject) => {
		const chunks: Buffer[] = [];
		const stream = entry.nodeStream("nodebuffer");
		let stopped = false;
		stream
			.on("data", (chunk: Buffer) => {
				if (stopped) return;
				budget.inflated += chunk.length;
				if (budget.inflated > MAX_ZIP_INFLATED) {
					stopped = true;
					stream.pause();
					reject(new Error("too large"));
					return;
				}
				chunks.push(chunk);
			})
			.on("error", (error: Error) => reject(error))
			.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")))
			.resume();
	});
}

export async function read3mf(bytes: Uint8Array): Promise<ModelPreview> {
	if (!isZipBytes(bytes)) fail();
	const declared = zipEntrySizes(bytes);
	if (!declared) fail();
	if (declared.length > MAX_ZIP_ENTRIES) fail("too-large");
	if (declared.reduce((sum, entry) => sum + entry.inflated, 0) > MAX_ZIP_INFLATED) fail("too-large");
	const zip = await JSZip.loadAsync(bytes);
	const budget: Budget = { inflated: 0, vertices: 0, triangles: 0 };
	const parts = new Map<string, Part>();

	const load = async (path: string): Promise<Part> => {
		const known = parts.get(path);
		if (known) return known;
		const entry = zip.file(path);
		if (!entry) fail();
		if (parts.size >= MAX_PARTS) fail("too-large");
		let xml: string;
		try {
			xml = await inflate(entry, budget);
		} catch {
			fail(budget.inflated > MAX_ZIP_INFLATED ? "too-large" : "unreadable");
		}
		const part = parsePart(xml, budget);
		parts.set(path, part);
		return part;
	};

	let rootPath = "3D/3dmodel.model";
	const rels = zip.file("_rels/.rels");
	if (rels) {
		const found = (await inflate(rels, budget)).match(/<Relationship\b[^>]{0,2000}>/g)?.find((tag) => /3dmodel"/.test(tag));
		const target = found && /Target="([^"]+)"/.exec(found)?.[1];
		if (target) rootPath = zipPath(target);
	}
	const root = await load(rootPath);

	const meshes: ModelMesh[] = [];
	let visits = 0;
	let triangleTotal = 0;
	let vertexTotal = 0;
	interface Visit {
		from: string;
		reference: Reference;
		transform: Affine;
		ancestors: string[];
	}
	const stack: Visit[] = root.build
		.map((reference) => ({ from: rootPath, reference, transform: reference.transform, ancestors: [] }))
		.reverse();

	while (stack.length > 0) {
		const { from, reference, transform, ancestors } = stack.pop()!;
		visits += 1;
		if (visits > MAX_NODE_VISITS) fail("too-large");
		const path = reference.path ?? from;
		const key = `${path}#${reference.id}`;
		if (ancestors.includes(key) || ancestors.length >= MAX_NODE_DEPTH) fail();
		const object = (await load(path)).objects.get(reference.id);
		if (!object) fail();
		if (object.positions && object.indices && object.indices.length > 0) {
			// Every placing is a copy, so the limit is on what is placed.
			triangleTotal += object.indices.length / 3;
			vertexTotal += object.positions.length / 3;
			if (triangleTotal > MAX_TRIANGLES || vertexTotal > MAX_VERTICES || meshes.length >= MAX_MESHES) fail("too-large");
			const indices = object.indices.slice();
			if (determinant(transform) < 0) flipWinding(indices);
			meshes.push({
				name: object.name,
				positions: transformPositions(object.positions, transform),
				normals: null,
				indices,
				colors: null,
				baseColor: object.color,
			});
		}
		if (stack.length + object.components.length > MAX_NODE_VISITS) fail("too-large");
		const below = [...ancestors, key];
		for (let i = object.components.length - 1; i >= 0; i -= 1) {
			const component = object.components[i]!;
			stack.push({ from: path, reference: component, transform: compose(transform, component.transform), ancestors: below });
		}
	}

	return finishModel(meshes, root.unit, "z", 0);
}
