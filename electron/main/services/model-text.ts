/**
 * What Juno says about a 3D model and a CAD drawing in words: for an agent,
 * which is given their measures and the words in them, and for a person when
 * one cannot be drawn. No Electron import.
 */
import type {
	DrawingPreview,
	DrawingRefusal,
	DrawingUnit,
	ModelPreview,
	ModelRefusal,
	ModelUnit,
} from "../../shared/model-preview";

export const MODEL_REFUSALS: Record<ModelRefusal, string> = {
	unreadable: "This 3D model could not be read. Open it in its app to see it.",
	empty: "This 3D model has no surfaces to draw. Open it in its app to see it.",
	"too-large": "This 3D model is larger than Juno draws. Open it in its app to see it.",
	compressed: "This 3D model is compressed in a way Juno does not read. Open it in its app to see it.",
	"external-buffers": "This 3D model keeps its shape in separate files, which Juno does not read. Open it in its app to see it.",
};

export const DRAWING_REFUSALS: Record<DrawingRefusal, string> = {
	unreadable: "This CAD drawing could not be read. Open it in its app to see it.",
	empty: "This CAD drawing has no lines Juno can draw. Open it in its app to see it.",
	"too-large": "This CAD drawing is larger than Juno draws. Open it in its app to see it.",
	binary: "This CAD drawing is saved as a binary DXF, which Juno does not read. Open it in its app to see it.",
};

/** A measure with at most three decimals, and none it does not need. */
function measure(value: number): string {
	return String(Number(value.toFixed(3)));
}

function size(min: readonly number[], max: readonly number[], unit: ModelUnit | DrawingUnit | null): string {
	const sides = min.map((low, axis) => measure((max[axis] ?? low) - low)).join(" x ");
	return unit ? `${sides} (${unit})` : `${sides} (the file states no unit)`;
}

/** The named parts of a model said at most, so a large assembly stays readable. */
const MAX_NAMES = 100;

function names(label: string, all: (string | null)[]): string[] {
	const named = [...new Set(all.filter((name): name is string => Boolean(name?.trim())))];
	if (named.length === 0) return [];
	const more = named.length > MAX_NAMES ? `, and ${named.length - MAX_NAMES} more` : "";
	return [`${label}: ${named.slice(0, MAX_NAMES).join(", ")}${more}`];
}

export function modelAsText(model: ModelPreview): string {
	return [
		`3D model, ${model.upAxis.toUpperCase()} up`,
		`Size, x by y by z: ${size(model.bounds.min, model.bounds.max, model.unit)}`,
		`Triangles: ${model.triangles}`,
		`Parts: ${model.meshes.length}`,
		...names("Names", model.meshes.map((mesh) => mesh.name)),
		...(model.skipped > 0 ? [`Not drawn: ${model.skipped}`] : []),
	].join("\n");
}

export function drawingAsText(drawing: DrawingPreview): string {
	const words = drawing.layers.flatMap((layer) => layer.texts.map((text) => text.text.trim())).filter(Boolean);
	return [
		"CAD drawing",
		`Size, x by y: ${size(drawing.bounds.min, drawing.bounds.max, drawing.unit)}`,
		`Lines: ${drawing.segments}`,
		...names("Layers", drawing.layers.map((layer) => layer.name)),
		...(drawing.skipped > 0 ? [`Objects not drawn: ${drawing.skipped}`] : []),
		...(drawing.truncated ? ["The drawing is longer than Juno reads, so this is its first part."] : []),
		...(words.length > 0 ? ["", "Words in the drawing:", ...words] : []),
	].join("\n");
}
