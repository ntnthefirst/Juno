import { useCallback, useLayoutEffect, useRef, type RefCallback } from "react";

/** No wheel event for this long means the fingers have lifted and the glide has run out. */
const SETTLE_MS = 140;
/** How long a row takes to slide to where it rests. `--duration-base`, which a timer cannot read. */
const SLIDE_MS = 180;
/** How long a row that was swiped all the way stays covered, for the list to take it away. */
const HOLD_MS = 500;
/** An action starts this small and grows to its size as the row uncovers it. */
const ACTION_SCALE = 0.6;
/** A double click whose first press closed a row is over within this long, and does not open the row again. */
const DOUBLE_MS = 600;

/** How far a row of this width has to be pushed for the swipe to do the last action itself. */
export function commitAt(width: number, reveal: number): number {
	return Math.max(reveal + 48, width * 0.62);
}

/**
 * Where a row comes to rest once the fingers let go. `from` is where the swipe
 * started: 0 for a closed row, `reveal` (the width of its actions) for one
 * resting open.
 *
 * Pushed well past its actions it does the last of them. Short of that a
 * closed row opens once a first action shows, and an open one closes once it
 * has been pushed back a little, so each takes a small push the way it is
 * going.
 */
export function restAfter(offset: number, from: number, width: number, reveal: number): "closed" | "open" | "commit" {
	if (offset >= commitAt(width, reveal)) return "commit";
	if (from > 0) return offset < from * 0.8 ? "closed" : "open";
	return offset >= Math.min(40, reveal / 2) ? "open" : "closed";
}

/** How much of an action shows, 0 to 1, when the row has moved `offset` and the action ends `fromEdge` short of the row's edge. */
export function actionShown(offset: number, fromEdge: number, width: number): number {
	if (width <= 0) return 0;
	return Math.min(1, Math.max(0, (offset - fromEdge) / width));
}

type Action = { element: HTMLElement; fromEdge: number; width: number };

type Swiped = {
	row: HTMLElement;
	content: HTMLElement;
	reveal: HTMLElement;
	/** The one long action that stands in for the others once letting go would do it. */
	full: HTMLElement | null;
	actions: Action[];
	id: string;
	/** How wide the actions are together, which is where an open row rests. */
	width: number;
	offset: number;
	/** Where this swipe started from. */
	from: number;
	/** The action has been asked for, and the row is waiting to be taken away. */
	done: boolean;
};

/**
 * Swiping a row sideways to act on it, as a phone's mail does. Two fingers
 * moving left over a row push it left and uncover its actions at the right,
 * the last of them first, each growing to its size as the row clears it. Let
 * go and the row rests open with the actions as buttons, which a swipe back,
 * Escape or a press anywhere else closes. Pushed well past them, or flicked
 * hard enough to glide there, the last action stretches over the others and
 * is done when the fingers let go. A double click on a row opens it the same
 * way, to where a short swipe would have left it, for a mouse that has no
 * sideways wheel.
 *
 * The list marks each row `data-swipe-row` with its id, the part that moves
 * `data-swipe-content`, the strip of actions under its right edge
 * `data-swipe-reveal`, each action in it `data-swipe-action`, and the long
 * one that replaces them `data-swipe-full`. The row is moved by writing its
 * transform directly: a swipe is a hundred events a second, and none of them
 * is state the list has to draw again for. While a row is swiped it carries
 * `data-swiping`, and `data-swipe-armed` once letting go would do the action.
 *
 * Returns the ref for the list. A touchpad gives no sign of the fingers
 * lifting, so the swipe ends when its events stop.
 */
export function useSwipeReveal<Element extends HTMLElement>(onCommit: (id: string) => void, enabled = true): RefCallback<Element> {
	const latest = useRef({ onCommit, enabled });
	useLayoutEffect(() => {
		latest.current = { onCommit, enabled };
	});

	return useCallback((list: Element | null) => {
		if (!list) return;
		let active: Swiped | null = null;
		let settling: number | undefined;
		// A row that has just closed keeps its inline styles until it has slid
		// shut. One timer per row, so a swipe on the next row does not leave
		// the last one marked as swiped.
		const clearing = new Map<HTMLElement, number>();
		// The press that closed a row, in case it is the first of a double click.
		let closedBy: { row: HTMLElement; at: number } | null = null;

		const draw = (swiped: Swiped, animate: boolean) => {
			const slide = `${SLIDE_MS}ms var(--ease-smooth)`;
			const armed = swiped.offset >= commitAt(swiped.row.offsetWidth, swiped.width);
			swiped.content.style.transition = animate ? `transform ${slide}` : "none";
			swiped.content.style.transform = `translateX(${-swiped.offset}px)`;
			swiped.reveal.style.visibility = "visible";
			for (const action of swiped.actions) {
				const shown = armed ? 0 : actionShown(swiped.offset, action.fromEdge, action.width);
				action.element.style.transition = animate ? `opacity ${slide}, transform ${slide}` : "";
				action.element.style.opacity = String(shown);
				action.element.style.transform = `scale(${ACTION_SCALE + (1 - ACTION_SCALE) * shown})`;
			}
			if (swiped.full) {
				swiped.full.style.transition = animate ? `opacity ${slide}, width ${slide}` : "";
				swiped.full.style.width = `${Math.max(0, swiped.offset - 12)}px`;
				swiped.full.style.opacity = armed ? "1" : "0";
			}
			swiped.row.dataset["swiping"] = "true";
			swiped.row.dataset["swipeArmed"] = String(armed);
		};

		/** Puts a row back the way the list drew it. */
		const clear = (swiped: Swiped) => {
			for (const part of [swiped.content, swiped.reveal, swiped.full, ...swiped.actions.map((action) => action.element)]) {
				if (!part) continue;
				part.style.transition = "";
				part.style.transform = "";
				part.style.opacity = "";
				part.style.width = "";
				part.style.visibility = "";
			}
			delete swiped.row.dataset["swiping"];
			delete swiped.row.dataset["swipeArmed"];
		};

		const close = () => {
			const swiped = active;
			if (!swiped) return;
			active = null;
			window.clearTimeout(settling);
			swiped.offset = 0;
			draw(swiped, true);
			window.clearTimeout(clearing.get(swiped.row));
			clearing.set(
				swiped.row,
				window.setTimeout(() => {
					clearing.delete(swiped.row);
					clear(swiped);
				}, SLIDE_MS + 40),
			);
		};

		const settle = () => {
			const swiped = active;
			if (!swiped || swiped.done) return;
			if (!swiped.row.isConnected) {
				active = null;
				return;
			}
			const width = swiped.row.offsetWidth;
			const rest = restAfter(swiped.offset, swiped.from, width, swiped.width);
			if (rest === "closed") return close();
			if (rest === "open") {
				swiped.offset = swiped.width;
				swiped.from = swiped.width;
				return draw(swiped, true);
			}
			// All the way: the action covers the row, is done, and the row is put
			// back if the list has not taken it away (a question was asked first).
			swiped.done = true;
			swiped.offset = width;
			draw(swiped, true);
			settling = window.setTimeout(() => {
				latest.current.onCommit(swiped.id);
				settling = window.setTimeout(() => {
					if (active === swiped) close();
				}, HOLD_MS);
			}, SLIDE_MS);
		};

		const begin = (row: HTMLElement): Swiped | null => {
			const content = row.querySelector<HTMLElement>("[data-swipe-content]");
			const reveal = row.querySelector<HTMLElement>("[data-swipe-reveal]");
			const id = row.dataset["swipeRow"];
			if (!content || !reveal || !id) return null;
			// Still sliding shut from the last time: it starts again from where it is.
			window.clearTimeout(clearing.get(row));
			clearing.delete(row);
			// Measured once, before anything is scaled: where each action ends, counted from the row's right edge.
			const actions = [...reveal.querySelectorAll<HTMLElement>("[data-swipe-action]")].map((element) => ({
				element,
				width: element.offsetWidth,
				fromEdge: reveal.offsetWidth - element.offsetLeft - element.offsetWidth,
			}));
			return {
				row,
				content,
				reveal,
				full: reveal.querySelector<HTMLElement>("[data-swipe-full]"),
				actions,
				id,
				width: reveal.offsetWidth,
				offset: 0,
				from: 0,
				done: false,
			};
		};

		const onWheel = (event: WheelEvent) => {
			if (!latest.current.enabled || event.ctrlKey || event.shiftKey || event.deltaMode !== 0) return;
			if (Math.abs(event.deltaX) <= Math.abs(event.deltaY)) return;
			const row = event.target instanceof globalThis.Element ? event.target.closest<HTMLElement>("[data-swipe-row]") : null;
			if (!row || !list.contains(row)) return;
			event.preventDefault();
			if (active && (active.row !== row || !active.row.isConnected)) close();
			if (!active) {
				active = begin(row);
				if (!active) return;
			}
			if (active.done) return;
			// Fingers moving left send a positive deltaX, and the row follows the fingers.
			const next = Math.min(row.offsetWidth, Math.max(0, active.offset + event.deltaX));
			window.clearTimeout(settling);
			settling = window.setTimeout(settle, SETTLE_MS);
			if (next === active.offset) return;
			active.offset = next;
			draw(active, false);
		};

		// A row resting open is closed by a press anywhere but on its actions, and by Escape.
		const onPress = (event: PointerEvent) => {
			if (!active || active.done) return;
			if (event.target instanceof Node && active.reveal.contains(event.target)) {
				const swiped = active;
				window.setTimeout(() => {
					if (active === swiped) close();
				}, SLIDE_MS);
				return;
			}
			closedBy = { row: active.row, at: event.timeStamp };
			close();
		};
		// A double click opens a row onto its actions, as a short swipe does.
		const onDouble = (event: MouseEvent) => {
			if (!latest.current.enabled) return;
			const target = event.target instanceof globalThis.Element ? event.target : null;
			const row = target?.closest<HTMLElement>("[data-swipe-row]");
			if (!target || !row || !list.contains(row)) return;
			// Two presses on a box, a link or a button are for that, not for the row.
			if (target.closest("[data-swipe-reveal], input, label, a, button")) return;
			// The first press of this double click closed the row, and closed is what was asked for.
			const justClosed = closedBy?.row === row && event.timeStamp - closedBy.at < DOUBLE_MS;
			closedBy = null;
			if (justClosed || active?.row === row) return;
			close();
			const swiped = begin(row);
			if (!swiped) return;
			window.clearTimeout(settling);
			active = swiped;
			// Drawn closed first, so the actions grow from nothing as the row slides off them.
			draw(swiped, false);
			void row.offsetWidth;
			swiped.offset = swiped.width;
			swiped.from = swiped.width;
			draw(swiped, true);
		};
		const onKey = (event: KeyboardEvent) => {
			if (event.key === "Escape" && active && !active.done) close();
		};

		list.addEventListener("wheel", onWheel, { passive: false });
		list.addEventListener("dblclick", onDouble);
		window.addEventListener("pointerdown", onPress, true);
		window.addEventListener("keydown", onKey, true);
		return () => {
			list.removeEventListener("wheel", onWheel);
			list.removeEventListener("dblclick", onDouble);
			window.removeEventListener("pointerdown", onPress, true);
			window.removeEventListener("keydown", onKey, true);
			window.clearTimeout(settling);
			for (const timer of clearing.values()) window.clearTimeout(timer);
			if (active) clear(active);
		};
	}, []);
}
