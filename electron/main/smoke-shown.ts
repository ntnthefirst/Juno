/**
 * For `npm run smoke`. Never loaded outside it.
 *
 * The window keeps a sheet for every mode that has been opened and hides the
 * ones not on show (src/app/App.tsx), so the page holds rows, buttons and
 * previews no person can see. The walk asks what a person would: every script
 * it runs sees a `document` whose `querySelector` and `querySelectorAll` leave
 * out whatever a hidden sheet holds, with everything else passed through.
 *
 * It is done here, around the scripts, and not by patching the page, so the
 * application's own lookups run exactly as they do for a person.
 */
import type { WebContents } from "electron";

const SHOWN_DOCUMENT = `(() => {
	const real = window.document;
	// A sheet that is kept and not on show, and what React writes on the top
	// elements of anything else it hides, a portal out of a kept sheet included.
	const away = (element) => element.closest('main[data-screen]:not([data-shown]) *, [style*="display: none !important"]') !== null;
	return new Proxy(real, {
		get(target, property) {
			if (property === "querySelectorAll") return (selector) => [...target.querySelectorAll(selector)].filter((element) => !away(element));
			if (property === "querySelector") return (selector) => [...target.querySelectorAll(selector)].find((element) => !away(element)) ?? null;
			const value = target[property];
			return typeof value === "function" ? value.bind(target) : value;
		},
		set(target, property, value) {
			target[property] = value;
			return true;
		},
	});
})()`;

/** Makes every script run in `contents` from here on look only at what is on show. */
export function lookOnlyAtWhatIsShown(contents: WebContents): void {
	const run = contents.executeJavaScript.bind(contents);
	contents.executeJavaScript = (code: string, userGesture?: boolean) =>
		// A block, so the script's own value is still what comes back.
		run(`{ const document = ${SHOWN_DOCUMENT};\n${code}\n}`, userGesture);
}
