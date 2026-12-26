/**
 * The arithmetic of a rail: the modes in the title bar, a segmented control,
 * a row of tabs. A swipe or a wheel over one steps to its neighbour, and a
 * press that is dragged takes the pill along. Kept apart from the hook in
 * use-rail.ts so it can be tested without a window.
 */

/** A swipe has to travel this far before it steps. */
const STEP_PX = 48;
/** One wheel event this large, with nothing just before it, is a notch of a mouse wheel and not fingers on a touchpad. */
const NOTCH_PX = 80;
/** A notch closer than this to the event before it is a wheel that overshot, or a swipe at full speed. */
const NOTCH_GAP_MS = 70;
/** Silence this long ends a swipe, and the next one starts from nothing. */
const IDLE_MS = 160;
/** The quietest a fresh swipe can start at while the last one is still gliding out. */
const FRESH_PX = 8;

export type WheelState = {
	/** Distance gathered in this swipe that has not stepped yet. */
	sum: number;
	/** When the last event came, and how large it was. */
	last: number;
	size: number;
	/** This swipe has stepped, so the rest of it, and its glide, is ignored. */
	spent: boolean;
};

export const WHEEL_REST: WheelState = { sum: 0, last: -Infinity, size: 0, spent: false };

/** What of a wheel event the rail reads. A `WheelEvent` is one. */
export type WheelInput = { deltaX: number; deltaY: number; deltaMode: number; shiftKey: boolean; ctrlKey: boolean };

/** A wheel that reports lines or pages is turned into pixels at these sizes. */
const LINE_PX = 40;
const PAGE_PX = 400;

/**
 * How far a wheel event travels along a rail, in pixels, where positive is to
 * the right, or null when the event is not for the rail at all.
 *
 * Fingers on a touchpad push what is under them: moving them right sends a
 * negative `deltaX`, so the sign is turned and the pill follows the fingers.
 * A mouse wheel turned with Shift held arrives sideways too, and there turning
 * it down means the next one along. `vertical` lets a plain wheel step as
 * well, for a rail that has nothing under it to scroll. A pinch (Ctrl) is
 * never for the rail.
 */
export function wheelTravel(event: WheelInput, vertical = false): number | null {
	if (event.ctrlKey) return null;
	const unit = event.deltaMode === 1 ? LINE_PX : event.deltaMode === 2 ? PAGE_PX : 1;
	const x = event.deltaX * unit;
	const y = event.deltaY * unit;
	if (Math.abs(x) > Math.abs(y)) return event.shiftKey ? x : -x;
	if (!vertical || y === 0) return null;
	return y;
}

/** The same for a wheel a message's frame passed on. What a frame sends is not trusted to be a wheel. */
export function frameWheelTravel(data: object): number | null {
	const { deltaX, deltaY, deltaMode, shiftKey, ctrlKey } = data as Record<keyof WheelInput, unknown>;
	if (typeof deltaX !== "number" || typeof deltaY !== "number" || typeof deltaMode !== "number") return null;
	if (!Number.isFinite(deltaX) || !Number.isFinite(deltaY)) return null;
	return wheelTravel({ deltaX, deltaY, deltaMode, shiftKey: shiftKey === true, ctrlKey: ctrlKey === true });
}

/**
 * Whether one wheel event steps the rail, and which way: 1 to the right, -1 to
 * the left. `delta` is in pixels along the axis being read, `now` in
 * milliseconds. `wheelTravel` makes the first from an event.
 *
 * A touchpad sends a stream of small events and keeps sending them after the
 * fingers lift, so one swipe is one step however long it glides. It is over
 * after a pause, or when the events jump back up from a glide that was dying
 * out, which is a second swipe begun before the first had stopped. A mouse
 * wheel sends one large event per notch, and each notch is a step.
 */
export function wheelStep(state: WheelState, delta: number, now: number): { state: WheelState; step: -1 | 0 | 1 } {
	const size = Math.abs(delta);
	if (size === 0) return { state, step: 0 };
	const direction = delta > 0 ? 1 : -1;

	const gap = now - state.last;

	// A swipe starts small and grows, so a large event straight after another
	// is fingers at speed and is counted as distance like the rest of them.
	if (size >= NOTCH_PX && gap > NOTCH_GAP_MS) return { state: { sum: 0, last: now, size, spent: true }, step: direction };

	const paused = gap > IDLE_MS;
	const again = state.spent && size >= FRESH_PX && size > state.size * 4;
	const fresh = paused || again;
	const spent = fresh ? false : state.spent;
	const sum = fresh ? delta : state.sum + delta;
	if (spent || Math.abs(sum) < STEP_PX) return { state: { ...state, sum, last: now, size, spent }, step: 0 };
	return { state: { sum: 0, last: now, size, spent: true }, step: sum > 0 ? 1 : -1 };
}

/** The option one step along from `value`, or `value` itself at either end: a rail does not wrap. */
export function stepFrom<Id extends string>(ids: readonly Id[], value: Id, step: -1 | 1): Id {
	const at = ids.indexOf(value);
	// A value that is not on the rail (a locked choice, a screen that is not a mode) steps in from the end it is asked from.
	if (at < 0) return (step > 0 ? ids[0] : ids[ids.length - 1]) ?? value;
	return ids[Math.min(ids.length - 1, Math.max(0, at + step))] ?? value;
}

export type Span = { left: number; right: number };

/**
 * Which option is under `x`: the one whose span holds it, or the nearest when
 * the pointer is in a gap or has run off either end, so a drag past the last
 * option stays on the last. Returns -1 for no options.
 */
export function optionAt(spans: readonly (Span | null)[], x: number): number {
	let best = -1;
	let distance = Infinity;
	spans.forEach((span, index) => {
		if (!span) return;
		const away = x < span.left ? span.left - x : x > span.right ? x - span.right : 0;
		if (away < distance) {
			distance = away;
			best = index;
		}
	});
	return best;
}
