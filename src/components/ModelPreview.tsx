import type { ModelPreview as ModelShape } from "@shared/model-preview";

type ModelPreviewProps = {
	model: ModelShape;
	name: string;
};

export function ModelPreview({ model, name }: ModelPreviewProps) {
	return <p>{name} {model.triangles}</p>;
}
