import { useState, type MouseEvent, type PointerEvent } from "react";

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
	const [held, setHeld] = useState<Held | null>(null);
	const letGo = (event: PointerEvent<HTMLElement>) => {
		if (held?.id === event.pointerId) setHeld(null);
	};
	return {
		dragging: held !== null,
		dragProps: {
			onPointerDown: (event) => {
				if (held || event.button > 2) return;
				event.currentTarget.setPointerCapture(event.pointerId);
				setHeld({ id: event.pointerId, x: event.clientX, y: event.clientY, button: event.button });
			},
			onPointerMove: (event) => {
				if (held?.id !== event.pointerId) return;
				onDrag({ x: event.clientX - held.x, y: event.clientY - held.y, button: held.button, shift: event.shiftKey });
				setHeld({ ...held, x: event.clientX, y: event.clientY });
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
