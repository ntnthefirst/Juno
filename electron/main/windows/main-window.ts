import { BrowserWindow } from "electron";
import { join } from "node:path";
import { hardenWindow, titleBarOptions, viewUrl, windowBackground, windowIcon } from "./chrome";

/**
 * The one application window. There is never a second: see windows/index.ts,
 * which owns that rule. Settings opens as a fixed modal child instead, so the
 * two cannot drift apart or edit the same record at once.
 */
/** The smallest the window goes. Every screen has to hold together at this size. */
export const MAIN_MIN = { width: 760, height: 520 };

/**
 * A smoke run can ask for another size (`JUNO_SMOKE_SIZE=560x520`), which is
 * how a screen is looked at in a small window. Never below the smallest.
 */
function startSize(): { width: number; height: number } {
	const asked = process.env.JUNO_SMOKE ? /^(\d{3,4})x(\d{3,4})$/.exec(process.env.JUNO_SMOKE_SIZE ?? "") : null;
	if (!asked) return { width: 1320, height: 860 };
	return { width: Math.max(MAIN_MIN.width, Number(asked[1])), height: Math.max(MAIN_MIN.height, Number(asked[2])) };
}

export function createMainWindow(isDev: boolean): BrowserWindow {
	const window = new BrowserWindow({
		...startSize(),
		minWidth: MAIN_MIN.width,
		minHeight: MAIN_MIN.height,
		show: false,
		icon: windowIcon(),
		backgroundColor: windowBackground(),
		...titleBarOptions(),
		webPreferences: {
			// dist-electron/main/windows -> dist-electron/preload.js
			preload: join(__dirname, "..", "..", "preload.js"),
			contextIsolation: true,
			nodeIntegration: false,
			sandbox: false,
			webviewTag: false,
			// Off in development too. A renderer that can reach the filesystem
			// through a dev-only escape hatch is a renderer nobody tested locked
			// down until the day it shipped.
			webSecurity: true,
		},
	});

	hardenWindow(window, isDev);

	window.once("ready-to-show", () => window.show());

	void window.loadURL(viewUrl(isDev, "main"));

	return window;
}
