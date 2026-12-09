/**
 * Workbook streams for tests: BIFF records written by hand, with the offsets
 * of each sheet worked out, and a compound file around them.
 */
import { writeCompound } from "./cfb-fixtures";

export function record(id: number, data: number[] | Uint8Array): Uint8Array {
	const body = Array.from(data);
	return Uint8Array.from([id & 0xff, id >> 8, body.length & 0xff, body.length >> 8, ...body]);
}
export const u16 = (value: number) => [value & 0xff, value >> 8];
export const u32 = (value: number) => [value & 0xff, (value >> 8) & 0xff, (value >> 16) & 0xff, (value >>> 24) & 0xff];
export const f64 = (value: number) => Array.from(new Uint8Array(new Float64Array([value]).buffer));
export const join = (parts: Uint8Array[]) => Uint8Array.from(parts.flatMap((part) => Array.from(part)));

/** A string with a two byte length, compressed when every character fits in one byte. */
export function xlString(text: string, lengthBytes: 1 | 2 = 2): number[] {
	const wide = Array.from(text).some((char) => char.charCodeAt(0) > 255);
	const length = lengthBytes === 1 ? [text.length] : u16(text.length);
	const chars = wide ? Array.from(Buffer.from(text, "utf-16le")) : Array.from(Buffer.from(text, "latin1"));
	return [...length, wide ? 1 : 0, ...chars];
}

const bof = (type: number, version = 0x0600) => record(0x0809, [...u16(version), ...u16(type), 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]);
const eof = () => record(0x000a, []);
const xf = (format: number) => record(0x00e0, [0, 0, ...u16(format), ...new Array(16).fill(0)]);

export interface Book {
	sheets: { name: string; cells: Uint8Array[]; type?: number; state?: number }[];
	strings?: Uint8Array[];
	extra?: Uint8Array[];
	version?: number;
}

/** A workbook stream: globals, then each sheet's substream, with the offsets worked out. */
export function workbook(book: Book): Uint8Array {
	const formats = [record(0x041e, [...u16(164), ...xlString("yyyy\\-mm\\-dd")])];
	const xfs = [xf(0), xf(14), xf(164), xf(0), xf(21)];
	const sst = book.strings ?? [];
	function globals(offsets: number[]): Uint8Array {
		return join([
			bof(0x0005, book.version),
			record(0x0022, u16(0)),
			...(book.extra ?? []),
			...formats,
			...xfs,
			...sst,
			...book.sheets.map((sheet, index) =>
				record(0x0085, [...u32(offsets[index] ?? 0), sheet.state ?? 0, sheet.type ?? 0, ...xlString(sheet.name, 1)]),
			),
			eof(),
		]);
	}
	const size = globals([]).length;
	const bodies = book.sheets.map((sheet) => join([bof(0x0010), ...sheet.cells, eof()]));
	const offsets: number[] = [];
	let at = size;
	for (const body of bodies) {
		offsets.push(at);
		at += body.length;
	}
	return join([globals(offsets), ...bodies]);
}

export function file(stream: Uint8Array, name = "Workbook"): Uint8Array {
	return writeCompound([{ name, data: stream }]);
}

/** An `.xls` file whose one sheet holds these rows of text. */
export function xlsFile(rows: string[][], sheetName = "Blad1"): Uint8Array {
	const cells = rows.flatMap((row, r) =>
		row.map((text, c) => record(0x0204, [...u16(r), ...u16(c), ...u16(0), ...xlString(text)])),
	);
	return file(workbook({ sheets: [{ name: sheetName, cells }] }));
}

