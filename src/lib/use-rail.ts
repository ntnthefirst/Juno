import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from "react";
import { WHEEL_REST, optionAt, stepFrom, wheelStep, wheelTravel, type Span } from "./rail";

type RailOptions<Id extends string> = {
	/** The options that can be picked, in the order they are drawn. Each is an element marked `data-rail-option`. */
	ids: readonly Id[];
	value: Id;
	onChange: (id: Id) => void;
	/** A plain wheel steps too. For a rail with nothing under it to scroll, such as the modes. */
	vertical?: boolean;
};

/** A press has to move this far sideways before it is a drag and not a click. */
const DRAG_PX = 4;

/**
 * What every rail does under the pointer (the modes, a segmented control, a
 * row of tabs). A swipe or a wheel over it steps to the option beside the one
 * picked, and a press that is dragged carries the pill along: the option under
 * the pointer is returned while it is held, and picked when it is let go.
 *
 * The listeners are the element's own rather than React's, because a wheel
 * handler React attaches is passive and cannot keep the swipe from scrolling
 * what is behind the rail.
 */
export function useRail<Id extends string>(rail: RefObject<HTMLElement | null>, options: RailOptions<Id>): Id | null {
	const [held, setHeld] = useState<Id | null>(null);
	// The listeners below are attached once and read what is current from here.
	const latest = useRef(options);
	useLayoutEffect(() => {
		latest.current = options;
	});

	useEffect(() => {
		const element = rail.current;
		if (!element) return;
		let wheel = WHEEL_REST;
		let letGo: (() => void) | null = null;

		const spans = (): (Span | null)[] =>
			latest.current.ids.map((id) => {
				const option = element.querySelector<HTMLElement>(`[data-rail-option="${CSS.escape(id)}"]`);
				if (!option) return null;
				const box = option.getBoundingClientRect();
				return { left: box.left, right: box.right };
			});

		const onWheel = (event: WheelEvent) => {
			const { ids, value, onChange, vertical } = latest.current;
			const travel = wheelTravel(event, vertical);
			if (travel === null) return;
			// Taken even when it does not step, so half a swipe does not scroll the page behind.
			event.preventDefault();
			const result = wheelStep(wheel, travel, event.timeStamp);
			wheel = result.state;
			if (result.step === 0) return;
			const next = stepFrom(ids, value, result.step);
			if (next !== value) onChange(next);
		};

		const onDown = (event: PointerEvent) => {
			if (event.button !== 0 || !event.isPrimary || letGo) return;
			const pointer = event.pointerId;
			const startX = event.clientX;
			let dragging = false;
			let over: Id | null = null;

			const move = (next: PointerEvent) => {
				if (next.pointerId !== pointer) return;
				if (!dragging) {
					if (Math.abs(next.clientX - startX) < DRAG_PX) return;
					dragging = true;
					// Held by the rail from here, so the modes do not fold when the
					// pointer leaves their box. A pointer the browser has already let
					// go of cannot be held, and the drag still ends on the window.
					try {
						element.setPointerCapture(pointer);
					} catch {
						// Nothing to hold.
					}
				}
				const id = latest.current.ids[optionAt(spans(), next.clientX)] ?? null;
				if (id === over) return;
				over = id;
				setHeld(id);
			};
			const stop = () => {
				window.removeEventListener("pointermove", move);
				window.removeEventListener("pointerup", up);
				window.removeEventListener("pointercancel", cancel);
				letGo = null;
				if (element.hasPointerCapture(pointer)) element.releasePointerCapture(pointer);
				setHeld(null);
			};
			const up = (last: PointerEvent) => {
				if (last.pointerId !== pointer) return;
				stop();
				if (!dragging) return;
				// The click that follows a drag would pick whatever is under the pointer a second time.
				const swallow = (click: MouseEvent) => {
					click.stopPropagation();
					click.preventDefault();
				};
				window.addEventListener("click", swallow, { capture: true, once: true });
				window.setTimeout(() => window.removeEventListener("click", swallow, { capture: true }), 0);
				const { value, onChange } = latest.current;
				if (over !== null && over !== value) onChange(over);
			};
			const cancel = (last: PointerEvent) => {
				if (last.pointerId === pointer) stop();
			};
			letGo = stop;
			window.addEventListener("pointermove", move);
			window.addEventListener("pointerup", up);
			window.addEventListener("pointercancel", cancel);
		};

		element.addEventListener("wheel", onWheel, { passive: false });
		element.addEventListener("pointerdown", onDown);
		return () => {
			element.removeEventListener("wheel", onWheel);
			element.removeEventListener("pointerdown", onDown);
			letGo?.();
		};
	}, [rail]);

	return held;
}

/**
 * The clip that cuts a sheet the size of `frame` down to `option`, which is
 * how a rail's pill is drawn: a clip is painted and not laid out, so it can
 * slide and take a new width without anything being measured on the way.
 * `give` pulls every edge in, for a pill that is being held.
 */
export function clipTo(frame: HTMLElement, option: HTMLElement, radius: string, give = 0): string {
	const right = frame.clientWidth - option.offsetLeft - option.offsetWidth;
	const bottom = frame.clientHeight - option.offsetTop - option.offsetHeight;
	return `inset(${option.offsetTop + give}px ${right + give}px ${bottom + give}px ${option.offsetLeft + give}px round ${radius})`;
}
