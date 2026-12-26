/**
 * What a reader of a 3D model hands back for its preview.
 *
 * Everything large is a flat typed array that owns its buffer, so the result
 * survives structured clone and can be moved between threads rather than
 * copied (`modelBuffers` lists what to transfer).
 */

export type ModelFormat = "stl" | "obj" | "ply" | "3mf" | "gltf" | "glb";

export type ModelUnit = "micron" | "millimeter" | "centimeter" | "inch" | "foot" | "meter";

export type UpAxis = "y" | "z";

export interface ModelMesh {
	name: string | null;
	/** x, y, z per vertex, with every transform of the file already applied. */
	positions: Float32Array;
	/** One unit vector per vertex, or null when the file has none. */
	normals: Float32Array | null;
	/** Three per triangle. Null when each three vertices in turn are a triangle. */
	indices: Uint32Array | null;
	/** r, g, b per vertex from 0 to 1, or null. */
	colors: Float32Array | null;
	/** The mesh's own colour as r, g, b, a from 0 to 1, or null when the file states none. */
	baseColor: [number, number, number, number] | null;
}

export interface ModelBounds {
	min: [number, number, number];
	max: [number, number, number];
}

export interface ModelPreview {
	meshes: ModelMesh[];
	triangles: number;
	vertices: number;
	bounds: ModelBounds;
	/** The unit the format states, or null when it states none. */
	unit: ModelUnit | null;
	upAxis: UpAxis;
	/** Parts of the file that are not drawn: lines, points, empty faces. */
	skipped: number;
}

export type ModelRefusal =
	/** Cut short, malformed or not this format. */
	| "unreadable"
	/** Read, and there are no triangles in it. */
	| "empty"
	/** Past one of the limits. */
	| "too-large"
	/** Draco or meshopt compressed glTF. */
	| "compressed"
	/** A glTF whose geometry is in separate files. */
	| "external-buffers";

export type ModelReadResult = { ok: true; model: ModelPreview } | { ok: false; reason: ModelRefusal };

export function modelBuffers(model: ModelPreview): ArrayBufferLike[] {
	const buffers: ArrayBufferLike[] = [];
	for (const mesh of model.meshes) {
		for (const array of [mesh.positions, mesh.normals, mesh.indices, mesh.colors]) {
			if (array) buffers.push(array.buffer);
		}
	}
	return buffers;
}
