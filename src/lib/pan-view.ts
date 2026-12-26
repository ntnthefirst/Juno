/**
 * Where a 3D model and a drawing stand in their view. At 100% all of it is in
 * the window; a pan is how far its middle is from the middle of the view, in
 * pixels to the right and down. No browser in here.
 */
export type Point = { x: number; y: number };
export type ViewSize = { width: number; height: number };

export const NO_PAN: Point = { x: 0, y: 0 };

/** How much of the shorter side of the view a model may take, whichever way it is turned. */
const MODEL_FILL = 0.97;
/** The space kept around a drawing, as a part of the shorter side of the view. */
const DRAWING_MARGIN = 0.12;

/** Pixels to one unit of a model at 100%, from the diagonal of the box around it. */
export function modelFit(diagonal: number, view: ViewSize): number {
	return (MODEL_FILL * Math.min(view.width, view.height)) / diagonal;
}

/** Pixels to one unit of a drawing at 100%. A drawing that is one line, or one point, has a side of 0. */
export function drawingFit(width: number, height: number, view: ViewSize): number {
	const margin = 2 * DRAWING_MARGIN * Math.min(view.width, view.height);
	const scale = Math.min(
		width > 0 ? (view.width - margin) / width : Infinity,
		height > 0 ? (view.height - margin) / height : Infinity,
	);
	return Number.isFinite(scale) ? Math.max(scale, 0) : 1;
}

/** The pan after a zoom by `ratio` that keeps what is under `at` where it is. */
export function panAfterZoom(pan: Point, at: Point, ratio: number): Point {
	return { x: at.x - (at.x - pan.x) * ratio, y: at.y - (at.y - pan.y) * ratio };
}

/**
 * Keeps the middle of the view on what is shown, `width` by `height` pixels at
 * this zoom, so it cannot be pushed out of sight. Something small may still be
 * moved about a little.
 */
export function clampPan(pan: Point, width: number, height: number, view: ViewSize): Point {
	const x = Math.max(width / 2, view.width / 4);
	const y = Math.max(height / 2, view.height / 4);
	return { x: Math.min(Math.max(pan.x, -x), x), y: Math.min(Math.max(pan.y, -y), y) };
}

/** The angle after a turn: any way around, and no further than straight above or below. */
export function turned(angle: { yaw: number; pitch: number }, yaw: number, pitch: number): { yaw: number; pitch: number } {
	const half = Math.PI / 2;
	return {
		yaw: (angle.yaw + yaw) % (Math.PI * 2),
		pitch: Math.min(Math.max(angle.pitch + pitch, -half), half),
	};
}

/** Which way an arrow key points, right and down being 1. Null for any other key. */
export function arrowOf(key: string): Point | null {
	if (key === "ArrowLeft") return { x: -1, y: 0 };
	if (key === "ArrowRight") return { x: 1, y: 0 };
	if (key === "ArrowUp") return { x: 0, y: -1 };
	if (key === "ArrowDown") return { x: 0, y: 1 };
	return null;
}
