/** A colour as red, green and blue from 0 to 1. */
export type Rgb = [number, number, number];

/** A token's value, `#rgb` or `#rrggbb`, which is how brand/tokens.css writes every colour. Null for anything else. */
export function parseHex(value: string): Rgb | null {
	const digits = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(value.trim())?.[1];
	if (!digits) return null;
	const full = digits.length === 3 ? [...digits].map((digit) => digit + digit).join("") : digits;
	return [0, 2, 4].map((at) => Number.parseInt(full.slice(at, at + 2), 16) / 255) as Rgb;
}

/** What a colour token stands for on this element now, for what is drawn on a canvas and has no stylesheet. */
export function tokenColour(element: Element, token: `--${string}`): Rgb {
	return parseHex(getComputedStyle(element).getPropertyValue(token)) ?? [0.5, 0.5, 0.5];
}

export function luminance([r, g, b]: Rgb): number {
	return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/** Calls back each time the theme changes, by the setting or by the system. Returns what stops it. */
export function onThemeColours(changed: () => void): () => void {
	const observer = new MutationObserver(changed);
	observer.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });
	const scheme = window.matchMedia("(prefers-color-scheme: dark)");
	scheme.addEventListener("change", changed);
	return () => {
		observer.disconnect();
		scheme.removeEventListener("change", changed);
	};
}
