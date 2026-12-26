import type { DrawingPreview as DrawingShape } from "@shared/model-preview";

type DrawingPreviewProps = {
	drawing: DrawingShape;
	name: string;
};

export function DrawingPreview({ drawing, name }: DrawingPreviewProps) {
	return <p>{name} {drawing.segments}</p>;
}
