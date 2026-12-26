/**
 * A 3D model's triangles for its preview, from STL, OBJ, PLY, 3MF, glTF or GLB.
 * Each format has its own file beside this one; the limits are in
 * `model-mesh.ts`.
 *
 * Nothing is thrown at the caller: a file that cannot be drawn answers with the
 * reason. Parsing a large model takes seconds, so this belongs in the file
 * worker, not on the main process.
 *
 * No Electron import.
 */
import type { ModelFormat, ModelPreview, ModelReadResult } from "../../shared/model-preview";
import { read3mf } from "./model-3mf";
import { readGlb, readGltf } from "./model-gltf";
import { MAX_MODEL_BYTES, ModelError } from "./model-mesh";
import { readObj } from "./model-obj";
import { readPly } from "./model-ply";
import { readStl } from "./model-stl";

const READERS: Record<ModelFormat, (bytes: Uint8Array) => ModelPreview | Promise<ModelPreview>> = {
	stl: readStl,
	obj: readObj,
	ply: readPly,
	"3mf": read3mf,
	gltf: readGltf,
	glb: readGlb,
};

export async function readModel(bytes: Uint8Array, format: ModelFormat): Promise<ModelReadResult> {
	if (bytes.length === 0) return { ok: false, reason: "unreadable" };
	if (bytes.length > MAX_MODEL_BYTES) return { ok: false, reason: "too-large" };
	try {
		return { ok: true, model: await READERS[format](bytes) };
	} catch (error) {
		return { ok: false, reason: error instanceof ModelError ? error.reason : "unreadable" };
	}
}
