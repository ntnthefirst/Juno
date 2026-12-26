/**
 * How a 3D model is looked at, the same for the window (`src/lib/model-painter.ts`)
 * and for the picture an agent is given (`services/model-picture.ts`): from the
 * front, a little to the right and well above, with no perspective, lit by a
 * light that stays at the viewer's left shoulder.
 *
 * No DOM and no Electron import.
 */
import type { ModelBounds, UpAxis } from "./model-preview";

const DEGREE = Math.PI / 180;

/** Where the viewer stands: `yaw` around the upright axis from the front, `pitch` up from level. Radians. */
export type ModelAngle = { yaw: number; pitch: number };

/** The three-quarter view a model opens at. */
export const START_ANGLE: ModelAngle = { yaw: 30 * DEGREE, pitch: 53 * DEGREE };

/**
 * Three unit vectors in the file's own axes: to the right of the view, up it,
 * and out of it toward the viewer. Row by row, so they multiply a position.
 */
export type ViewBasis = readonly [number, number, number, number, number, number, number, number, number];

export function viewBasis({ yaw, pitch }: ModelAngle, upAxis: UpAxis): ViewBasis {
	const cy = Math.cos(yaw);
	const sy = Math.sin(yaw);
	const cp = Math.cos(pitch);
	const sp = Math.sin(pitch);
	// Worked out with Z up and the front facing -Y.
	const right = [cy, sy, 0];
	const up = [-sy * sp, cy * sp, cp];
	const toward = [sy * cp, -cy * cp, sp];
	// A file with Y up has its front facing +Z, so its (x, y, z) stands at (x, -z, y).
	const row = ([x, y, z]: number[]) => (upAxis === "z" ? [x!, y!, z!] : [x!, z!, -y!]);
	const [a, b, c] = [row(right), row(up), row(toward)];
	return [a[0]!, a[1]!, a[2]!, b[0]!, b[1]!, b[2]!, c[0]!, c[1]!, c[2]!];
}

export function boundsCentre({ min, max }: ModelBounds): [number, number, number] {
	return [(min[0] + max[0]) / 2, (min[1] + max[1]) / 2, (min[2] + max[2]) / 2];
}

/** From corner to corner of the box around the model, which no turn of it can pass. Never 0. */
export function boundsDiagonal({ min, max }: ModelBounds): number {
	return Math.hypot(max[0] - min[0], max[1] - min[1], max[2] - min[2]) || 1;
}

/** Where the light comes from, in the view: from the left, above and in front. */
export const LIGHT = [-0.45, 0.4, 0.8] as const;
/** The light a face turned away from it and one turned to it have, which become 0 and 1. */
export const LIGHT_RANGE = [0.3, 0.94] as const;

/** How lit a face is, 0 to 1, from its unit normal in the view. Which side of it is seen makes no difference. */
export function lit(x: number, y: number, z: number): number {
	const side = z < 0 ? -1 : 1;
	const facing = 0.5 + 0.5 * side * (x * LIGHT[0] + y * LIGHT[1] + z * LIGHT[2]);
	return Math.min(Math.max((facing - LIGHT_RANGE[0]) / (LIGHT_RANGE[1] - LIGHT_RANGE[0]), 0), 1);
}

/** What is left of a file's own colour on the side the light does not reach. */
export const COLOR_IN_SHADE = 0.5;
