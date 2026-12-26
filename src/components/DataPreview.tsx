import { useMemo } from "react";
import { dataTree, type DataTree } from "@shared/data-tree";
import { DataTreeView } from "./DataTreeView";
import { TextPreview } from "./TextPreview";

type DataPreviewProps = {
	format: DataTree["format"];
	text: string;
};

/** As much of a file that could not be laid out as is shown as it is. */
const MAX_PLAIN = 200_000;
const CUT_NOTE = "This is the first part of the file. Open it to read the rest.";

/** JSON and XML as lines that fold, or as their own text when they are not valid. */
export function DataPreview({ format, text }: DataPreviewProps) {
	const tree = useMemo(() => dataTree(text, format), [text, format]);
	if (!tree) {
		return <TextPreview text={text.slice(0, MAX_PLAIN)} note={text.length > MAX_PLAIN ? CUT_NOTE : undefined} />;
	}
	return <DataTreeView tree={tree} note={tree.truncated ? CUT_NOTE : undefined} />;
}
