/**
 * The first element that matches and is on show, or null.
 *
 * A screen that is not on show is kept in the page, hidden, with whatever was
 * open on it: a preview, a side panel, a menu (App.tsx). A question such as
 * "is a dialog open" is about what a person can see and reach, so it is asked
 * here and never of the whole page, where a preview left open on Clients
 * would switch the keys off in Mail.
 */
export function findShown<E extends Element = Element>(selector: string): E | null {
	for (const element of document.querySelectorAll<E>(selector)) {
		if (element.checkVisibility()) return element;
	}
	return null;
}
