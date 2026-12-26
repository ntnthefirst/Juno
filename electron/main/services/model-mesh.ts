/**
 * What the 3D readers share: their limits, their one kind of error, growable
 * typed arrays, affine transforms and the last checks on a finished model.
 *
 * The file is a stranger's. A reader checks a count against the bytes that are
 * there before it allocates for it, and throws `ModelError` to stop.
 *
 * No Electron import.
 */
import type { ModelMesh, ModelPreview, ModelRefusal, ModelUnit, UpAxis } from "../../shared/model-preview";

export const MAX_MODEL_BYTES = 128 * 1024 * 1024;
export const MAX_TRIANGLES = 2_000_000;
export const MAX_VERTICES = 6_000_000;
export const MAX_MESHES = 20_000;
/** How deep glTF nodes and 3MF components may nest, and how many of them are walked. */
export const MAX_NODE_DEPTH = 64;
export const MAX_NODE_VISITS = 100_000;

export class ModelError extends Error {
	override name = "ModelError";
	constructor(readonly reason: ModelRefusal) {
		super(reason);
	}
}

export function fail(reason: ModelRefusal = "unreadable"): never {
	throw new ModelError(reason);
}

/** A number written as text. Anything that is not a finite number stops the read. */
export function finite(token: string | undefined): number {
	if (token === undefined || token === "") fail();
	const value = Number(token);
	if (!Number.isFinite(value)) fail();
	return value;
}

export function decodeUtf8(bytes: Uint8Array): string {
	const text = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength).toString("utf8");
	return text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
}

/** Calls `each` with every line, without first making an array of them all. */
export function forEachLine(text: string, each: (line: string) => void): void {
	let start = 0;
	while (start < text.length) {
		let end = text.indexOf("\n", start);
		if (end < 0) end = text.length;
		each(text.slice(start, text.charCodeAt(end - 1) === 13 ? end - 1 : end));
		start = end + 1;
	}
}

export class FloatList {
	private data = new Float32Array(3072);
	length = 0;

	push3(a: number, b: number, c: number): void {
		if (this.length + 3 > this.data.length) {
			const next = new Float32Array(this.data.length * 2);
			next.set(this.data);
			this.data = next;
		}
		this.data[this.length] = a;
		this.data[this.length + 1] = b;
		this.data[this.length + 2] = c;
		this.length += 3;
	}

	/** A copy of exactly the values pushed, with a buffer of its own. */
	take(): Float32Array {
		return this.data.slice(0, this.length);
	}
}

export class IndexList {
	private data = new Uint32Array(3072);
	length = 0;

	/** One triangle. Stops the read at the triangle limit. */
	triangle(a: number, b: number, c: number): void {
		if (this.length >= MAX_TRIANGLES * 3) fail("too-large");
		if (this.length + 3 > this.data.length) {
			const next = new Uint32Array(this.data.length * 2);
			next.set(this.data);
			this.data = next;
		}
		this.data[this.length] = a;
		this.data[this.length + 1] = b;
		this.data[this.length + 2] = c;
		this.length += 3;
	}

	take(vertexCount: number): Uint32Array {
		const out = this.data.slice(0, this.length);
		for (const index of out) if (index >= vertexCount) fail();
		return out;
	}
}

/** A 3 by 4 matrix in rows: x' = m0 x + m1 y + m2 z + m3, and so on. */
export type Affine = readonly number[];

export const IDENTITY: Affine = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0];

/** `child` applied first, then `parent`. */
export function compose(parent: Affine, child: Affine): Affine {
	const out = new Array<number>(12);
	for (let row = 0; row < 3; row += 1) {
		for (let column = 0; column < 4; column += 1) {
			let value = column === 3 ? parent[row * 4 + 3]! : 0;
			for (let k = 0; k < 3; k += 1) value += parent[row * 4 + k]! * child[k * 4 + column]!;
			out[row * 4 + column] = value;
		}
	}
	return out;
}

export function determinant(m: Affine): number {
	return (
		m[0]! * (m[5]! * m[10]! - m[6]! * m[9]!) -
		m[1]! * (m[4]! * m[10]! - m[6]! * m[8]!) +
		m[2]! * (m[4]! * m[9]! - m[5]! * m[8]!)
	);
}

export function transformPositions(source: Float32Array, m: Affine): Float32Array {
	const out = new Float32Array(source.length);
	for (let i = 0; i < source.length; i += 3) {
		const x = source[i]!;
		const y = source[i + 1]!;
		const z = source[i + 2]!;
		out[i] = m[0]! * x + m[1]! * y + m[2]! * z + m[3]!;
		out[i + 1] = m[4]! * x + m[5]! * y + m[6]! * z + m[7]!;
		out[i + 2] = m[8]! * x + m[9]! * y + m[10]! * z + m[11]!;
	}
	return out;
}

/** Normals go through the cofactor matrix, then back to unit length. */
export function transformNormals(source: Float32Array, m: Affine): Float32Array {
	const sign = determinant(m) < 0 ? -1 : 1;
	const c = [
		m[5]! * m[10]! - m[6]! * m[9]!,
		m[6]! * m[8]! - m[4]! * m[10]!,
		m[4]! * m[9]! - m[5]! * m[8]!,
		m[2]! * m[9]! - m[1]! * m[10]!,
		m[0]! * m[10]! - m[2]! * m[8]!,
		m[1]! * m[8]! - m[0]! * m[9]!,
		m[1]! * m[6]! - m[2]! * m[5]!,
		m[2]! * m[4]! - m[0]! * m[6]!,
		m[0]! * m[5]! - m[1]! * m[4]!,
	];
	const out = new Float32Array(source.length);
	for (let i = 0; i < source.length; i += 3) {
		const x = source[i]!;
		const y = source[i + 1]!;
		const z = source[i + 2]!;
		const nx = (c[0]! * x + c[1]! * y + c[2]! * z) * sign;
		const ny = (c[3]! * x + c[4]! * y + c[5]! * z) * sign;
		const nz = (c[6]! * x + c[7]! * y + c[8]! * z) * sign;
		const length = Math.hypot(nx, ny, nz) || 1;
		out[i] = nx / length;
		out[i + 1] = ny / length;
		out[i + 2] = nz / length;
	}
	return out;
}

/** A mirrored part has its triangles turned over, so they keep facing out. */
export function flipWinding(indices: Uint32Array): void {
	for (let i = 0; i + 2 < indices.length; i += 3) {
		const b = indices[i + 1]!;
		indices[i + 1] = indices[i + 2]!;
		indices[i + 2] = b;
	}
}

export function triangleCount(mesh: ModelMesh): number {
	return (mesh.indices ? mesh.indices.length : mesh.positions.length / 3) / 3;
}

/** Counts, bounds and the refusal of positions that are not numbers. */
export function finishModel(meshes: ModelMesh[], unit: ModelUnit | null, upAxis: UpAxis, skipped: number): ModelPreview {
	const min: [number, number, number] = [Infinity, Infinity, Infinity];
	const max: [number, number, number] = [-Infinity, -Infinity, -Infinity];
	let triangles = 0;
	let vertices = 0;
	const kept = meshes.filter((mesh) => triangleCount(mesh) >= 1);
	if (kept.length === 0) fail("empty");
	if (kept.length > MAX_MESHES) fail("too-large");
	for (const mesh of kept) {
		triangles += triangleCount(mesh);
		vertices += mesh.positions.length / 3;
		if (triangles > MAX_TRIANGLES || vertices > MAX_VERTICES) fail("too-large");
		const positions = mesh.positions;
		for (let i = 0; i < positions.length; i += 1) {
			const value = positions[i]!;
			// A number past what 32 bits hold becomes Infinity on the way in.
			if (!Number.isFinite(value)) fail();
			const axis = i % 3;
			if (value < min[axis]!) min[axis] = value;
			if (value > max[axis]!) max[axis] = value;
		}
		for (const extra of [mesh.normals, mesh.colors]) {
			if (extra) for (const value of extra) if (!Number.isFinite(value)) fail();
		}
	}
	return { meshes: kept, triangles, vertices, bounds: { min, max }, unit, upAxis, skipped };
}
