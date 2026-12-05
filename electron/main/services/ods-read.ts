/**
 * The cells of an OpenDocument spreadsheet (`.ods`), from the `content.xml`
 * inside it, as rows of the text each cell shows. Read for a preview, the
 * same shape a workbook or a CSV becomes.
 *
 * LibreOffice writes a sheet's unused rows and columns as one row or cell
 * "repeated" a million times. A repeat is counted, never written out, and
 * what is read stops at the preview limits however large the count.
 *
 * No Electron import, so every rule here is covered by a test.
 */
import { Parser } from "htmlparser2";
import type { PreviewSheet } from "../../shared/types";

export interface OdsLimits {
	maxSheets: number;
	maxRows: number;
	maxColumns: number;
	maxCellCharacters: number;
}

export interface OdsResult {
	sheets: PreviewSheet[];
	truncatedSheets: boolean;
}

function repeat(value: string | undefined): number {
	const count = Number.parseInt(value ?? "1", 10);
	return Number.isFinite(count) && count > 0 ? count : 1;
}

function trimRow(row: string[]): string[] {
	let end = row.length;
	while (end > 0 && row[end - 1] === "") end -= 1;
	return row.slice(0, end);
}

export function readOdsContent(xml: string, limits: OdsLimits): OdsResult {
	const sheets: PreviewSheet[] = [];
	let truncatedSheets = false;
	let sheet: (PreviewSheet & { pendingEmpty: number }) | null = null;
	let skippingSheet = false;
	let row: string[] | null = null;
	let rowRepeat = 1;
	let rowHasText = false;
	let cell: { text: string; repeat: number; date: string | null } | null = null;
	let paragraphs = 0;
	let rowsSeen = 0;

	function endSheet() {
		if (!sheet) return;
		sheets.push({
			name: sheet.name,
			rows: sheet.rows,
			truncatedRows: sheet.truncatedRows,
			truncatedColumns: sheet.truncatedColumns,
			totalRows: rowsSeen,
		});
		sheet = null;
	}

	const parser = new Parser(
		{
			onopentag(name, attributes) {
				if (name === "table:table") {
					if (sheets.length >= limits.maxSheets) {
						truncatedSheets = true;
						skippingSheet = true;
						return;
					}
					skippingSheet = false;
					rowsSeen = 0;
					sheet = {
						name: attributes["table:name"] ?? `Sheet ${sheets.length + 1}`,
						rows: [],
						truncatedRows: false,
						truncatedColumns: false,
						totalRows: 0,
						pendingEmpty: 0,
					};
					return;
				}
				if (skippingSheet || !sheet) return;
				if (name === "table:table-row") {
					row = [];
					rowRepeat = repeat(attributes["table:number-rows-repeated"]);
					rowHasText = false;
					return;
				}
				if (!row) return;
				if (name === "table:table-cell" || name === "table:covered-table-cell") {
					cell = {
						text: "",
						repeat: repeat(attributes["table:number-columns-repeated"]),
						date: attributes["office:date-value"]?.slice(0, 10) ?? null,
					};
					paragraphs = 0;
					return;
				}
				if (!cell) return;
				if (name === "text:p") {
					if (paragraphs > 0) cell.text += "\n";
					paragraphs += 1;
				} else if (name === "text:s") {
					cell.text += " ".repeat(Math.min(repeat(attributes["text:c"]), 100));
				} else if (name === "text:tab") {
					cell.text += "\t";
				} else if (name === "text:line-break") {
					cell.text += "\n";
				}
			},
			ontext(text) {
				if (cell && !skippingSheet) cell.text += text;
			},
			onclosetag(name) {
				if (name === "table:table") {
					if (!skippingSheet) endSheet();
					skippingSheet = false;
					return;
				}
				if (skippingSheet || !sheet) return;
				if ((name === "table:table-cell" || name === "table:covered-table-cell") && cell && row) {
					const shown = cell.date ?? cell.text;
					const value = shown.length > limits.maxCellCharacters ? `${shown.slice(0, limits.maxCellCharacters)}...` : shown;
					if (value !== "") rowHasText = true;
					for (let index = 0; index < cell.repeat; index += 1) {
						if (row.length >= limits.maxColumns) {
							if (value !== "") sheet.truncatedColumns = true;
							break;
						}
						row.push(value);
					}
					cell = null;
					return;
				}
				if (name === "table:table-row" && row) {
					const cells = trimRow(row);
					// Empty rows count only once something follows them, so the
					// million blank rows at the end of a sheet are not a sheet.
					if (!rowHasText) {
						sheet.pendingEmpty += rowRepeat;
					} else {
						const total = sheet.pendingEmpty + rowRepeat;
						// Counted, and written only as far as the limit: a repeat can be a million.
						for (let index = 0; index < total && sheet.rows.length < limits.maxRows; index += 1) {
							sheet.rows.push(index < sheet.pendingEmpty ? [] : [...cells]);
						}
						if (rowsSeen + total > limits.maxRows) sheet.truncatedRows = true;
						rowsSeen += total;
						sheet.pendingEmpty = 0;
					}
					row = null;
				}
			},
		},
		{ xmlMode: true, decodeEntities: true },
	);
	parser.write(xml);
	parser.end();
	endSheet();
	return { sheets, truncatedSheets };
}
