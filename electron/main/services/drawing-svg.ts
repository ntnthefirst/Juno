/**
 * A DXF drawing as an SVG, for an agent that asks to look at one (decision
 * 87): dark lines on white, and its words. The window that draws pictures for
 * an agent draws it as any SVG, and what is sent is that drawing.
 *
 * The words are a stranger's, so each is escaped. The size has a ceiling: a
 * line is whole numbers on a sheet twice the size of the picture, at most
 * twenty characters each way, and a line shorter than a point of that sheet is
 * left out, as are words too small to read in it.
 *
 * No Electron import.
 */
import { TEXT_LINE_SPACING, type DrawingPreview, type DrawingText } from "../../shared/model-preview";

/** The longer edge of the picture, and of the finer sheet its coordinates are on. */
const EDGE = 1568;
const SHEET = EDGE * 2;
const MARGIN = 96;
/** Lines are stroked a run at a time: one path of half a million is slow to draw. */
const RUN = 4_000;
/** The lowest letters kept, on the sheet: four pixels in the picture. */
const LOWEST_LETTER = 8;
const MAX_WORDS = 500_000;
/** How high a capital is, as a part of the size of its type. */
const CAPITAL = 0.72;

/** Text that is safe between two tags. What XML does not allow at all is left out. */
export function escapeXml(text: string): string {
	return text
		.replace(/[^\t\n\r\u0020-\ud7ff\ue000-\ufffd\u{10000}-\u{10ffff}]/gu, "")
		.replace(/&/g, "&amp;")
		.replace(/</g, "&lt;")
		.replace(/>/g, "&gt;")
		.replace(/"/g, "&quot;")
		.replace(/'/g, "&#39;");
}

export function drawingSvg(drawing: DrawingPreview): string {
	const { min, max } = drawing.bounds;
	const across = max[0] - min[0];
	const upright = max[1] - min[1];
	const scale = (SHEET - 2 * MARGIN) / (Math.max(across, upright) || 1);
	const width = Math.ceil(across * scale) + 2 * MARGIN;
	const height = Math.ceil(upright * scale) + 2 * MARGIN;
	const placeX = (x: number) => Math.round((x - min[0]) * scale) + MARGIN;
	const placeY = (y: number) => Math.round((max[1] - y) * scale) + MARGIN;

	const paths: string[] = [];
	let run: string[] = [];
	const flush = () => {
		if (run.length > 0) paths.push(`<path d="${run.join("")}"/>`);
		run = [];
	};
	for (const { points, starts, closed } of drawing.layers) {
		for (let line = 0; line < closed.length; line += 1) {
			const first = starts[line]!;
			const last = starts[line + 1]! - 1;
			let x = placeX(points[first * 2]!);
			let y = placeY(points[first * 2 + 1]!);
			run.push(`M${x} ${y}`);
			let drawn = 0;
			for (let point = first + 1; point <= last; point += 1) {
				const nextX = placeX(points[point * 2]!);
				const nextY = placeY(points[point * 2 + 1]!);
				if (nextX === x && nextY === y) continue;
				x = nextX;
				y = nextY;
				drawn += 1;
				run.push(`L${x} ${y}`);
			}
			if (drawn === 0) run.pop();
			else if (closed[line]) run.push("Z");
			if (run.length >= RUN) flush();
		}
	}
	flush();

	const words: string[] = [];
	let written = 0;
	const write = (text: DrawingText) => {
		const letters = text.height * scale;
		if (letters < LOWEST_LETTER || written >= MAX_WORDS) return;
		const x = placeX(text.x);
		const y = placeY(text.y);
		const turn = Math.round(-text.rotation * 100) / 100;
		const anchor = text.align === "center" ? ' text-anchor="middle"' : text.align === "right" ? ' text-anchor="end"' : "";
		text.text.split("\n").forEach((line, index) => {
			if (line.trim() === "") return;
			const safe = escapeXml(line);
			written += safe.length;
			const down = Math.round(index * letters * TEXT_LINE_SPACING);
			words.push(
				`<text transform="translate(${x} ${y}) rotate(${turn})" y="${down}" font-size="${Math.round(letters / CAPITAL)}"${anchor}>${safe}</text>`,
			);
		});
	};
	for (const layer of drawing.layers) layer.texts.forEach(write);

	const shrink = EDGE / Math.max(width, height);
	return [
		`<svg xmlns="http://www.w3.org/2000/svg" width="${Math.max(1, Math.round(width * shrink))}" height="${Math.max(1, Math.round(height * shrink))}" viewBox="0 0 ${width} ${height}">`,
		`<rect width="${width}" height="${height}" fill="#ffffff"/>`,
		'<g fill="none" stroke="#111116" stroke-width="2.5" stroke-linecap="square">',
		...paths,
		"</g>",
		'<g fill="#111116" font-family="Inter, Segoe UI, Arial, sans-serif">',
		...words,
		"</g></svg>",
	].join("");
}
