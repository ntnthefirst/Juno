import type { DataTree } from "@shared/data-tree";

type DataPreviewProps = {
	format: DataTree["format"];
	text: string;
};

export function DataPreview({ format, text }: DataPreviewProps) {
	return <p>{format} {text.length}</p>;
}
