import { useCallback, useLayoutEffect, useRef, type RefCallback } from "react";
import { WHEEL_REST, wheelStep, wheelTravel } from "./rail";

type SwipeOptions = {
	/**
	 * Leave the swipe to whatever under the pointer can scroll sideways itself,
	 * even when it stands at its edge: a row of attachments, a wide block of text.
	 */
	yieldToScroll?: boolean;
};

/** Whether something between `target` and `edge`, both included, has more to show sideways than it has room for. */
export function scrollsSideways(target: EventTarget | null, edge: Element): boolean {
	let element = target instanceof Element ? target : null;
	while (element) {
		if (element.scrollWidth > element.clientWidth + 1 && /(auto|scroll)/.test(getComputedStyle(element).overflowX)) return true;
		if (element === edge) return false;
		element = element.parentElement;
	}
	return false;
}

/**
 * A sideways swipe over an element, told once per swipe: 1 when the fingers
 * moved right, -1 when they moved left. For something that is pushed away,
 * such as Mail's folders, which a swipe to the left closes. An up and down
 * scroll is left alone, so a list inside still scrolls.
 *
 * Returns the ref to put on the element. It is a callback, so the listener
 * follows the element when a screen takes it away and draws it again.
 */
export function useSwipe<Element extends HTMLElement>(
	onSwipe: (direction: -1 | 1) => void,
	{ yieldToScroll = false }: SwipeOptions = {},
): RefCallback<Element> {
	const latest = useRef(onSwipe);
	useLayoutEffect(() => {
		latest.current = onSwipe;
	});

	return useCallback((element: Element | null) => {
		if (!element) return;
		let wheel = WHEEL_REST;
		// React's own wheel handler is passive, and this one has to keep the swipe from scrolling sideways.
		const onWheel = (event: WheelEvent) => {
			const travel = wheelTravel(event);
			if (travel === null) return;
			if (yieldToScroll && scrollsSideways(event.target, element)) return;
			event.preventDefault();
			const result = wheelStep(wheel, travel, event.timeStamp);
			wheel = result.state;
			if (result.step !== 0) latest.current(result.step);
		};
		element.addEventListener("wheel", onWheel, { passive: false });
		return () => element.removeEventListener("wheel", onWheel);
	}, [yieldToScroll]);
}
