import { useCallback, useEffect, useLayoutEffect, useRef, useState, type RefObject } from "react";
import { clampPan, NO_PAN, panAfterZoom, type Point, type ViewSize } from "./pan-view";
import { usePreviewZoom, type PreviewZoom } from "./use-preview-zoom";

/** Where a picture on a canvas stands: read when it is drawn, so moving it renders nothing. */
export type Place = { scale: number; pan: Point };

type PanZoomOptions = {
	max: number;
	/** How wide and high what is shown is at 100%, in pixels of a view this size. */
	extent: (view: ViewSize) => ViewSize;
	/** Draws again. */
	redraw: () => void;
};

type PanZoom = {
	/** For `ZoomControls`. Its fit also brings a picture that was moved back to the middle. */
	zoom: PreviewZoom;
	place: RefObject<Place>;
	panBy: (x: number, y: number) => void;
};

/** Puts what is shown where `pan` says, as far as that is allowed. Answers whether it is off the middle. */
function put(area: RefObject<HTMLElement | null>, place: RefObject<Place>, pan: Point, extent: PanZoomOptions["extent"]): boolean {
	const element = area.current;
	if (!element) return false;
	const view = { width: element.clientWidth, height: element.clientHeight };
	const { width, height } = extent(view);
	const { scale } = place.current;
	const next = clampPan(pan, width * scale, height * scale, view);
	place.current = { scale, pan: next };
	return next.x !== 0 || next.y !== 0;
}

/**
 * Zoom and pan for what is drawn on a canvas, where nothing scrolls: Ctrl or
 * Cmd with the wheel zooms around the pointer and the buttons and keys around
 * the middle, as in every preview, and once it is zoomed in the wheel moves
 * over it, as it scrolls a picture.
 */
export function usePanZoom(area: RefObject<HTMLElement | null>, { max, extent, redraw }: PanZoomOptions): PanZoom {
	const place = useRef<Place>({ scale: 1, pan: NO_PAN });
	const [moved, setMoved] = useState(false);

	const panTo = useCallback(
		(pan: Point) => {
			setMoved(put(area, place, pan, extent));
			redraw();
		},
		[area, extent, redraw],
	);

	const panBy = useCallback(
		(x: number, y: number) => {
			const { pan } = place.current;
			panTo({ x: pan.x + x, y: pan.y + y });
		},
		[panTo],
	);

	const zoom = usePreviewZoom(1, area, { max, onFit: () => panTo(NO_PAN) });
	const { scale, at } = zoom;

	useLayoutEffect(() => {
		const before = place.current;
		if (before.scale === scale) return;
		place.current = { scale, pan: before.pan };
		panTo(panAfterZoom(before.pan, at ?? NO_PAN, scale / before.scale));
	}, [scale, at, panTo]);

	useEffect(() => {
		const element = area.current;
		if (!element) return;
		function onWheel(event: WheelEvent) {
			if (event.ctrlKey || event.metaKey || place.current.scale <= 1) return;
			event.preventDefault();
			panBy(-event.deltaX, -event.deltaY);
		}
		element.addEventListener("wheel", onWheel, { passive: false });
		return () => element.removeEventListener("wheel", onWheel);
	}, [area, panBy]);

	return {
		zoom: moved && zoom.zoom.fit ? { ...zoom, zoom: { fit: false, scale: zoom.scale } } : zoom,
		place,
		panBy,
	};
}
