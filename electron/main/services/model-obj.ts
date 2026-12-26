/**
 * Wavefront OBJ: vertices, the vertex colours some scanners add after them, and
 * faces of any size cut into a fan of triangles. A material file (`.mtl`) is
 * another file and is never read; normals and texture coordinates are left
 * out. No unit; Y is up by custom.
 */
import type { ModelPreview } from "../../shared/model-preview";
import { FloatList, IndexList, MAX_VERTICES, decodeUtf8, fail, finishModel, finite, forEachLine } from "./model-mesh";

export function readObj(bytes: Uint8Array): ModelPreview {
	const positions = new FloatList();
	const colors = new FloatList();
	const indices = new IndexList();
	let skipped = 0;
	let carried = "";

	forEachLine(decodeUtf8(bytes), (raw) => {
		// A backslash at the end carries the line on.
		if (raw.endsWith("\\")) {
			carried += `${raw.slice(0, -1)} `;
			if (carried.length > 1_000_000) fail();
			return;
		}
		const words = (carried + raw).trim().split(/\s+/);
		carried = "";
		const word = words[0];
		if (word === "v") {
			if (positions.length >= MAX_VERTICES * 3) fail("too-large");
			positions.push3(finite(words[1]), finite(words[2]), finite(words[3]));
			if (words.length >= 7) colors.push3(finite(words[4]), finite(words[5]), finite(words[6]));
		} else if (word === "f") {
			const count = positions.length / 3;
			let first = -1;
			let previous = -1;
			let corners = 0;
			for (let i = 1; i < words.length; i += 1) {
				if (words[i]!.startsWith("#")) break;
				const written = finite(words[i]!.split("/")[0]);
				if (!Number.isInteger(written) || written === 0) fail();
				const index = written > 0 ? written - 1 : count + written;
				if (index < 0 || index >= MAX_VERTICES) fail();
				if (corners === 0) first = index;
				else if (corners >= 2) indices.triangle(first, previous, index);
				previous = index;
				corners += 1;
			}
			if (corners < 3) skipped += 1;
		} else if (word === "l" || word === "p" || word === "curv" || word === "surf") {
			skipped += 1;
		}
	});

	const vertexCount = positions.length / 3;
	return finishModel(
		[
			{
				name: null,
				positions: positions.take(),
				normals: null,
				indices: indices.take(vertexCount),
				// Only when every vertex has one.
				colors: colors.length > 0 && colors.length === positions.length ? colors.take() : null,
				baseColor: null,
			},
		],
		null,
		"y",
		skipped,
	);
}
