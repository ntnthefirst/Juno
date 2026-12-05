/**
 * What a ZIP holds, as a table of names and sizes, for its preview. Read from
 * the directory at the end of the file alone: nothing inside is inflated,
 * written out or opened, so a ZIP that unpacks to gigabytes, or one full of
 * programs, is as harmless to list as any other (security.md section 4).
 *
 * No Electron import, so every rule here is covered by a test.
 */
import type { PreviewSheet } from "../../shared/types";
import { isZipBytes, zipEntrySizes } from "./file-kind";

/** A size as a person reads it in a list: "820 bytes", "14.2 KB", "3.1 MB". */
export function readableSize(bytes: number): string {
	if (bytes < 1024) return bytes === 1 ? "1 byte" : `${bytes} bytes`;
	const units = ["KB", "MB", "GB", "TB"];
	let value = bytes / 1024;
	let unit = 0;
	while (value >= 1024 && unit < units.length - 1) {
		value /= 1024;
		unit += 1;
	}
	return `${value >= 100 ? Math.round(value) : value.toFixed(1)} ${units[unit]}`;
}

/** The ZIP's files as one sheet: a header, then a row per file, folders left out. Null when it is not a ZIP Juno can read. */
export function archiveSheet(bytes: Uint8Array, fileName: string, maxRows: number): PreviewSheet | null {
	if (!isZipBytes(bytes)) return null;
	const entries = zipEntrySizes(bytes);
	if (!entries) return null;
	const files = entries.filter((entry) => !entry.name.endsWith("/"));
	const rows = files.slice(0, maxRows).map((entry) => [entry.name, readableSize(entry.inflated)]);
	return {
		name: fileName.replace(/\.zip$/i, "") || "Archive",
		rows: [["Name", "Size"], ...rows],
		truncatedRows: files.length > maxRows,
		truncatedColumns: false,
		totalRows: files.length + 1,
	};
}
