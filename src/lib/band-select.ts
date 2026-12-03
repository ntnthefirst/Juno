import type { ListSelection } from "./list-selection";

/**
 * Selecting by dragging a rectangle out over the empty part of a list, as a
 * file manager does.
 *
 * The geometry is kept apart from the pointer handling so the rules can be
 * tested without a list to drag over: which rows a rectangle touches, and
 * what the selection becomes when those rows are added to what was held.
 */
export type Point = { x: number; y: number };
export type Box = { left: number; top: number; right: number; bottom: number };

/** How far the pointer travels before a press on empty space counts as a drag. */
export const BAND_SLOP = 4;
/** How near the edge of the list the pointer has to be for it to scroll. */
const EDGE = 28;
/** The most the list scrolls in one frame while the pointer is held at its edge. */
const MAX_SCROLL = 18;

/** The rectangle between where the drag began and where the pointer is. */
export function bandBox(from: Point, to: Point): Box {
	return {
		left: Math.min(from.x, to.x),
		top: Math.min(from.y, to.y),
		right: Math.max(from.x, to.x),
		bottom: Math.max(from.y, to.y),
	};
}

/** True when the two share any area. Touching edges do not count. */
export function boxesTouch(a: Box, b: Box): boolean {
	return a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;
}

/** The rows the rectangle touches, in the order they were given. */
export function bandHits(band: Box, rows: readonly { id: string; box: Box }[]): string[] {
	return rows.filter((row) => boxesTouch(band, row.box)).map((row) => row.id);
}

/**
 * What is selected while a rectangle is out: the rows it touches, added to
 * what was held when it began. The focus goes to the last row touched, and a
 * Shift run started afterwards begins at the first.
 */
export function bandSelection(base: readonly string[], hits: readonly string[], ordered: readonly string[]): ListSelection {
	const wanted = new Set([...base, ...hits]);
	const drawn = new Set(ordered);
	// Ids the list no longer draws keep their place at the front, as they do in a list that pages.
	const selected = [...base.filter((id) => !drawn.has(id)), ...ordered.filter((id) => wanted.has(id))];
	return {
		selected,
		anchor: hits[0] ?? base[0] ?? null,
		focus: hits.at(-1) ?? base.at(-1) ?? null,
	};
}

/** How far to scroll this frame, from how deep into the edge the pointer is. */
export function edgeScroll(pointerY: number, top: number, bottom: number): number {
	if (pointerY < top + EDGE) return -Math.ceil((Math.min(EDGE, top + EDGE - pointerY) / EDGE) * MAX_SCROLL);
	if (pointerY > bottom - EDGE) return Math.ceil((Math.min(EDGE, pointerY - (bottom - EDGE)) / EDGE) * MAX_SCROLL);
	return 0;
}

function scrollerOf(element: HTMLElement): HTMLElement | null {
	for (let node: HTMLElement | null = element; node; node = node.parentElement) {
		const overflow = getComputedStyle(node).overflowY;
		if ((overflow === "auto" || overflow === "scroll") && node.scrollHeight > node.clientHeight) return node;
	}
	return null;
}

/**
 * The rectangle itself. It is made here and not drawn by a component, because
 * it belongs to no list: it is on screen only while a button is down, and
 * every list that selects this way shows the same one.
 */
function bandElement(): HTMLElement {
	const band = document.createElement("div");
	band.setAttribute("data-band", "");
	band.setAttribute("aria-hidden", "true");
	band.style.position = "fixed";
	band.style.zIndex = "40";
	band.style.pointerEvents = "none";
	band.style.border = "1px solid var(--accent)";
	band.style.borderRadius = "var(--radius-sm)";
	band.style.background = "color-mix(in srgb, var(--accent) 12%, transparent)";
	document.body.appendChild(band);
	return band;
}

export type BandOptions = {
	/** The element that holds the rows. */
	holder: HTMLElement;
	/** Finds the rows inside it. */
	rowSelector: string;
	/** A row's id, from its element. */
	idOf: (row: HTMLElement) => string | null;
	/** The rows under the rectangle changed. */
	onChange: (ids: string[]) => void;
	/** The button came up. `dragged` is false when the press never became a drag. */
	onEnd: (dragged: boolean) => void;
};

/**
 * Follows a press on empty space until the button comes up. Nothing shows and
 * nothing is selected until the pointer has moved a little, so a plain click
 * on empty space stays a plain click.
 *
 * The start is kept in the list's own coordinates, not the window's, so the
 * rectangle keeps hold of where it began while the list scrolls under it.
 */
export function startBand(press: { clientX: number; clientY: number }, options: BandOptions): void {
	const { holder, rowSelector, idOf, onChange, onEnd } = options;
	const scroller = scrollerOf(holder);
	const scrolled = () => scroller?.scrollTop ?? 0;
	const from: Point = { x: press.clientX, y: press.clientY + scrolled() };
	let pointer: Point = { x: press.clientX, y: press.clientY };
	let band: HTMLElement | null = null;
	let frame: number | null = null;
	let last = "";
	const selectBefore = document.body.style.userSelect;

	function update() {
		if (!band) return;
		const offset = scrolled();
		const box = bandBox(from, { x: pointer.x, y: pointer.y + offset });
		const rows = Array.from(holder.querySelectorAll<HTMLElement>(rowSelector)).flatMap((row) => {
			const id = idOf(row);
			if (id === null) return [];
			const rect = row.getBoundingClientRect();
			return [{ id, box: { left: rect.left, right: rect.right, top: rect.top + offset, bottom: rect.bottom + offset } }];
		});
		const hits = bandHits(box, rows);
		const key = hits.join("\n");
		if (key !== last) {
			last = key;
			onChange(hits);
		}
		// Drawn in the window's coordinates, and kept inside the list it belongs to.
		const within = (scroller ?? holder).getBoundingClientRect();
		const left = Math.max(box.left, within.left);
		const right = Math.min(box.right, within.right);
		const top = Math.max(box.top - offset, within.top);
		const bottom = Math.min(box.bottom - offset, within.bottom);
		band.style.left = `${left}px`;
		band.style.top = `${top}px`;
		band.style.width = `${Math.max(0, right - left)}px`;
		band.style.height = `${Math.max(0, bottom - top)}px`;
	}

	function tick() {
		frame = requestAnimationFrame(tick);
		if (!scroller) return;
		const within = scroller.getBoundingClientRect();
		const by = edgeScroll(pointer.y, within.top, within.bottom);
		if (by === 0) return;
		const before = scroller.scrollTop;
		scroller.scrollTop = before + by;
		if (scroller.scrollTop !== before) update();
	}

	function onMove(event: MouseEvent) {
		pointer = { x: event.clientX, y: event.clientY };
		if (!band) {
			const travelled = Math.hypot(pointer.x - from.x, pointer.y + scrolled() - from.y);
			if (travelled < BAND_SLOP) return;
			band = bandElement();
			document.body.style.userSelect = "none";
			window.getSelection()?.removeAllRanges();
			frame = requestAnimationFrame(tick);
		}
		update();
	}

	function finish() {
		window.removeEventListener("mousemove", onMove);
		window.removeEventListener("mouseup", finish);
		window.removeEventListener("blur", finish);
		scroller?.removeEventListener("scroll", update);
		if (frame !== null) cancelAnimationFrame(frame);
		const dragged = band !== null;
		if (band) {
			band.remove();
			document.body.style.userSelect = selectBefore;
		}
		onEnd(dragged);
	}

	window.addEventListener("mousemove", onMove);
	window.addEventListener("mouseup", finish);
	window.addEventListener("blur", finish);
	scroller?.addEventListener("scroll", update, { passive: true });
}
