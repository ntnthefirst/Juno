import { useSyncExternalStore } from "react";

/**
 * The widths the window changes shape at (decision 92). The names say what
 * the window has room for, so a component asks for "wide" rather than
 * repeating a number.
 *
 * wide     1280 and up: everything, with labels
 * medium   900 to 1279: modes as icons, side columns fold behind a button
 * narrow   760 to 899: one column at a time, the open item over its list
 * tiny     under 760: icons only, and the status bar shows dots and counts
 */
export type WindowWidth = "wide" | "medium" | "narrow" | "tiny";

export const WIDTH_BREAKS = { wide: 1280, medium: 900, narrow: 760 } as const;

export function widthClass(px: number): WindowWidth {
	if (px >= WIDTH_BREAKS.wide) return "wide";
	if (px >= WIDTH_BREAKS.medium) return "medium";
	if (px >= WIDTH_BREAKS.narrow) return "narrow";
	return "tiny";
}

function subscribe(onChange: () => void): () => void {
	window.addEventListener("resize", onChange);
	return () => window.removeEventListener("resize", onChange);
}

function read(): WindowWidth {
	return widthClass(window.innerWidth);
}

/** Which of the four shapes the window has room for, read again as it is resized. */
export function useWindowWidth(): WindowWidth {
	return useSyncExternalStore(subscribe, read, () => "wide");
}
