/** The folder dialog for the period export, kept apart so the rules stay testable. */
import { dialog, type BrowserWindow } from "electron";
import type { AccountantExportQuery, AccountantExportResult } from "../../shared/types";
import * as periodExport from "./accountant-export";
import { periodBounds } from "./period";

/** Null when the dialog is cancelled, which is not an error. */
export async function exportPeriod(
	query: AccountantExportQuery,
	parent: BrowserWindow | null,
): Promise<AccountantExportResult | null> {
	// Refused before anybody is asked for a folder.
	periodBounds(query);
	const options: Electron.OpenDialogOptions = {
		title: "Choose where to save the export",
		properties: ["openDirectory", "createDirectory"],
	};
	const result = parent ? await dialog.showOpenDialog(parent, options) : await dialog.showOpenDialog(options);
	if (result.canceled || result.filePaths.length === 0) return null;
	return periodExport.writeZip(result.filePaths[0]!, query);
}
