import { useRef, useState, type MouseEvent, type PointerEvent } from "react";

type Held = { id: number; x: number; y: number; button: number };

type CanvasDrag = {
	dragging: boolean;
	/** Spread on the element that is dragged over. */
	dragProps: {
		onPointerDown: (event: PointerEvent<HTMLElement>) => void;
		onPointerMove: (event: PointerEvent<HTMLElement>) => void;
		onPointerUp: (event: PointerEvent<HTMLElement>) => void;
		onPointerCancel: (event: PointerEvent<HTMLElement>) => void;
		onMouseDown: (event: MouseEvent<HTMLElement>) => void;
		onContextMenu: (event: MouseEvent<HTMLElement>) => void;
	};
};

/**
 * A press that is dragged over a canvas, with any button, told as steps in
 * pixels. The right button drags too, so the area has no menu of its own.
 */
export function useCanvasDrag(onDrag: (step: { x: number; y: number; button: number; shift: boolean }) => void): CanvasDrag {
	// A ref and not state: two moves can arrive before React draws again, and each has to start where the last one ended.
	const held = useRef<Held | null>(null);
	const [dragging, setDragging] = useState(false);
	const letGo = (event: PointerEvent<HTMLElement>) => {
		if (held.current?.id !== event.pointerId) return;
		held.current = null;
		setDragging(false);
	};
	return {
		dragging,
		dragProps: {
			onPointerDown: (event) => {
				if (held.current || event.button > 2) return;
				event.currentTarget.setPointerCapture(event.pointerId);
				held.current = { id: event.pointerId, x: event.clientX, y: event.clientY, button: event.button };
				setDragging(true);
			},
			onPointerMove: (event) => {
				const from = held.current;
				if (from?.id !== event.pointerId) return;
				held.current = { ...from, x: event.clientX, y: event.clientY };
				onDrag({ x: event.clientX - from.x, y: event.clientY - from.y, button: from.button, shift: event.shiftKey });
			},
			onPointerUp: letGo,
			onPointerCancel: letGo,
			// The middle button would start the browser's own scrolling.
			onMouseDown: (event) => {
				if (event.button === 1) event.preventDefault();
			},
			onContextMenu: (event) => event.preventDefault(),
		},
	};
}
