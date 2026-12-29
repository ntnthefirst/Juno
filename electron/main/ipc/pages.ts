import { ipcMain } from "electron";
import type { PageInput, PagePatch } from "../../shared/types";
import * as pageActions from "../services/page-actions";
import * as pages from "../services/pages";

export function registerPagesIpc(): void {
	ipcMain.handle("pages.get", (_event, id: string) => pages.get(id));
	ipcMain.handle("pages.create", (_event, input?: PageInput) => pages.create(input));
	ipcMain.handle("pages.update", (_event, id: string, patch: PagePatch) => pages.update(id, patch));
	ipcMain.handle("pages.replaceText", (_event, id: string, find: string, replacement: string) =>
		pages.replaceText(id, find, replacement),
	);
	ipcMain.handle("pages.chooseImage", (_event, id: string) => pageActions.chooseImage(id));
	ipcMain.handle("pages.openLink", (_event, url: string) => pageActions.openLink(url));
}
