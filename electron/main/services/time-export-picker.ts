/** The save dialog for the hours export, kept apart so the rules stay testable. */
import { dialog, type BrowserWindow } from "electron";
import { writeFileSync } from "node:fs";
import type { HoursExportQuery } from "../../shared/types";
import * as hours from "./time-export";

/** The path written, or null when the dialog is cancelled. */
export async function saveCsv(query: HoursExportQuery, parent: BrowserWindow | null): Promise<string | null> {
	const text = hours.exportCsv(query);
	const options: Electron.SaveDialogOptions = {
		defaultPath: `juno-hours-${query.from}-${query.to}.csv`,
		filters: [{ name: "CSV", extensions: ["csv"] }],
	};
	const result = parent ? await dialog.showSaveDialog(parent, options) : await dialog.showSaveDialog(options);
	if (result.canceled || !result.filePath) return null;
	writeFileSync(result.filePath, text, "utf8");
	return result.filePath;
}
