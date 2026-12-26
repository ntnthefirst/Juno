/**
 * STL, binary and ASCII. No unit and no colour; Z is up by custom. The stored
 * facet normals are often zero, so none are kept and the view derives them.
 */
import type { ModelPreview } from "../../shared/model-preview";
import { FloatList, MAX_TRIANGLES, decodeUtf8, fail, finishModel, finite, forEachLine } from "./model-mesh";

const HEADER = 84;
const FACET = 50;

function mesh(positions: Float32Array): ModelPreview {
	return finishModel(
		[{ name: null, positions, normals: null, indices: null, colors: null, baseColor: null }],
		null,
		"z",
		0,
	);
}

function looksAscii(bytes: Uint8Array): boolean {
	const head = decodeUtf8(bytes.subarray(0, 512)).trimStart();
	return /^solid\b/i.test(head) && !head.includes("\0");
}

function readBinary(bytes: Uint8Array, count: number): ModelPreview {
	if (count === 0) fail("empty");
	if (count > MAX_TRIANGLES) fail("too-large");
	const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
	const positions = new Float32Array(count * 9);
	for (let facet = 0; facet < count; facet += 1) {
		const at = HEADER + facet * FACET + 12;
		for (let i = 0; i < 9; i += 1) positions[facet * 9 + i] = view.getFloat32(at + i * 4, true);
	}
	return mesh(positions);
}

function readAscii(text: string): ModelPreview {
	const positions = new FloatList();
	let inLoop = 0;
	let closed = false;
	forEachLine(text, (line) => {
		const words = line.trim().split(/\s+/);
		const word = words[0]!.toLowerCase();
		if (word === "vertex") {
			inLoop += 1;
			if (inLoop > 3) fail();
			if (positions.length >= MAX_TRIANGLES * 9) fail("too-large");
			positions.push3(finite(words[1]), finite(words[2]), finite(words[3]));
		} else if (word === "endloop") {
			if (inLoop !== 3) fail();
			inLoop = 0;
		} else if (word === "solid") {
			closed = false;
		} else if (word === "endsolid") {
			closed = true;
		}
	});
	// A file without its last line was cut short.
	if (!closed || inLoop !== 0 || positions.length % 9 !== 0) fail();
	return mesh(positions.take());
}

export function readStl(bytes: Uint8Array): ModelPreview {
	const count =
		bytes.length >= HEADER ? new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength).getUint32(80, true) : null;
	// A binary file may begin with "solid" too, so the size decides first.
	if (count !== null && HEADER + count * FACET === bytes.length) return readBinary(bytes, count);
	if (looksAscii(bytes)) return readAscii(decodeUtf8(bytes));
	// Some writers leave bytes after the last facet. Fewer than promised is a cut file.
	if (count !== null && HEADER + count * FACET < bytes.length && count > 0) return readBinary(bytes, count);
	fail();
}
