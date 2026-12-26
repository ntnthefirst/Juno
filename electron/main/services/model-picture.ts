/**
 * A 3D model as a picture, for an agent that asks to look at one (decision
 * 87). It is drawn here, one triangle after another into a buffer with
 * depths, because the window's own drawing needs a graphics card and a page.
 * The view and the light are the ones the window opens with
 * (`shared/model-view.ts`), on white.
 *
 * It runs in the file worker: a model at the limit takes a second or two.
 *
 * No Electron import.
 */
import type { ModelMesh, ModelPreview } from "../../shared/model-preview";
import { boundsCentre, COLOR_IN_SHADE, lit, START_ANGLE, viewBasis } from "../../shared/model-view";

export interface ModelPixels {
	width: number;
	height: number;
	rgba: Uint8Array;
}

/** The longer edge of the picture. */
export const MODEL_PICTURE_EDGE = 1024;
/** Drawn this many times larger each way and averaged down, which is what makes an edge smooth. */
const OVERSAMPLE = 2;
/** White kept around the model, in pixels of the picture. */
const MARGIN = 24;

const LIT = [201, 201, 211] as const;
const SHADE = [112, 112, 122] as const;

/** Each vertex as it stands in the view: right, up and toward the viewer, in the file's own unit. */
function placed(mesh: ModelMesh, basis: readonly number[], centre: readonly number[]): Float32Array {
	const { positions } = mesh;
	const out = new Float32Array(positions.length);
	const [a, b, c, d, e, f, g, h, i] = basis as [number, number, number, number, number, number, number, number, number];
	for (let at = 0; at + 2 < positions.length; at += 3) {
		const x = positions[at]! - centre[0]!;
		const y = positions[at + 1]! - centre[1]!;
		const z = positions[at + 2]! - centre[2]!;
		out[at] = a * x + b * y + c * z;
		out[at + 1] = d * x + e * y + f * z;
		out[at + 2] = g * x + h * y + i * z;
	}
	return out;
}

export function drawModel(model: ModelPreview, edge = MODEL_PICTURE_EDGE): ModelPixels {
	const basis = viewBasis(START_ANGLE, model.upAxis);
	const centre = boundsCentre(model.bounds);
	const meshes = model.meshes.map((mesh) => ({ mesh, points: placed(mesh, basis, centre) }));

	let left = Infinity;
	let right = -Infinity;
	let bottom = Infinity;
	let top = -Infinity;
	for (const { points } of meshes) {
		for (let at = 0; at < points.length; at += 3) {
			const x = points[at]!;
			const y = points[at + 1]!;
			if (x < left) left = x;
			if (x > right) right = x;
			if (y < bottom) bottom = y;
			if (y > top) top = y;
		}
	}
	const scale = (edge - 2 * MARGIN) / (Math.max(right - left, top - bottom) || 1);
	const width = Math.max(1, Math.min(edge, Math.ceil((right - left) * scale) + 2 * MARGIN));
	const height = Math.max(1, Math.min(edge, Math.ceil((top - bottom) * scale) + 2 * MARGIN));

	const w = width * OVERSAMPLE;
	const h = height * OVERSAMPLE;
	const s = scale * OVERSAMPLE;
	const colours = new Uint8Array(w * h * 3).fill(255);
	const depths = new Float32Array(w * h).fill(-Infinity);

	for (const { mesh, points } of meshes) {
		const { indices, colors, baseColor } = mesh;
		const corners = indices ? indices.length : points.length / 3;
		for (let corner = 0; corner + 2 < corners; corner += 3) {
			const i0 = indices ? indices[corner]! : corner;
			const i1 = indices ? indices[corner + 1]! : corner + 1;
			const i2 = indices ? indices[corner + 2]! : corner + 2;
			// In pixels, with Y down, and depths in the same measure.
			const x0 = (points[i0 * 3]! - left) * s + MARGIN * OVERSAMPLE;
			const y0 = (top - points[i0 * 3 + 1]!) * s + MARGIN * OVERSAMPLE;
			const z0 = points[i0 * 3 + 2]! * s;
			const x1 = (points[i1 * 3]! - left) * s + MARGIN * OVERSAMPLE;
			const y1 = (top - points[i1 * 3 + 1]!) * s + MARGIN * OVERSAMPLE;
			const z1 = points[i1 * 3 + 2]! * s;
			const x2 = (points[i2 * 3]! - left) * s + MARGIN * OVERSAMPLE;
			const y2 = (top - points[i2 * 3 + 1]!) * s + MARGIN * OVERSAMPLE;
			const z2 = points[i2 * 3 + 2]! * s;

			// The flat normal. Its third part is twice the area on screen, 0 for a face seen from its side.
			const ax = x1 - x0;
			const ay = y0 - y1;
			const az = z1 - z0;
			const bx = x2 - x0;
			const by = y0 - y2;
			const bz = z2 - z0;
			const nx = ay * bz - az * by;
			const ny = az * bx - ax * bz;
			const nz = ax * by - ay * bx;
			if (nz === 0) continue;
			const minX = Math.max(0, Math.ceil(Math.min(x0, x1, x2) - 0.5));
			const maxX = Math.min(w - 1, Math.floor(Math.max(x0, x1, x2) - 0.5));
			const minY = Math.max(0, Math.ceil(Math.min(y0, y1, y2) - 0.5));
			const maxY = Math.min(h - 1, Math.floor(Math.max(y0, y1, y2) - 0.5));
			// Between two pixels: it covers the middle of none.
			if (minX > maxX || minY > maxY) continue;

			const length = Math.sqrt(nx * nx + ny * ny + nz * nz);
			const light = lit(nx / length, ny / length, nz / length);
			let red: number;
			let green: number;
			let blue: number;
			if (colors || baseColor) {
				const strength = 255 * (COLOR_IN_SHADE + (1 - COLOR_IN_SHADE) * light);
				const own = (part: number) =>
					(baseColor ? baseColor[part]! : 1) *
					(colors ? (colors[i0 * 3 + part]! + colors[i1 * 3 + part]! + colors[i2 * 3 + part]!) / 3 : 1);
				red = Math.min(255, Math.max(0, own(0) * strength));
				green = Math.min(255, Math.max(0, own(1) * strength));
				blue = Math.min(255, Math.max(0, own(2) * strength));
			} else {
				red = SHADE[0] + (LIT[0] - SHADE[0]) * light;
				green = SHADE[1] + (LIT[1] - SHADE[1]) * light;
				blue = SHADE[2] + (LIT[2] - SHADE[2]) * light;
			}

			// How much of each corner a pixel is, stepped along the row.
			const area = (x1 - x0) * (y2 - y0) - (x2 - x0) * (y1 - y0);
			const step1 = (y2 - y0) / area;
			const step2 = (y0 - y1) / area;
			for (let y = minY; y <= maxY; y += 1) {
				const py = y + 0.5 - y0;
				const px = minX + 0.5 - x0;
				let part1 = (px * (y2 - y0) - (x2 - x0) * py) / area;
				let part2 = ((x1 - x0) * py - px * (y1 - y0)) / area;
				let at = y * w + minX;
				for (let x = minX; x <= maxX; x += 1) {
					// A hair past the edge counts, so two triangles that share one leave no gap.
					if (part1 >= -1e-6 && part2 >= -1e-6 && part1 + part2 <= 1.000001) {
						const depth = z0 + part1 * az + part2 * bz;
						if (depth > depths[at]!) {
							depths[at] = depth;
							colours[at * 3] = red;
							colours[at * 3 + 1] = green;
							colours[at * 3 + 2] = blue;
						}
					}
					part1 += step1;
					part2 += step2;
					at += 1;
				}
			}
		}
	}

	const rgba = new Uint8Array(width * height * 4);
	for (let y = 0; y < height; y += 1) {
		for (let x = 0; x < width; x += 1) {
			const out = (y * width + x) * 4;
			for (let part = 0; part < 3; part += 1) {
				let sum = 0;
				for (let row = 0; row < OVERSAMPLE; row += 1) {
					for (let column = 0; column < OVERSAMPLE; column += 1) {
						sum += colours[((y * OVERSAMPLE + row) * w + x * OVERSAMPLE + column) * 3 + part]!;
					}
				}
				rgba[out + part] = Math.round(sum / (OVERSAMPLE * OVERSAMPLE));
			}
			rgba[out + 3] = 255;
		}
	}
	return { width, height, rgba };
}
