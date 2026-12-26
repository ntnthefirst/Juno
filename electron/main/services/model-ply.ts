/**
 * PLY, ASCII and binary in either byte order: a header that declares elements
 * and their properties, then their rows. Vertices with their normals and
 * colours and the faces are read; other elements are stepped over. A point
 * cloud has no faces and is reported as empty. No unit; Z is taken as up.
 */
import type { ModelPreview } from "../../shared/model-preview";
import { FloatList, IndexList, MAX_TRIANGLES, MAX_VERTICES, decodeUtf8, fail, finishModel } from "./model-mesh";

const MAX_HEADER_BYTES = 64 * 1024;
const MAX_ELEMENTS = 32;
const MAX_PROPERTIES = 128;
/** Rows of an element Juno does not draw, counted over the whole file. */
const MAX_ROWS = 20_000_000;

type Scalar = "i8" | "u8" | "i16" | "u16" | "i32" | "u32" | "f32" | "f64";

const TYPES: Record<string, Scalar> = {
	char: "i8",
	int8: "i8",
	uchar: "u8",
	uint8: "u8",
	short: "i16",
	int16: "i16",
	ushort: "u16",
	uint16: "u16",
	int: "i32",
	int32: "i32",
	uint: "u32",
	uint32: "u32",
	float: "f32",
	float32: "f32",
	double: "f64",
	float64: "f64",
};

const SIZES: Record<Scalar, number> = { i8: 1, u8: 1, i16: 2, u16: 2, i32: 4, u32: 4, f32: 4, f64: 8 };

interface Property {
	name: string;
	type: Scalar;
	/** Set for a list: the type of the length that comes before its items. */
	countType: Scalar | null;
}

interface Element {
	name: string;
	count: number;
	properties: Property[];
}

interface Header {
	format: "ascii" | "little" | "big";
	elements: Element[];
	/** Where the rows start, in bytes. */
	body: number;
}

function readHeader(bytes: Uint8Array): Header {
	const head = Buffer.from(bytes.buffer, bytes.byteOffset, Math.min(bytes.byteLength, MAX_HEADER_BYTES)).toString("latin1");
	const end = /end_header\r?\n/.exec(head);
	if (!head.startsWith("ply") || !end) fail();
	let format: Header["format"] | null = null;
	const elements: Element[] = [];
	for (const line of head.slice(0, end.index).split("\n")) {
		const words = line.trim().split(/\s+/);
		if (words[0] === "format") {
			if (words[1] === "ascii") format = "ascii";
			else if (words[1] === "binary_little_endian") format = "little";
			else if (words[1] === "binary_big_endian") format = "big";
			else fail();
		} else if (words[0] === "element") {
			const count = Number(words[2]);
			if (!words[1] || !Number.isInteger(count) || count < 0 || elements.length >= MAX_ELEMENTS) fail();
			elements.push({ name: words[1], count, properties: [] });
		} else if (words[0] === "property") {
			const element = elements[elements.length - 1];
			if (!element || element.properties.length >= MAX_PROPERTIES) fail();
			const list = words[1] === "list";
			const type = TYPES[words[list ? 3 : 1] ?? ""];
			const countType = list ? TYPES[words[2] ?? ""] : null;
			const name = words[list ? 4 : 2];
			if (!type || countType === undefined || !name) fail();
			element.properties.push({ name, type, countType });
		}
	}
	if (!format) fail();
	return { format, elements, body: end.index + end[0].length };
}

/** The rows, one value at a time. */
interface Source {
	next(type: Scalar): number;
	/** How many more values of this type the file could hold at most. */
	room(type: Scalar): number;
}

function binarySource(bytes: Uint8Array, start: number, little: boolean): Source {
	const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
	let at = start;
	return {
		room: (type) => Math.floor((bytes.byteLength - at) / SIZES[type]),
		next(type) {
			if (at + SIZES[type] > bytes.byteLength) fail();
			const from = at;
			at += SIZES[type];
			switch (type) {
				case "i8":
					return view.getInt8(from);
				case "u8":
					return view.getUint8(from);
				case "i16":
					return view.getInt16(from, little);
				case "u16":
					return view.getUint16(from, little);
				case "i32":
					return view.getInt32(from, little);
				case "u32":
					return view.getUint32(from, little);
				case "f32":
					return view.getFloat32(from, little);
				case "f64":
					return view.getFloat64(from, little);
			}
		},
	};
}

function asciiSource(text: string): Source {
	let at = 0;
	return {
		// A value takes a character and a space at the least.
		room: () => Math.floor((text.length - at + 1) / 2),
		next() {
			while (at < text.length && text.charCodeAt(at) <= 32) at += 1;
			let end = at;
			while (end < text.length && text.charCodeAt(end) > 32) end += 1;
			if (end === at) fail();
			const value = Number(text.slice(at, end));
			if (Number.isNaN(value)) fail();
			at = end;
			return value;
		},
	};
}

function colorScale(type: Scalar): number {
	if (type === "u8" || type === "i8") return 1 / 255;
	if (type === "u16" || type === "i16") return 1 / 65535;
	return 1;
}

export function readPly(bytes: Uint8Array): ModelPreview {
	const header = readHeader(bytes);
	const source =
		header.format === "ascii"
			? asciiSource(decodeUtf8(bytes.subarray(header.body)))
			: binarySource(bytes, header.body, header.format === "little");

	const positions = new FloatList();
	const normals = new FloatList();
	const colors = new FloatList();
	const indices = new IndexList();
	let skipped = 0;
	let rows = 0;

	for (const element of header.elements) {
		const { name, count, properties } = element;
		if (count === 0) continue;
		if (properties.length === 0) fail();
		if (name === "vertex" && count > MAX_VERTICES) fail("too-large");
		if (name === "face" && count > MAX_TRIANGLES) fail("too-large");
		rows += count;
		if (rows > MAX_ROWS) fail("too-large");
		// A header that promises more rows than the bytes can hold.
		const least = properties.reduce(
			(sum, p) => sum + (header.format === "ascii" ? 2 : SIZES[p.countType ?? p.type]),
			0,
		);
		const left = header.format === "ascii" ? source.room("u8") * 2 + 1 : source.room("u8");
		if (count * least > left) fail();

		const slot = (...names: string[]) => properties.findIndex((p) => p.countType === null && names.includes(p.name));
		const at = [slot("x"), slot("y"), slot("z")];
		const normalAt = [slot("nx"), slot("ny"), slot("nz")];
		const colorAt = [slot("red", "diffuse_red"), slot("green", "diffuse_green"), slot("blue", "diffuse_blue")];
		const isVertex = name === "vertex";
		const isFace = name === "face";
		if (isVertex && at.includes(-1)) fail();
		const hasNormals = isVertex && !normalAt.includes(-1);
		const hasColors = isVertex && !colorAt.includes(-1);
		if (name === "tristrips") skipped += count;

		const values = new Array<number>(properties.length).fill(0);
		for (let row = 0; row < count; row += 1) {
			for (let index = 0; index < properties.length; index += 1) {
				const property = properties[index]!;
				if (property.countType === null) {
					values[index] = source.next(property.type);
					continue;
				}
				const length = source.next(property.countType);
				if (!Number.isInteger(length) || length < 0 || length > source.room(property.type)) fail();
				const corners = isFace && (property.name === "vertex_indices" || property.name === "vertex_index");
				let first = 0;
				let previous = 0;
				for (let item = 0; item < length; item += 1) {
					const value = source.next(property.type);
					if (!corners) continue;
					if (!Number.isInteger(value) || value < 0 || value >= MAX_VERTICES) fail();
					if (item === 0) first = value;
					else if (item >= 2) indices.triangle(first, previous, value);
					previous = value;
				}
				if (corners && length < 3) skipped += 1;
			}
			if (!isVertex) continue;
			positions.push3(values[at[0]!]!, values[at[1]!]!, values[at[2]!]!);
			if (hasNormals) normals.push3(values[normalAt[0]!]!, values[normalAt[1]!]!, values[normalAt[2]!]!);
			if (hasColors) {
				colors.push3(
					values[colorAt[0]!]! * colorScale(properties[colorAt[0]!]!.type),
					values[colorAt[1]!]! * colorScale(properties[colorAt[1]!]!.type),
					values[colorAt[2]!]! * colorScale(properties[colorAt[2]!]!.type),
				);
			}
		}
	}

	const vertexCount = positions.length / 3;
	return finishModel(
		[
			{
				name: null,
				positions: positions.take(),
				normals: normals.length > 0 && normals.length === positions.length ? normals.take() : null,
				indices: indices.take(vertexCount),
				colors: colors.length > 0 && colors.length === positions.length ? colors.take() : null,
				baseColor: null,
			},
		],
		null,
		"z",
		skipped,
	);
}
