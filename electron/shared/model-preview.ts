/**
 * What a reader of a 3D model or a 2D drawing hands back for its preview.
 *
 * Everything large is a flat typed array that owns its buffer, so the result
 * survives structured clone and can be moved between threads rather than
 * copied (`modelBuffers` and `drawingBuffers` list what to transfer).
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
	/** sRGB r, g, b per vertex from 0 to 1, or null. */
	colors: Float32Array | null;
	/** The mesh's own colour as sRGB r, g, b and a from 0 to 1, or null when the file states none. */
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

export type DrawingUnit =
	| "inch"
	| "foot"
	| "mile"
	| "millimeter"
	| "centimeter"
	| "meter"
	| "kilometer"
	| "microinch"
	| "mil"
	| "yard"
	| "micron"
	| "decimeter";

/** From one baseline to the next, in letter heights, as CAD programs set lines. */
export const TEXT_LINE_SPACING = 5 / 3;

export interface DrawingText {
	/** Where the baseline of the first line stands. */
	x: number;
	y: number;
	/** Height of the letters in drawing units. */
	height: number;
	/** Degrees, counter-clockwise. */
	rotation: number;
	/** Which part of each line stands at the point. Left when it is not said. */
	align?: "center" | "right";
	/** May hold newlines. */
	text: string;
}

export interface DrawingLayer {
	name: string;
	/** x, y per point, every polyline of the layer one after the other. */
	points: Float32Array;
	/** Where each polyline starts, counted in points, with one more entry for the end. */
	starts: Uint32Array;
	/** One per polyline: 1 when its last point joins its first. */
	closed: Uint8Array;
	texts: DrawingText[];
}

export interface DrawingPreview {
	/** Y points up. */
	layers: DrawingLayer[];
	segments: number;
	bounds: { min: [number, number]; max: [number, number] };
	unit: DrawingUnit | null;
	/** Entities that are not drawn. */
	skipped: number;
	/** True when the file was cut short or a limit stopped the drawing. */
	truncated: boolean;
}

export type DrawingRefusal = "unreadable" | "empty" | "too-large" | "binary";

export type DrawingReadResult = { ok: true; drawing: DrawingPreview } | { ok: false; reason: DrawingRefusal };

export function modelBuffers(model: ModelPreview): ArrayBufferLike[] {
	const buffers: ArrayBufferLike[] = [];
	for (const mesh of model.meshes) {
		for (const array of [mesh.positions, mesh.normals, mesh.indices, mesh.colors]) {
			if (array) buffers.push(array.buffer);
		}
	}
	return buffers;
}

export function drawingBuffers(drawing: DrawingPreview): ArrayBufferLike[] {
	return drawing.layers.flatMap((layer) => [layer.points.buffer, layer.starts.buffer, layer.closed.buffer]);
}
