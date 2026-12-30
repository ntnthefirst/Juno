/**
 * Calendar account channels. Thin: the rules are in
 * ../services/calendar-accounts.ts and ../services/caldav-sync.ts.
 *
 * `find` and `connect` carry an address and a password the person typed. The
 * password goes one way; nothing here hands one back.
 */
import { BrowserWindow, ipcMain } from "electron";
import type { CalendarAccountInput } from "../../shared/types";
import * as sync from "../services/caldav-sync";
import * as accounts from "../services/calendar-accounts";

export function announceCalendarAccounts(): void {
	for (const window of BrowserWindow.getAllWindows()) {
		if (!window.isDestroyed()) window.webContents.send("calendar.accounts.changed");
	}
}

export function registerCalendarAccountsIpc(): void {
	ipcMain.handle("calendar.accounts.list", () => accounts.list());
	ipcMain.handle("calendar.accounts.find", (_event, input: CalendarAccountInput) => accounts.find(input));
	ipcMain.handle("calendar.accounts.connect", (_event, input: CalendarAccountInput, ticked: string[]) =>
		sync.connectAccount(input, ticked),
	);
	ipcMain.handle("calendar.accounts.sync", (_event, id: string) => sync.syncAccount(id));
	ipcMain.handle("calendar.accounts.setSynced", (_event, calendarId: string, synced: boolean) =>
		sync.setCalendarSynced(calendarId, synced),
	);
	ipcMain.handle("calendar.accounts.changePassword", (_event, id: string, password: string) =>
		sync.changeAccountPassword(id, password),
	);
	ipcMain.handle("calendar.accounts.remove", (_event, id: string, keepEvents: boolean) =>
		accounts.remove(id, { keepEvents }),
	);
	ipcMain.handle("calendar.accounts.seenNotice", (_event, eventId: string) => accounts.seenNotice(eventId));
}
