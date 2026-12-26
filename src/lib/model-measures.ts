import type { DrawingPreview, DrawingUnit, ModelPreview, ModelUnit } from "@shared/model-preview";

/**
 * What the toolbar and the foot of a 3D model's or a CAD drawing's preview
 * say: its measures, how much is in it and what is left out. Figures are
 * written the Belgian way, as everywhere in Juno.
 */

const UNITS: Record<ModelUnit | DrawingUnit, string> = {
	micron: "µm",
	millimeter: "mm",
	centimeter: "cm",
	decimeter: "dm",
	meter: "m",
	kilometer: "km",
	microinch: "µin",
	mil: "mil",
	inch: "in",
	foot: "ft",
	yard: "yd",
	mile: "mi",
};

const COUNT = new Intl.NumberFormat("nl-BE");

/** As many decimals as say something at that size: 7.000, 120,5, 8,25 and 0,0125. */
export function formatMeasure(value: number): string {
	const size = Math.abs(value);
	if (size > 0 && size < 1) return new Intl.NumberFormat("nl-BE", { maximumSignificantDigits: 3 }).format(value);
	const decimals = size >= 1000 ? 0 : size >= 100 ? 1 : 2;
	return new Intl.NumberFormat("nl-BE", { maximumFractionDigits: decimals }).format(value);
}

/** "84 × 84 × 15 mm", or "84 × 84 × 15, no unit in the file". */
export function formatSize(min: readonly number[], max: readonly number[], unit: ModelUnit | DrawingUnit | null): string {
	const sides = min.map((low, axis) => formatMeasure((max[axis] ?? low) - low)).join(" × ");
	return unit ? `${sides} ${UNITS[unit]}` : `${sides}, no unit in the file`;
}

function counted(count: number, one: string, many: string): string {
	return `${COUNT.format(count)} ${count === 1 ? one : many}`;
}

export function modelSummary(model: ModelPreview): string {
	return `${formatSize(model.bounds.min, model.bounds.max, model.unit)} · ${counted(model.triangles, "triangle", "triangles")}`;
}

export function drawingSummary(drawing: DrawingPreview): string {
	const lines = counted(drawing.segments, "line", "lines");
	const layers = counted(drawing.layers.length, "layer", "layers");
	return `${lines} on ${layers} · ${formatSize(drawing.bounds.min, drawing.bounds.max, drawing.unit)}`;
}

/** What a model has that is not on screen, or null when all of it is. */
export function modelNote(model: ModelPreview): string | null {
	if (model.skipped === 0) return null;
	return model.skipped === 1
		? "1 line, point or empty face in this model is not drawn. Open it in its app to see it."
		: `${COUNT.format(model.skipped)} lines, points or empty faces in this model are not drawn. Open it in its app to see them.`;
}

/** What a drawing has that is not on screen, or null when all of it is. */
export function drawingNote(drawing: DrawingPreview): string | null {
	const notes: string[] = [];
	if (drawing.truncated) notes.push("This is the first part of the drawing. Open it in its app to see the rest.");
	if (drawing.skipped === 1) {
		notes.push("1 object in this drawing is of a kind Juno does not draw. Open it in its app to see it.");
	} else if (drawing.skipped > 1) {
		notes.push(
			`${COUNT.format(drawing.skipped)} objects in this drawing are of a kind Juno does not draw. Open it in its app to see them.`,
		);
	}
	return notes.length > 0 ? notes.join(" ") : null;
}
