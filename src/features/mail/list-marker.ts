/**
 * The markers a list in a message can have. A marker is written on the list
 * itself as `list-style-type`, because the message leaves the app and a
 * stylesheet does not. Dot and numbers are what every mail client draws on a
 * list that says nothing, so those two are written as nothing.
 */
export type ListMarker = "dot" | "dash" | "check" | "numbers" | "letters";

type MarkerChoice = {
	id: ListMarker;
	name: string;
	/** What the marker looks like, shown at the right of its row. */
	sample: string;
	ordered: boolean;
	/** The value of `list-style-type`, or an empty string for the client's own. */
	type: string;
};

export const LIST_MARKERS: readonly MarkerChoice[] = [
	{ id: "dot", name: "Dot", sample: "•", ordered: false, type: "" },
	{ id: "dash", name: "Dash", sample: "-", ordered: false, type: '"- "' },
	{ id: "check", name: "Check", sample: "✓", ordered: false, type: '"✓ "' },
	{ id: "numbers", name: "Numbers", sample: "1. 2. 3.", ordered: true, type: "" },
	{ id: "letters", name: "Letters", sample: "a. b. c.", ordered: true, type: "lower-alpha" },
];

/** The marker a list shows, read from its own `list-style-type`, or null for one the menu does not offer. */
export function markerOf(ordered: boolean, type: string): ListMarker | null {
	// A browser hands a quoted marker back in either kind of quote.
	const own = type.trim().replace(/^'(.*)'$/, '"$1"');
	const usual = ordered ? ["decimal"] : ["disc", "circle", "square"];
	const wanted = usual.includes(own) ? "" : own === "lower-latin" ? "lower-alpha" : own;
	return LIST_MARKERS.find((marker) => marker.ordered === ordered && marker.type === wanted)?.id ?? null;
}
