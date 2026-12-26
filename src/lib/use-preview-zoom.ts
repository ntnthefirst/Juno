import { useEffect, useReducer, useRef, type RefObject } from "react";
import {
	canZoomIn,
	canZoomOut,
	FIT,
	MAX_ZOOM,
	scaleOf,
	zoomByWheel,
	zoomCommandFor,
	zoomIn,
	zoomLabel,
	zoomOut,
	type Zoom,
} from "./preview-zoom";
import { findShown } from "./shown";

export type PreviewZoom = {
	zoom: Zoom;
	/** The scale on screen now, fit included. */
	scale: number;
	label: string;
	canIn: boolean;
	canOut: boolean;
	zoomIn: () => void;
	zoomOut: () => void;
	fit: () => void;
	/** For a viewer that zooms around a point of its own, such as a picture under the pointer. */
	set: (zoom: Zoom) => void;
	/** Where the last zoom was made, in pixels from the middle of the area. Null when it was a button or a key. */
	at: { x: number; y: number } | null;
};

type PreviewZoomOptions = {
	/** How far in this viewer goes, when that is not where the others stop. */
	max?: number;
	/** Called when fit is asked for, by its button or its key, also when it is at fit already. */
	onFit?: () => void;
};

type Zoomed = { zoom: Zoom; at: PreviewZoom["at"] };

const START: Zoomed = { zoom: FIT, at: null };

function changed(current: Zoomed, change: { to: (zoom: Zoom) => Zoom; at?: PreviewZoom["at"] }): Zoomed {
	const zoom = change.to(current.zoom);
	return zoom === current.zoom ? current : { zoom, at: change.at ?? null };
}

/** A key pressed in one of these is the field's. */
function isTyping(target: EventTarget | null): boolean {
	return (
		target instanceof HTMLElement &&
		(target.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(target.tagName))
	);
}

/**
 * The zoom of one file's preview (decision 83). Ctrl or Cmd with the wheel
 * over `area` zooms, and so do Ctrl or Cmd with plus, minus and 0 while the
 * preview is open, 0 going back to fit. `fitScale` is what fit stands for in
 * this viewer right now, so fit follows the window as it is resized.
 *
 * Each viewer has its own, and starts at fit, so the next file opens the way
 * the first one did.
 */
export function usePreviewZoom(fitScale: number, area: RefObject<HTMLElement | null>, { max = MAX_ZOOM, onFit }: PreviewZoomOptions = {}): PreviewZoom {
	const [{ zoom, at }, change] = useReducer(changed, START);
	const fitRef = useRef(fitScale);
	const afterFit = useRef(onFit);
	useEffect(() => {
		fitRef.current = fitScale;
		afterFit.current = onFit;
	});

	useEffect(() => {
		const element = area.current;
		if (!element) return;
		function onWheel(event: WheelEvent) {
			if (!(event.ctrlKey || event.metaKey)) return;
			// The window would zoom itself otherwise.
			event.preventDefault();
			const box = element!.getBoundingClientRect();
			const at = { x: event.clientX - box.left - box.width / 2, y: event.clientY - box.top - box.height / 2 };
			change({ to: (zoom) => zoomByWheel(zoom, fitRef.current, event.deltaY, max), at });
		}
		element.addEventListener("wheel", onWheel, { passive: false });
		return () => element.removeEventListener("wheel", onWheel);
	}, [area, max]);

	useEffect(() => {
		function onKey(event: KeyboardEvent) {
			if (event.defaultPrevented || isTyping(event.target)) return;
			// A question on top answers its own keys.
			if (findShown("[role='dialog']")) return;
			const command = zoomCommandFor(event);
			if (!command) return;
			event.preventDefault();
			if (command === "in") change({ to: (zoom) => zoomIn(zoom, fitRef.current, max) });
			else if (command === "out") change({ to: (zoom) => zoomOut(zoom, fitRef.current, max) });
			else {
				change({ to: () => FIT });
				afterFit.current?.();
			}
		}
		window.addEventListener("keydown", onKey);
		return () => window.removeEventListener("keydown", onKey);
	}, [max]);

	const scale = scaleOf(zoom, fitScale, max);
	return {
		zoom,
		scale,
		label: zoomLabel(scale, max),
		canIn: canZoomIn(zoom, fitScale, max),
		canOut: canZoomOut(zoom, fitScale, max),
		zoomIn: () => change({ to: (current) => zoomIn(current, fitScale, max) }),
		zoomOut: () => change({ to: (current) => zoomOut(current, fitScale, max) }),
		fit: () => {
			change({ to: () => FIT });
			onFit?.();
		},
		set: (next) => change({ to: () => next }),
		at,
	};
}
