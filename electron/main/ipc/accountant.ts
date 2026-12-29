/** Accountant channels. Thin: the rules live in ../services/accountant.ts. */
import { BrowserWindow, ipcMain } from "electron";
import type { AccountantExportQuery, AccountantSettingsPatch, AccountantSources } from "../../shared/types";
import * as accountant from "../services/accountant";
import * as picker from "../services/accountant-export-picker";
import * as handoffs from "../services/accountant-handoffs";

export function registerAccountantIpc(): void {
	ipcMain.handle("accountant.getSettings", () => accountant.getSettings());
	ipcMain.handle("accountant.setSettings", (_event, patch: AccountantSettingsPatch) => accountant.setSettings(patch));
	ipcMain.handle("accountant.send", (_event, sources: AccountantSources) => accountant.send(sources));
	ipcMain.handle("accountant.listHandoffs", (_event, documentId: string) => handoffs.listForDocument(documentId));
	ipcMain.handle("accountant.exportPeriod", (event, query: AccountantExportQuery) =>
		picker.exportPeriod(query, BrowserWindow.fromWebContents(event.sender)),
	);
}
