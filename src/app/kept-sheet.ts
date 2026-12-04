import type { CSSProperties } from "react";

/**
 * A sheet that is kept stays laid out.
 *
 * React hides what is inside a hidden `Activity` by writing `display: none`
 * on its outermost elements. For a screen that is the wrong way to be out of
 * sight: the browser throws away everything it worked out about an element
 * that is not displayed, so showing a list of five hundred rows again means
 * laying all of it out again, a third of a second in which the window answers
 * nothing. That is the whole cost of coming back to a mode.
 *
 * A sheet says it wants to stay laid out by carrying `KEPT_SHEET` in its
 * style, and `keepSheetsLaidOut` makes the one write React does a no-op for
 * an element that carries it. The sheet hides itself instead, with
 * `content-visibility: hidden`, which takes it out of sight, out of reach and
 * out of the accessibility tree like `display: none` does, and keeps its
 * layout for the day it shows again. Everything else about a hidden
 * `Activity` is untouched: its effects stop and its updates wait.
 *
 * If React ever hides its children some other way, nothing breaks. The sheet
 * is hidden twice, and coming back to a mode is slow again, which the timing
 * run prints (`screen.again`).
 */
const MARK = "--kept-sheet";

/** The style of an element that hides itself when React would. */
export const KEPT_SHEET = { [MARK]: "1" } as CSSProperties;

/** Called once, before the first render. */
export function keepSheetsLaidOut(): void {
	const style = CSSStyleDeclaration.prototype;
	const setProperty = style.setProperty;
	style.setProperty = function (this: CSSStyleDeclaration, name: string, value: string | null, priority?: string) {
		if (name === "display" && value === "none" && this.getPropertyValue(MARK) !== "") return;
		setProperty.call(this, name, value, priority);
	};
}
