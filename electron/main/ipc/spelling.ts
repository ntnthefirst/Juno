/**
 * What the composer tells the spell checker while a message is written: that
 * it is open, which language the message is in, and which word a right click
 * landed on. Thin: main/spelling.ts does each.
 *
 * Not MCP tools, on purpose. They describe a window, the way the menu
 * channel does; an agent changes the settings through mail.writing.*.
 */
import { ipcMain } from "electron";
import { atPointer, composerOpened, useLanguage } from "../spelling";

export function registerSpellingIpc(): void {
	ipcMain.handle("spelling.composer", (event, open: boolean) => composerOpened(event.sender, open));
	ipcMain.handle("spelling.useLanguage", (_event, language: unknown) => useLanguage(language));
	ipcMain.handle("spelling.atPointer", (event) => atPointer(event.sender));
}
