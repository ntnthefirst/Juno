import { useEffect, useRef, useState, type CSSProperties } from "react";

/** The step between one item and the next as a list arrives, in milliseconds. */
const STEP = 36;
/** Past this many, everything arrives together: a long list is not a show. */
const MAX_STAGGERED = 10;

/**
 * The delay that makes the nth item of a list arrive a beat after the one
 * before it. Pair it with a class that has an animation on it (`animate-rise`);
 * the animation holds the item invisible until its turn.
 */
export function stagger(index: number): CSSProperties {
	return { animationDelay: `${Math.min(index, MAX_STAGGERED) * STEP}ms` };
}

/**
 * Ends every arrival under `root` where it lands, at once. A screen that was
 * hidden and shows again starts its CSS animations over, because that is what
 * coming back from `display: none` does, and rows that were already there
 * would rise into place a second time. Run before the paint that shows it.
 *
 * The root's own animation is left to play, since the screen itself is what
 * arrives. One that never ends (a placeholder's pulse) is left alone too.
 */
export function settleArrivals(root: HTMLElement): void {
	for (const animation of root.getAnimations({ subtree: true })) {
		if (!(animation instanceof CSSAnimation)) continue;
		const effect = animation.effect;
		if (!effect || (effect instanceof KeyframeEffect && effect.target === root)) continue;
		const end = effect.getComputedTiming().endTime;
		if (typeof end !== "number" || !Number.isFinite(end)) continue;
		animation.finish();
	}
}

/**
 * A popup saying "I am still here": a press on the page behind it is not
 * taken, and the popup swells and settles twice instead of closing over
 * unsaved work. With reduced motion asked for it only takes the focus back.
 */
export function nudge(element: HTMLElement): void {
	element.focus({ preventScroll: true });
	if (prefersReducedMotion()) return;
	element.animate(
		[{ transform: "scale(1)" }, { transform: "scale(1.018)" }, { transform: "scale(1)" }],
		{ duration: 140, iterations: 2, easing: "ease-in-out" },
	);
}

/** Whether the person asked the system for less movement. */
export function prefersReducedMotion(): boolean {
	return typeof window !== "undefined" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

/**
 * A number that counts up to its value rather than appearing. It starts from
 * zero the first time it has a value, and goes from where it was to the new
 * value after that. With reduced motion asked for it is simply the value.
 *
 * `null` means "not known yet" and stays null, so the caller can draw a dash.
 */
export function useCountUp(target: number | null, duration = 700): number | null {
	const [shown, setShown] = useState<number | null>(null);
	// Where the count had got to, so a new value continues from it.
	const last = useRef(0);

	useEffect(() => {
		if (target === null) return;
		const from = last.current;
		let frame = 0;

		if (prefersReducedMotion() || from === target) {
			frame = requestAnimationFrame(() => {
				last.current = target;
				setShown(target);
			});
			return () => cancelAnimationFrame(frame);
		}

		let startedAt: number | null = null;
		const tick = (now: number) => {
			startedAt ??= now;
			const t = Math.min(1, (now - startedAt) / duration);
			// Out-expo, the same decelerate as the rest of the motion.
			const eased = t === 1 ? 1 : 1 - Math.pow(2, -10 * t);
			const value = Math.round(from + (target - from) * eased);
			last.current = value;
			setShown(value);
			if (t < 1) frame = requestAnimationFrame(tick);
		};
		frame = requestAnimationFrame(tick);
		return () => cancelAnimationFrame(frame);
	}, [target, duration]);

	return target === null ? null : (shown ?? 0);
}
