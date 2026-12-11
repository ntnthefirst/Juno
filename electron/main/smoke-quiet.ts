/**
 * For `npm run smoke`. Never loaded outside it.
 *
 * A smoke run opens the real windows, dozens of times in a demo walk, on the
 * machine somebody is working at. This keeps all of them out of sight: every
 * window is put past the edge of the last screen, is shown without being
 * activated, and has no button on the taskbar, so the run takes neither the
 * screen nor the keyboard.
 *
 * They are still shown, and not hidden or minimised, because a window that is
 * not shown is not composited and its screenshots would be stale. Chromium
 * would also notice that nothing of them is visible and stop drawing them; the
 * switches `scripts/smoke.mjs` starts Juno with turn that off.
 *
 * `JUNO_SMOKE_FRONT=1` skips all of this and puts the windows on the screen.
 */
import { app, screen, type BrowserWindow } from "electron";

/** Past the last screen, with room for a shadow and for a screen that is scaled. */
const MARGIN = 1000;

function park(window: BrowserWindow): void {
	const right = Math.max(...screen.getAllDisplays().map((display) => display.bounds.x + display.bounds.width));
	window.setPosition(right + MARGIN, 0);
}

/**
 * Tells the page it has the focus, which it needs for focus events and for the
 * keys a step presses, while the operating system keeps it where it was.
 */
async function believeFocused(window: BrowserWindow): Promise<void> {
	const { debugger: protocol } = window.webContents;
	if (protocol.isAttached()) return;
	protocol.attach();
	await protocol.sendCommand("Emulation.setFocusEmulationEnabled", { enabled: true });
}

/** Call before the first window. A window that is never shown is left alone. */
export function keepWindowsOutOfSight(): void {
	app.on("browser-window-created", (_event, window) => {
		const show = window.show.bind(window);
		window.focus = () => undefined;
		window.show = () => {
			// Not activatable also means no button on the taskbar.
			window.setFocusable(false);
			park(window);
			window.webContents.setAudioMuted(true);
			// Electron ignores showInactive for a modal window, which would leave
			// it hidden. One that cannot be activated does not take the focus
			// from an ordinary show either.
			if (window.isModal()) show();
			else window.showInactive();
			void believeFocused(window).catch((error: unknown) => {
				console.error(`Smoke: a window could not be told it has the focus: ${String(error)}`);
			});
		};
	});
}
