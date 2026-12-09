/**
 * The cells of an Excel 97 to 2003 workbook (`.xls`, BIFF8), as rows of the
 * text each cell shows. Read for a preview, the same shape an `.xlsx` and an
 * `.ods` become.
 *
 * Only what a preview shows is read: the sheet names, the shared strings, and
 * the value of each cell (a formula shows the result it saved, and is never
 * calculated). Styles are read for one reason, to tell a date from a number.
 * Macros, charts and drawings are skipped over by their record length and
 * never looked at. A workbook with a password says so.
 *
 * No Electron import, so every rule here is covered by a test.
 */
import type { PreviewSheet } from "../../shared/types";
import { isCompoundBytes, readCompound } from "./cfb-read";

export const XLS_PROTECTED = "This workbook is protected with a password. Open it in Excel to see it.";
export const XLS_TOO_OLD = "This workbook is older than Excel 97, which Juno does not read. Open it in Excel to see it.";
export const XLS_UNREADABLE = "This workbook could not be read. Open it in Excel to see it.";

export interface XlsLimits {
	maxSheets: number;
	maxRows: number;
	maxColumns: number;
	maxCellCharacters: number;
}

export interface XlsResult {
	sheets: PreviewSheet[];
	truncatedSheets: boolean;
}

const BOF = 0x0809;
const EOF = 0x000a;
const CONTINUE = 0x003c;
const FILEPASS = 0x002f;
const DATEMODE = 0x0022;
const BOUNDSHEET = 0x0085;
const FORMAT = 0x041e;
const XF = 0x00e0;
const SST = 0x00fc;
const LABELSST = 0x00fd;
const LABEL = 0x0204;
const NUMBER = 0x0203;
const RK = 0x027e;
const MULRK = 0x00bd;
const BOOLERR = 0x0205;
const FORMULA = 0x0006;
const STRING = 0x0207;

const ERRORS: Record<number, string> = {
	0x00: "#NULL!",
	0x07: "#DIV/0!",
	0x0f: "#VALUE!",
	0x17: "#REF!",
	0x1d: "#NAME?",
	0x24: "#NUM!",
	0x2a: "#N/A",
};

interface BiffRecord {
	id: number;
	data: Uint8Array;
	next: number;
}

function recordAt(stream: Uint8Array, at: number): BiffRecord | null {
	if (at + 4 > stream.length) return null;
	const id = stream[at]! | (stream[at + 1]! << 8);
	const size = stream[at + 2]! | (stream[at + 3]! << 8);
	if (at + 4 + size > stream.length) return null;
	return { id, data: stream.subarray(at + 4, at + 4 + size), next: at + 4 + size };
}

function viewOf(data: Uint8Array): DataView {
	return new DataView(data.buffer, data.byteOffset, data.byteLength);
}

/** A string with its length first, as BIFF8 writes one (BOUNDSHEET, FORMAT, LABEL, STRING). */
function unicodeString(data: Uint8Array, at: number, lengthBytes: 1 | 2): string {
	const view = viewOf(data);
	if (at + lengthBytes + 1 > data.length) return "";
	const length = lengthBytes === 1 ? data[at]! : view.getUint16(at, true);
	const flags = data[at + lengthBytes]!;
	let start = at + lengthBytes + 1;
	if (flags & 0x08) start += 2;
	if (flags & 0x04) start += 4;
	const wide = (flags & 1) === 1;
	const end = Math.min(data.length, start + length * (wide ? 2 : 1));
	if (start >= end) return "";
	const body = data.subarray(start, end);
	return wide
		? new TextDecoder("utf-16le").decode(body.subarray(0, body.length - (body.length % 2)))
		: Buffer.from(body.buffer, body.byteOffset, body.byteLength).toString("latin1");
}

/** The shared string table, which a long one splits over CONTINUE records. */
function sharedStrings(pieces: Uint8Array[]): string[] {
	const strings: string[] = [];
	if (pieces.length === 0 || pieces[0]!.length < 8) return strings;
	const first = viewOf(pieces[0]!);
	const unique = first.getUint32(4, true);
	let piece = 0;
	let pos = 8;
	const total = pieces.reduce((sum, item) => sum + item.length, 0);

	/** Moves to the next piece when this one is used up. False when there is none. */
	function settle(): boolean {
		while (piece < pieces.length && pos >= pieces[piece]!.length) {
			piece += 1;
			pos = 0;
		}
		return piece < pieces.length;
	}
	function byte(): number {
		if (!settle()) return 0;
		return pieces[piece]![pos++]!;
	}
	function skip(count: number): void {
		let left = count;
		while (left > 0 && settle()) {
			const step = Math.min(left, pieces[piece]!.length - pos);
			pos += step;
			left -= step;
		}
	}
	function characters(count: number, wideAtStart: boolean): string {
		let wide = wideAtStart;
		let left = count;
		let out = "";
		while (left > 0) {
			if (pos >= pieces[piece]!.length) {
				// A string that goes on in the next record starts it again with a flag byte.
				piece += 1;
				pos = 0;
				if (piece >= pieces.length) break;
				wide = (byte() & 1) === 1;
				continue;
			}
			const room = pieces[piece]!.length - pos;
			const take = Math.min(left, Math.floor(room / (wide ? 2 : 1)));
			if (take === 0) {
				pos = pieces[piece]!.length;
				continue;
			}
			const body = pieces[piece]!.subarray(pos, pos + take * (wide ? 2 : 1));
			out += wide
				? new TextDecoder("utf-16le").decode(body)
				: Buffer.from(body.buffer, body.byteOffset, body.byteLength).toString("latin1");
			pos += body.length;
			left -= take;
		}
		return out;
	}

	for (let index = 0; index < unique && strings.length < total; index += 1) {
		if (!settle()) break;
		const low = byte();
		const high = byte();
		const length = low | (high << 8);
		const flags = byte();
		let runs = 0;
		let extra = 0;
		if (flags & 0x08) runs = byte() | (byte() << 8);
		if (flags & 0x04) extra = byte() | (byte() << 8) | (byte() << 16) | (byte() * 0x1000000);
		if (length > total) break;
		strings.push(characters(length, (flags & 1) === 1));
		skip(runs * 4);
		skip(extra);
	}
	return strings;
}

/* ---------------------------------------------------------------- numbers */

function rkValue(raw: number): number {
	let value: number;
	if (raw & 2) {
		value = raw >> 2;
	} else {
		const holder = new DataView(new ArrayBuffer(8));
		holder.setUint32(4, (raw & 0xfffffffc) >>> 0, true);
		value = holder.getFloat64(0, true);
	}
	return raw & 1 ? value / 100 : value;
}

function numberText(value: number): string {
	if (!Number.isFinite(value)) return "";
	if (Number.isInteger(value) && Math.abs(value) < 1e15) return String(value);
	return String(Number(value.toPrecision(15)));
}

type DateKind = "date" | "time" | "datetime" | null;

/** What a number format makes of a number, judged from its code: a date, a time, both or neither. */
function classifyFormat(code: string): DateKind {
	const stripped = code
		.replace(/"[^"]*"/g, "")
		.replace(/\[[^\]]*\]/g, (part) => (/^\[(h+|m+|s+)\]$/i.test(part) ? part.slice(1, 2) : ""))
		.replace(/\\./g, "")
		.replace(/[_*]./g, "")
		.toLowerCase();
	const hasTime = /[hs]/.test(stripped) || /am\/pm|a\/p/.test(stripped);
	const hasDate = /[dy]/.test(stripped) || (!hasTime && /m/.test(stripped));
	if (hasDate && hasTime) return "datetime";
	if (hasDate) return "date";
	return hasTime ? "time" : null;
}

function builtinFormat(id: number): DateKind {
	if (id >= 14 && id <= 17) return "date";
	if (id >= 18 && id <= 21) return "time";
	if (id === 22) return "datetime";
	if (id >= 45 && id <= 47) return "time";
	return null;
}

function dateText(value: number, kind: Exclude<DateKind, null>, system1904: boolean): string {
	if (!Number.isFinite(value) || value < 0 || value > 2958465) return numberText(value);
	const days = Math.floor(value);
	const seconds = Math.round((value - days) * 86400);
	// 1900 is counted as a leap year in the 1900 system, so the serial numbers before 61 are a day later.
	const epoch = system1904 ? Date.UTC(1904, 0, 1) : days < 61 ? Date.UTC(1899, 11, 31) : Date.UTC(1899, 11, 30);
	const iso = new Date(epoch + days * 86_400_000 + seconds * 1000).toISOString();
	if (kind === "date") return iso.slice(0, 10);
	if (kind === "time") return iso.slice(11, 19);
	return `${iso.slice(0, 10)} ${iso.slice(11, 16)}`;
}

/* ------------------------------------------------------------------- read */

export function readXls(bytes: Uint8Array, limits: XlsLimits): XlsResult {
	if (!isCompoundBytes(bytes)) throw new Error(XLS_UNREADABLE);
	const compound = readCompound(bytes);
	const stream = compound.read("Workbook") ?? compound.read("Book");
	if (!stream) {
		if (compound.read("EncryptedPackage")) throw new Error(XLS_PROTECTED);
		throw new Error(XLS_UNREADABLE);
	}
	const firstBof = recordAt(stream, 0);
	if (!firstBof || firstBof.id !== BOF || firstBof.data.length < 4) throw new Error(XLS_UNREADABLE);
	if (viewOf(firstBof.data).getUint16(0, true) !== 0x0600) throw new Error(XLS_TOO_OLD);

	let system1904 = false;
	const formats = new Map<number, DateKind>();
	const xfFormats: number[] = [];
	const sheetsFound: { name: string; at: number }[] = [];
	let strings: string[] = [];

	// The workbook's globals: up to the EOF that ends them.
	let at = firstBof.next;
	for (let record = recordAt(stream, at); record; record = recordAt(stream, at)) {
		at = record.next;
		const view = viewOf(record.data);
		if (record.id === EOF) break;
		if (record.id === FILEPASS) throw new Error(XLS_PROTECTED);
		if (record.id === DATEMODE && record.data.length >= 2) system1904 = view.getUint16(0, true) === 1;
		else if (record.id === BOUNDSHEET && record.data.length >= 8) {
			const state = record.data[4]! & 3;
			const type = record.data[5]!;
			// A worksheet that is not very hidden. Charts and macro sheets hold no cells.
			if (type === 0 && state !== 2) sheetsFound.push({ name: unicodeString(record.data, 6, 1), at: view.getUint32(0, true) });
		} else if (record.id === FORMAT && record.data.length >= 5) {
			formats.set(view.getUint16(0, true), classifyFormat(unicodeString(record.data, 2, 2)));
		} else if (record.id === XF && record.data.length >= 4) {
			xfFormats.push(view.getUint16(2, true));
		} else if (record.id === SST) {
			const pieces = [record.data];
			for (let next = recordAt(stream, at); next && next.id === CONTINUE; next = recordAt(stream, at)) {
				pieces.push(next.data);
				at = next.next;
			}
			strings = sharedStrings(pieces);
		}
	}
	if (sheetsFound.length === 0) throw new Error(XLS_UNREADABLE);

	function kindOf(xf: number): DateKind {
		const id = xfFormats[xf];
		if (id === undefined) return null;
		return formats.has(id) ? formats.get(id)! : builtinFormat(id);
	}

	const sheets: PreviewSheet[] = [];
	for (const found of sheetsFound.slice(0, limits.maxSheets)) {
		const grid: string[][] = [];
		let lastRow = -1;
		let truncatedColumns = false;
		let waiting: { row: number; column: number } | null = null;

		function put(row: number, column: number, text: string): void {
			if (text === "") return;
			const shown = text.length > limits.maxCellCharacters ? `${text.slice(0, limits.maxCellCharacters)}...` : text;
			if (row > lastRow) lastRow = row;
			if (row >= limits.maxRows) return;
			if (column >= limits.maxColumns) {
				truncatedColumns = true;
				return;
			}
			const cells = (grid[row] ??= []);
			while (cells.length <= column) cells.push("");
			cells[column] = shown;
		}
		function putNumber(row: number, column: number, xf: number, value: number): void {
			const kind = kindOf(xf);
			put(row, column, kind ? dateText(value, kind, system1904) : numberText(value));
		}

		let depth = 0;
		for (let position = found.at, record = recordAt(stream, position); record; record = recordAt(stream, position)) {
			position = record.next;
			const data = record.data;
			const view = viewOf(data);
			if (record.id === BOF) {
				depth += 1;
				continue;
			}
			if (record.id === EOF) {
				depth -= 1;
				if (depth <= 0) break;
				continue;
			}
			// Only the sheet's own cells, not those of a chart drawn inside it.
			if (depth !== 1) continue;
			if (record.id === STRING && waiting) {
				put(waiting.row, waiting.column, unicodeString(data, 0, 2));
				waiting = null;
				continue;
			}
			if (data.length < 6) continue;
			const row = view.getUint16(0, true);
			const column = view.getUint16(2, true);
			const xf = view.getUint16(4, true);
			switch (record.id) {
				case LABELSST:
					if (data.length >= 10) put(row, column, strings[view.getUint32(6, true)] ?? "");
					break;
				case LABEL:
					put(row, column, unicodeString(data, 6, 2));
					break;
				case NUMBER:
					if (data.length >= 14) putNumber(row, column, xf, view.getFloat64(6, true));
					break;
				case RK:
					if (data.length >= 10) putNumber(row, column, xf, rkValue(view.getUint32(6, true)));
					break;
				case MULRK: {
					// The row, the first column, then six bytes a cell, then the last column.
					const count = Math.floor((data.length - 6) / 6);
					for (let index = 0; index < count; index += 1) {
						const cell = 4 + index * 6;
						putNumber(row, column + index, view.getUint16(cell, true), rkValue(view.getUint32(cell + 2, true)));
					}
					break;
				}
				case BOOLERR:
					if (data.length >= 8) {
						put(row, column, data[7] ? (ERRORS[data[6]!] ?? "#ERROR") : data[6] ? "TRUE" : "FALSE");
					}
					break;
				case FORMULA: {
					if (data.length < 14) break;
					// A result that is not a number says so in the top two bytes: 0xFFFF.
					if (view.getUint16(12, true) !== 0xffff) {
						putNumber(row, column, xf, view.getFloat64(6, true));
						break;
					}
					const type = data[6]!;
					if (type === 0) waiting = { row, column };
					else if (type === 1) put(row, column, data[8] ? "TRUE" : "FALSE");
					else if (type === 2) put(row, column, ERRORS[data[8]!] ?? "#ERROR");
					break;
				}
				default:
					break;
			}
		}

		const total = lastRow + 1;
		const rows: string[][] = [];
		for (let index = 0; index < Math.min(total, limits.maxRows); index += 1) {
			const cells = grid[index] ?? [];
			let end = cells.length;
			while (end > 0 && cells[end - 1] === "") end -= 1;
			rows.push(cells.slice(0, end));
		}
		sheets.push({
			name: found.name || `Sheet ${sheets.length + 1}`,
			rows,
			truncatedRows: total > limits.maxRows,
			truncatedColumns,
			totalRows: total,
		});
	}
	return { sheets, truncatedSheets: sheetsFound.length > limits.maxSheets };
}
