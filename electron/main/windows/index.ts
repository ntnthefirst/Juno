/**
 * The window registry, and the only place allowed to construct a window.
 *
 * Two rules it exists to enforce:
 *
 * 1. There is exactly one main window. A second one would be a second renderer
 *    against one SQLite file, with two caches of the same rows and no way to
 *    tell which is stale. A second launch, a dock click or a tray click focuses
 *    the window that exists instead of making another.
 * 2. Settings is a modal child, and so is the small window that makes or edits a
 *    record. While either is open the operating system refuses input to the
 *    main window, so it has to be closed before the application is usable
 *    again. There is one at a time: two modal children of one parent fight
 *    over focus.
 *
 * Locking closes both children. They hold mail accounts and owner details, so
 * leaving either painted over a locked application would defeat the lock
 * (decision 15).
 */
import { BrowserWindow } from "electron";
import * as lock from "../services/lock";
import type { ChildClosedInfo, NewRecordKind, NewRecordPrefill, SettingsTarget, ShellRequest } from "../../shared/types";
import { createMainWindow } from "./main-window";
import { createNewRecordWindow } from "./new-record-window";
import { createSettingsWindow } from "./settings-window";

let mainWindow: BrowserWindow | null = null;
let settingsWindow: BrowserWindow | null = null;
let newRecordWindow: BrowserWindow | null = null;
/** What the open new-record window is for and whether it saved, read when it closes. */
let newRecordKind: NewRecordKind | null = null;
let newRecordEditing = false;
let newRecordSaved = false;
let devMode = false;

const createdListeners = new Set<(window: BrowserWindow) => void>();

/** For things that draw on the main window, such as the taskbar badge, and must redo it for a new one. */
export function onMainWindowCreated(listener: (window: BrowserWindow) => void): void {
	createdListeners.add(listener);
}

export function openMainWindow(isDev: boolean): BrowserWindow {
	devMode = isDev;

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
	const child = getNewRecordWindow() ?? getSettingsWindow();
	if (child) child.focus();
}

/**
 * One of the modal children closed.
 *
 * Focus comes back by hand because the parent was disabled while the modal
 * lived, and on Windows it does not always return on its own. The event is
 * what the main window acts on: neither child has a channel back, so this is
 * how a setting or a record changed in one of them reaches the application
 * behind it (src/app/App.tsx).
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
export function windowKindOf(contents: Electron.WebContents): "main" | "settings" {
	const window = BrowserWindow.fromWebContents(contents);
	return window && window === getSettingsWindow() ? "settings" : "main";
}
