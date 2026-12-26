import { useCallback, useEffect, useRef, useState, type RefObject } from "react";
import { onThemeColours } from "./theme-colour";

/** The canvas in the screen's own pixels, and how many of those are one of the page's. */
export type CanvasSize = { width: number; height: number; ratio: number };

export type GlPainter = {
	draw: (size: CanvasSize) => void;
	/** Reads the theme's colours again. */
	recolour: () => void;
	/** Lets go of what is not the context's own. The buffers go with the context. */
	free?: () => void;
};

type GlCanvas = {
	/** Draws once, in the next frame, however often it is called before that. */
	redraw: () => void;
	/** True when this computer has no WebGL 2, or too little memory for the file. */
	failed: boolean;
};

/**
 * A WebGL 2 canvas that fills `host` and is drawn only when something changed:
 * a call to `redraw`, a new size or screen, another theme.
 *
 * The canvas is made with the effect and thrown away with it, and never kept
 * in the page's markup: a context that was given up cannot be had again from
 * the same canvas, and a mode that is hidden gives its context up (decision
 * 94) and needs a new one when it is shown.
 */
export function useGlCanvas(
	host: RefObject<HTMLElement | null>,
	create: (gl: WebGL2RenderingContext, host: HTMLElement) => GlPainter,
): GlCanvas {
	const [failed, setFailed] = useState(false);
	const ask = useRef<(() => void) | null>(null);

	useEffect(() => {
		const element = host.current;
		if (!element) return;
		const canvas = document.createElement("canvas");
		canvas.setAttribute("aria-hidden", "true");
		canvas.className = "pointer-events-none absolute inset-0 h-full w-full";
		element.prepend(canvas);
		const gl = canvas.getContext("webgl2", { antialias: true, alpha: true, premultipliedAlpha: true });
		let painter: GlPainter | null = null;
		let frame = 0;
		const size: CanvasSize = { width: 0, height: 0, ratio: 1 };

		function draw() {
			cancelAnimationFrame(frame);
			frame = 0;
			if (painter && size.width > 0 && size.height > 0) painter.draw(size);
		}
		function start() {
			if (!gl || !element) return false;
			try {
				painter = create(gl, element);
			} catch {
				painter = null;
			}
			if (painter && gl.getError() === gl.NO_ERROR) return true;
			// A context lost while it was being filled comes back with an event.
			return gl.isContextLost();
		}
		const onLost = (event: Event) => {
			event.preventDefault();
			painter?.free?.();
			painter = null;
		};
		const onRestored = () => {
			if (start()) draw();
			else setFailed(true);
		};

		canvas.addEventListener("webglcontextlost", onLost);
		canvas.addEventListener("webglcontextrestored", onRestored);
		ask.current = () => {
			frame ||= requestAnimationFrame(draw);
		};
		const stopColours = onThemeColours(() => {
			painter?.recolour();
			ask.current?.();
		});
		// Told in the screen's pixels, so it also hears the window move to a screen with others.
		const observer = new ResizeObserver(([entry]) => {
			const box = entry?.devicePixelContentBoxSize[0];
			if (!box || (box.inlineSize === size.width && box.blockSize === size.height)) return;
			size.width = box.inlineSize;
			size.height = box.blockSize;
			size.ratio = window.devicePixelRatio || 1;
			canvas.width = size.width;
			canvas.height = size.height;
			// At once, before this frame is painted: a new size empties the canvas.
			draw();
		});
		if (start()) observer.observe(element, { box: "device-pixel-content-box" });
		else frame = requestAnimationFrame(() => setFailed(true));

		return () => {
			cancelAnimationFrame(frame);
			ask.current = null;
			observer.disconnect();
			stopColours();
			canvas.removeEventListener("webglcontextlost", onLost);
			canvas.removeEventListener("webglcontextrestored", onRestored);
			painter?.free?.();
			// The memory of a large model is given back now, not when the canvas is collected.
			gl?.getExtension("WEBGL_lose_context")?.loseContext();
			canvas.remove();
		};
	}, [host, create]);

	return { redraw: useCallback(() => ask.current?.(), []), failed };
}
