import type { DrawingPreview, ModelMesh, ModelPreview } from "@shared/model-preview";

/**
 * A model's and a drawing's arrays in the shape the graphics card is handed
 * them (`model-painter.ts`, `drawing-painter.ts`). No browser in here.
 */

/** Triangles drawn in one go. */
export type ModelBatch = {
	positions: Float32Array;
	/** Null when the file has none. A vector of no length stands for a vertex without one. */
	normals: Float32Array | null;
	/** Three per triangle, or null when the vertices are in order. */
	indices: Uint32Array | null;
	/** r, g, b, a per vertex. A 0 in the last place means the file gives no colour. */
	colors: Uint8Array | null;
	/** The colour of the whole batch, or null. Goes with `colors` when a mesh has both. */
	color: [number, number, number] | null;
};

/** Past this many parts, a drawing call each costs more than one copy of them all. */
const MAX_BATCHES = 32;

const byte = (value: number) => Math.round(Math.min(Math.max(value, 0), 1) * 255);

function colorBytes(colors: Float32Array): Uint8Array {
	const count = colors.length / 3;
	const out = new Uint8Array(count * 4);
	for (let i = 0; i < count; i += 1) {
		out[i * 4] = byte(colors[i * 3]!);
		out[i * 4 + 1] = byte(colors[i * 3 + 1]!);
		out[i * 4 + 2] = byte(colors[i * 3 + 2]!);
		out[i * 4 + 3] = 255;
	}
	return out;
}

function oneEach(mesh: ModelMesh): ModelBatch {
	return {
		positions: mesh.positions,
		normals: mesh.normals,
		indices: mesh.indices,
		colors: mesh.colors ? colorBytes(mesh.colors) : null,
		color: mesh.baseColor ? [mesh.baseColor[0], mesh.baseColor[1], mesh.baseColor[2]] : null,
	};
}

function merged(meshes: ModelMesh[]): ModelBatch {
	const vertices = meshes.reduce((sum, mesh) => sum + mesh.positions.length / 3, 0);
	const corners = meshes.reduce((sum, mesh) => sum + (mesh.indices?.length ?? mesh.positions.length / 3), 0);
	const positions = new Float32Array(vertices * 3);
	const normals = meshes.some((mesh) => mesh.normals) ? new Float32Array(vertices * 3) : null;
	const colors = meshes.some((mesh) => mesh.colors ?? mesh.baseColor) ? new Uint8Array(vertices * 4) : null;
	const indices = new Uint32Array(corners);
	let vertex = 0;
	let corner = 0;
	for (const mesh of meshes) {
		const count = mesh.positions.length / 3;
		positions.set(mesh.positions, vertex * 3);
		if (normals && mesh.normals) normals.set(mesh.normals, vertex * 3);
		if (colors && (mesh.colors ?? mesh.baseColor)) {
			const base = mesh.baseColor ?? [1, 1, 1];
			for (let i = 0; i < count; i += 1) {
				for (let c = 0; c < 3; c += 1) colors[(vertex + i) * 4 + c] = byte(base[c]! * (mesh.colors?.[i * 3 + c] ?? 1));
				colors[(vertex + i) * 4 + 3] = 255;
			}
		}
		const own = mesh.indices;
		const length = own?.length ?? count;
		for (let i = 0; i < length; i += 1) indices[corner + i] = vertex + (own ? own[i]! : i);
		vertex += count;
		corner += length;
	}
	return { positions, normals, indices, colors, color: null };
}

export function modelBatches(model: ModelPreview): ModelBatch[] {
	return model.meshes.length > MAX_BATCHES ? [merged(model.meshes)] : model.meshes.map(oneEach);
}

/** The three sides of every triangle, as pairs of vertices. */
export function edgeIndices(batch: Pick<ModelBatch, "positions" | "indices">): Uint32Array {
	const { indices } = batch;
	const corners = Math.floor((indices ? indices.length : batch.positions.length / 3) / 3) * 3;
	const out = new Uint32Array(corners * 2);
	for (let i = 0; i < corners; i += 3) {
		const a = indices ? indices[i]! : i;
		const b = indices ? indices[i + 1]! : i + 1;
		const c = indices ? indices[i + 2]! : i + 2;
		const at = i * 2;
		out[at] = a;
		out[at + 1] = b;
		out[at + 2] = b;
		out[at + 3] = c;
		out[at + 4] = c;
		out[at + 5] = a;
	}
	return out;
}

/** Every line of a drawing as x, y, x, y, whatever layer it is on. */
export function drawingSegments(drawing: DrawingPreview): Float32Array {
	let count = 0;
	for (const { starts, closed } of drawing.layers) {
		for (let i = 0; i < closed.length; i += 1) count += starts[i + 1]! - starts[i]! - (closed[i] ? 0 : 1);
	}
	const out = new Float32Array(count * 4);
	let at = 0;
	for (const { points, starts, closed } of drawing.layers) {
		for (let i = 0; i < closed.length; i += 1) {
			const first = starts[i]!;
			const last = starts[i + 1]! - 1;
			const add = (from: number, to: number) => {
				out[at] = points[from * 2]!;
				out[at + 1] = points[from * 2 + 1]!;
				out[at + 2] = points[to * 2]!;
				out[at + 3] = points[to * 2 + 1]!;
				at += 4;
			};
			for (let point = first; point < last; point += 1) add(point, point + 1);
			if (closed[i]) add(last, first);
		}
	}
	return out;
}
