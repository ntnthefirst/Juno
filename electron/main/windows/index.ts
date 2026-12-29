/**
 * The window registry, and the only place allowed to construct a window.
 *
 * Two rules it exists to enforce:
 *
 * 1. There is exactly one main window. A second one would be a second renderer
 *    against one SQLite file, with two caches of the same rows and no way to
 *    tell which is stale. A second launch, a dock click or a tray click focuses
 *    the window that exists instead of making another.
 * 2. Settings is a modal child, and so is the first-run setup. While either is
 *    open the operating system refuses input to the main window, so it has to
 *    be closed before the application is usable again. Asking for one twice
 *    focuses the one already open, and setup closes settings on its way in:
 *    two modal children of one parent fight over focus.
 *
 * Locking closes both children. They hold mail accounts and owner details, so
 * leaving either painted over a locked application would defeat the lock
 * (decision 15).
 */
import { app, BrowserWindow } from "electron";
import * as lock from "../services/lock";
import type { ChildClosedInfo, NewRecordKind, NewRecordPrefill, SettingsTarget, ShellRequest } from "../../shared/types";
import { createMainWindow } from "./main-window";
import { createNewRecordWindow } from "./new-record-window";
import { createSettingsWindow } from "./settings-window";
import { createSetupWindow } from "./setup-window";

let mainWindow: BrowserWindow | null = null;
let settingsWindow: BrowserWindow | null = null;
let setupWindow: BrowserWindow | null = null;
let newRecordWindow: BrowserWindow | null = null;
/** What the open new-record window is for and whether it saved, read when it closes. */
let newRecordKind: NewRecordKind | null = null;
let newRecordEditing = false;
let newRecordSaved = false;
let devMode = false;

/**
 * Setup cannot be dismissed, so the only close it honours is the one it asks
 * for itself through `closeSetupWindow`. Everything else, a click on the
 * caption button or Alt+F4, quits the application instead: an install that
 * walked away from the first run has no name and no business on it, and would
 * print both into a contract as a missing value.
 */
let setupCloseAllowed = false;
let quitting = false;
let quitHookInstalled = false;

const createdListeners = new Set<(window: BrowserWindow) => void>();

/** For things that draw on the main window, such as the taskbar badge, and must redo it for a new one. */
export function onMainWindowCreated(listener: (window: BrowserWindow) => void): void {
	createdListeners.add(listener);
}

export function openMainWindow(isDev: boolean): BrowserWindow {
	devMode = isDev;

	// A quit is the one thing allowed to take the setup window down with it. The
	// flag keeps this to one listener however often the window is asked for.
	if (!quitHookInstalled) {
		quitHookInstalled = true;
		app.on("before-quit", () => {
			quitting = true;
		});
	}

	if (mainWindow && !mainWindow.isDestroyed()) {
		focusMainWindow();
		return mainWindow;
	}

	mainWindow = createMainWindow(isDev);
	const created = mainWindow;
	for (const listener of createdListeners) listener(created);
	mainWindow.on("closed", () => {
		mainWindow = null;
	});

	lock.watchWindow(mainWindow);
	lock.onChange((state) => {
		if (!state.locked) return;
		// Both children hold owner details and mail accounts, so either one left
		// painted over a locked application would defeat the lock (decision 15).
		closeSettingsWindow();
		closeSetupWindow();
		closeNewRecordWindow(false);
	});

	return mainWindow;
}

/**
 * Something the main process wants the main window to do: show the Agent
 * screen, or start a note. Held until the renderer takes it, because a window
 * opened for the purpose has not mounted yet when the request is made.
 */
let pendingShell: ShellRequest | null = null;

/**
 * The window comes up either way. Locked, it shows the lock screen and the
 * request is dropped, so nothing a toast or the tray asked for runs behind it.
 */
export function requestShell(request: ShellRequest): void {
	const window = getMainWindow() ?? openMainWindow(devMode);
	focusMainWindow();
	if (lock.isLocked()) {
		pendingShell = null;
		return;
	}
	pendingShell = request;
	if (!window.webContents.isLoading()) window.webContents.send("window.shellRequest");
}

/** The renderer asks once it can act. Taking it clears it, so it runs once. */
export function takeShellRequest(): ShellRequest | null {
	const request = lock.isLocked() ? null : pendingShell;
	pendingShell = null;
	return request;
}

export function getMainWindow(): BrowserWindow | null {
	return mainWindow && !mainWindow.isDestroyed() ? mainWindow : null;
}

/** What `second-instance` and a dock activation both want. */
export function focusMainWindow(): void {
	const window = getMainWindow();
	if (!window) return;
	if (window.isMinimized()) window.restore();
	window.focus();

	// A modal child keeps the parent disabled, so focusing the parent alone
	// looks like a frozen application. Bring the thing actually taking input.
	const child = getSetupWindow() ?? getNewRecordWindow() ?? getSettingsWindow();
	if (child) child.focus();
}

/**
 * One of the modal children closed.
 *
 * Focus comes back by hand because the parent was disabled while the modal
 * lived, and on Windows it does not always return on its own. The event is
 * what the main window acts on: neither child has a channel back, so this is
 * how a setting changed in one of them, and setup finishing, reach the
 * application behind it (src/app/App.tsx).
 */
function childClosed(info: ChildClosedInfo = { created: null, changed: null }): void {
	const main = getMainWindow();
	// The children close with the main window when the app quits or an update
	// installs, so by then there is nothing left to tell.
	if (!main || main.webContents.isDestroyed()) return;
	main.focus();
	main.webContents.send("window.childClosed", info);
}

export function getSettingsWindow(): BrowserWindow | null {
	return settingsWindow && !settingsWindow.isDestroyed() ? settingsWindow : null;
}

export function isSettingsOpen(): boolean {
	return getSettingsWindow() !== null;
}

export function openSettingsWindow(section?: string, target: SettingsTarget | null = null): void {
	const existing = getSettingsWindow();
	if (existing) {
		// Already open, so the section cannot ride in the URL any more. Telling
		// the window rather than reloading it keeps whatever was half-typed.
		if (section) existing.webContents.send("settings.showSection", section, target);
		existing.focus();
		return;
	}

	const parent = getMainWindow();
	if (!parent) return;

	// Setup reaches settings for one thing, adding a mail account, and hands
	// over rather than stacking: one modal child of one parent at a time.
	closeSetupWindow();
	closeNewRecordWindow(false);

	settingsWindow = createSettingsWindow(parent, devMode, section, target);
	settingsWindow.on("closed", () => {
		settingsWindow = null;
		childClosed();
	});
}

export function closeSettingsWindow(): void {
	getSettingsWindow()?.close();
}

export function getSetupWindow(): BrowserWindow | null {
	return setupWindow && !setupWindow.isDestroyed() ? setupWindow : null;
}

export function isSetupOpen(): boolean {
	return getSetupWindow() !== null;
}

/**
 * The first run, in front of the application it configures. Settings is closed
 * first: two modal children of one parent fight over focus, and on Windows the
 * loser is not reliably the one the person is looking at.
 */
export function openSetupWindow(): void {
	const existing = getSetupWindow();
	if (existing) {
		existing.focus();
		return;
	}

	const parent = getMainWindow();
	if (!parent) return;

	closeSettingsWindow();
	closeNewRecordWindow(false);

	setupCloseAllowed = false;
	setupWindow = createSetupWindow(parent, devMode);
	setupWindow.on("close", (event) => {
		if (setupCloseAllowed || quitting) return;
		// Quitting rather than refusing outright: a window with a close button
		// that does nothing is worse than one that says what it does, and the
		// first step says this closes Juno.
		event.preventDefault();
		app.quit();
	});
	setupWindow.on("closed", () => {
		setupWindow = null;
		childClosed();
	});
}

/**
 * The one close setup honours. Called when the flow finishes, when settings
 * takes over for a mail account, and when the lock comes on.
 */
export function closeSetupWindow(): void {
	setupCloseAllowed = true;
	getSetupWindow()?.close();
}

export function getNewRecordWindow(): BrowserWindow | null {
	return newRecordWindow && !newRecordWindow.isDestroyed() ? newRecordWindow : null;
}

/**
 * A small window for making one event, client, project or reminder (decision
 * 60), or for editing one that exists (decision 109). Asking again while one is open replaces it: two modal children of one
 * parent fight over focus, and the newest request is the one meant.
 */
export function openNewRecordWindow(kind: NewRecordKind, prefill: NewRecordPrefill): void {
	const parent = getMainWindow();
	if (!parent) return;

	closeSettingsWindow();
	closeNewRecordWindow(false);

	newRecordKind = kind;
	newRecordEditing = prefill.editId !== undefined;
	newRecordSaved = false;
	const window = createNewRecordWindow(parent, devMode, kind, prefill);
	newRecordWindow = window;
	window.on("closed", () => {
		// A window replaced by a newer one must not tell the application it saved
		// something, and must not clear the state the newer one is using.
		if (newRecordWindow !== window) return;
		const saved = newRecordSaved ? newRecordKind : null;
		const editing = newRecordEditing;
		newRecordWindow = null;
		newRecordKind = null;
		newRecordSaved = false;
		childClosed({ created: editing ? null : saved, changed: editing ? saved : null });
	});
}

/** The form calls this when it is done. `saved` is true after a save. */
export function closeNewRecordWindow(saved: boolean): void {
	const window = getNewRecordWindow();
	if (!window) return;
	if (saved) newRecordSaved = true;
	window.close();
}

/** Which window a renderer call came from, so it can draw the right shell. */
export function windowKindOf(contents: Electron.WebContents): "main" | "settings" | "setup" {
	const window = BrowserWindow.fromWebContents(contents);
	if (window && window === getSetupWindow()) return "setup";
	return window && window === getSettingsWindow() ? "settings" : "main";
}
