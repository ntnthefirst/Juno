/**
 * Sender logo channels. Thin: the rules are in ../services/sender-logos.ts.
 * There is no MCP tool: an agent never makes Juno fetch on its behalf.
 */
import { BrowserWindow, ipcMain } from "electron";
import * as logos from "../services/sender-logos";

export function announceSenderLogos(): void {
	for (const window of BrowserWindow.getAllWindows()) {
		if (!window.isDestroyed()) window.webContents.send("logos.changed");
	}
}

export function registerSenderLogosIpc(): void {
	ipcMain.handle("logos.settings", () => logos.settings());
	ipcMain.handle("logos.setEnabled", (_event, enabled: boolean) => logos.setEnabled(enabled === true));
	ipcMain.handle("logos.clear", () => logos.clear());
	ipcMain.handle("logos.forAddresses", (_event, addresses: string[]) => logos.forAddresses(addresses));
	ipcMain.handle("logos.forClients", (_event, ids: string[]) => logos.forClients(ids));
}
