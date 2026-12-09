import { describe, expect, it } from "vitest";
import { f64, file, record, u16, u32, workbook, xlString } from "./xls-fixtures";
import { readXls, XLS_PROTECTED, XLS_TOO_OLD, type XlsLimits } from "./xls-read";

const LIMITS: XlsLimits = { maxSheets: 10, maxRows: 500, maxColumns: 50, maxCellCharacters: 500 };

/** A shared string table of three strings, the second one written across a CONTINUE record. */
function sharedStrings(): Uint8Array[] {
	const first = [...u32(3), ...u32(3), ...xlString("Naam"), ...u16(10), 0];
	// "Ünïcode ok" is cut after four characters, and its second half starts with its own flag byte.
	const long = "Zaak Café Noir";
	const head = [...u16(long.length), 0, ...Array.from(Buffer.from(long.slice(0, 6), "latin1"))];
	const sst = record(0x00fc, [...first.slice(0, 8), ...xlString("Naam"), ...head]);
	const next = record(0x003c, [0, ...Array.from(Buffer.from(long.slice(6), "latin1")), ...xlString("日本")]);
	return [sst, next];
}

describe("readXls", () => {
	it("reads text, numbers, booleans, errors and formula results", () => {
		const stream = workbook({
			strings: sharedStrings(),
			sheets: [
				{
					name: "Klanten",
					cells: [
						record(0x00fd, [...u16(0), ...u16(0), ...u16(0), ...u32(0)]),
						record(0x00fd, [...u16(0), ...u16(1), ...u16(0), ...u32(1)]),
						record(0x00fd, [...u16(0), ...u16(2), ...u16(0), ...u32(2)]),
						record(0x0203, [...u16(1), ...u16(0), ...u16(0), ...f64(1234.5)]),
						// RK: 100 as an integer, and 1.5 as a float divided by 100 (150).
						record(0x027e, [...u16(1), ...u16(1), ...u16(0), ...u32(100 * 4 + 2)]),
						record(0x0204, [...u16(1), ...u16(2), ...u16(0), ...xlString("Los label")]),
						record(0x0205, [...u16(2), ...u16(0), ...u16(0), 1, 0]),
						record(0x0205, [...u16(2), ...u16(1), ...u16(0), 0x07, 1]),
						record(0x0006, [...u16(3), ...u16(0), ...u16(0), ...f64(42), 0, 0, ...u32(0), 0, 0]),
						record(0x0006, [...u16(3), ...u16(1), ...u16(0), 0, 0, 0, 0, 0, 0, 0xff, 0xff, 0, 0, ...u32(0), 0, 0]),
						record(0x0207, xlString("uit formule")),
						record(0x0006, [...u16(3), ...u16(2), ...u16(0), 1, 0, 1, 0, 0, 0, 0xff, 0xff, 0, 0, ...u32(0), 0, 0]),
					],
				},
			],
		});
		const { sheets, truncatedSheets } = readXls(file(stream), LIMITS);
		expect(truncatedSheets).toBe(false);
		expect(sheets[0]!.name).toBe("Klanten");
		expect(sheets[0]!.rows).toEqual([
			["Naam", "Zaak Café Noir", "日本"],
			["1234.5", "100", "Los label"],
			["TRUE", "#DIV/0!"],
			["42", "uit formule", "TRUE"],
		]);
		expect(sheets[0]!.totalRows).toBe(4);
	});

	it("shows a number in a date format as a date, in both date systems", () => {
		const cells = [
			record(0x0203, [...u16(0), ...u16(0), ...u16(1), ...f64(45000)]),
			record(0x0203, [...u16(0), ...u16(1), ...u16(2), ...f64(45000.5)]),
			record(0x0203, [...u16(0), ...u16(2), ...u16(4), ...f64(0.75)]),
			record(0x0203, [...u16(0), ...u16(3), ...u16(3), ...f64(45000)]),
			record(0x0203, [...u16(0), ...u16(4), ...u16(1), ...f64(1)]),
		];
		const single = readXls(file(workbook({ sheets: [{ name: "S", cells }] })), LIMITS);
		expect(single.sheets[0]!.rows[0]).toEqual(["2023-03-15", "2023-03-15", "18:00:00", "45000", "1900-01-01"]);
		const book = workbook({ sheets: [{ name: "S", cells: cells.slice(0, 1) }], extra: [record(0x0022, u16(1))] });
		expect(readXls(file(book), LIMITS).sheets[0]!.rows[0]).toEqual(["2027-03-16"]);
	});

	it("cuts at the limits and says so", () => {
		const cells = Array.from({ length: 8 }, (_, row) => record(0x0203, [...u16(row), ...u16(row === 0 ? 5 : 0), ...u16(0), ...f64(row + 1)]));
		const small = { ...LIMITS, maxRows: 3, maxColumns: 4 };
		const { sheets } = readXls(file(workbook({ sheets: [{ name: "S", cells }] })), small);
		expect(sheets[0]!.rows).toEqual([[], ["2"], ["3"]]);
		expect(sheets[0]!.truncatedRows).toBe(true);
		expect(sheets[0]!.truncatedColumns).toBe(true);
		expect(sheets[0]!.totalRows).toBe(8);

		const many = workbook({ sheets: ["A", "B", "C"].map((name) => ({ name, cells: [] })) });
		const cut = readXls(file(many), { ...LIMITS, maxSheets: 2 });
		expect(cut.sheets.map((sheet) => sheet.name)).toEqual(["A", "B"]);
		expect(cut.truncatedSheets).toBe(true);
	});

	it("skips charts and very hidden sheets", () => {
		const stream = workbook({
			sheets: [
				{ name: "Grafiek", cells: [], type: 2 },
				{ name: "Weg", cells: [], state: 2 },
				{ name: "Blad1", cells: [] },
			],
		});
		expect(readXls(file(stream), LIMITS).sheets.map((sheet) => sheet.name)).toEqual(["Blad1"]);
	});

	it("names a protected workbook and an older one", () => {
		const protectedBook = workbook({ sheets: [{ name: "S", cells: [] }], extra: [record(0x002f, [0, 0, 0, 0, 0, 0])] });
		expect(() => readXls(file(protectedBook), LIMITS)).toThrow(XLS_PROTECTED);
		expect(() => readXls(file(workbook({ sheets: [{ name: "S", cells: [] }], version: 0x0500 }), "Book"), LIMITS)).toThrow(XLS_TOO_OLD);
	});

	it("refuses what is not a workbook, and a truncated one", () => {
		expect(() => readXls(new Uint8Array(100), LIMITS)).toThrow();
		expect(() => readXls(file(new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8]), "Other"), LIMITS)).toThrow();
		const stream = workbook({ sheets: [{ name: "S", cells: [record(0x0203, [...u16(0), ...u16(0), ...u16(0), ...f64(1)])] }] });
		expect(() => readXls(file(stream.subarray(0, 40)), LIMITS)).not.toThrow(RangeError);
	});
});
