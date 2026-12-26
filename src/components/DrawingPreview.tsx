import { useCallback, useRef, type KeyboardEvent } from "react";
import type { DrawingPreview as DrawingShape } from "@shared/model-preview";
import { createDrawingPainter } from "../lib/drawing-painter";
import { drawingNote, drawingSummary, formatSize } from "../lib/model-measures";
import { arrowOf, drawingFit, type ViewSize } from "../lib/pan-view";
import { MAX_ZOOM_DRAWING } from "../lib/preview-zoom";
import { useCanvasDrag } from "../lib/use-canvas-drag";
import { useGlCanvas } from "../lib/use-gl-canvas";
import { usePanZoom } from "../lib/use-pan-zoom";
import { NoCanvas } from "./NoCanvas";
import { ZoomControls } from "./ZoomControls";

type DrawingPreviewProps = {
	drawing: DrawingShape;
	name: string;
};

/** Pixels an arrow key moves the drawing. */
const PAN_PER_KEY = 40;

/**
 * A DXF drawing as its lines and words in the theme's ink, moved by dragging
 * and zoomed around the pointer. The arrow keys move over it once it has the
 * focus, and only then, because outside it they go to the next file.
 */
export function DrawingPreview({ drawing, name }: DrawingPreviewProps) {
	const area = useRef<HTMLDivElement>(null);
	const read = useRef(() => place.current);
	const create = useCallback(
		(gl: WebGL2RenderingContext, host: HTMLElement) => createDrawingPainter(gl, host, drawing, () => read.current()),
		[drawing],
	);
	const { redraw, failed } = useGlCanvas(area, create);
	const extent = useCallback(
		(view: ViewSize) => {
			const { min, max } = drawing.bounds;
			const scale = drawingFit(max[0] - min[0], max[1] - min[1], view);
			return { width: (max[0] - min[0]) * scale, height: (max[1] - min[1]) * scale };
		},
		[drawing],
	);
	const { zoom, place, panBy } = usePanZoom(area, { max: MAX_ZOOM_DRAWING, extent, redraw });
	const { dragging, dragProps } = useCanvasDrag(({ x, y }) => panBy(x, y));

	function onKeyDown(event: KeyboardEvent) {
		const way = arrowOf(event.key);
		if (!way || event.ctrlKey || event.metaKey || event.altKey) return;
		// The preview around this one would go to another file.
		event.preventDefault();
		// The view goes the way the arrow points, as it does over a page.
		panBy(-way.x * PAN_PER_KEY, -way.y * PAN_PER_KEY);
	}

	if (failed) return <NoCanvas name={name} reason="This computer cannot draw this CAD drawing. Open it in its app to see it." />;
	const note = drawingNote(drawing);
	return (
		<div className="animate-fade flex h-full min-h-0 flex-col bg-[var(--surface)]">
			<div className="flex h-[48px] shrink-0 items-center justify-between gap-3 border-b border-[var(--line)] px-4">
				<p data-selectable className="tabular min-w-0 truncate text-sm text-[var(--ink-muted)]">
					{drawingSummary(drawing)}
				</p>
				<ZoomControls zoom={zoom} fitLabel="Fit to the window" />
			</div>
			<div
				ref={area}
				role="img"
				tabIndex={0}
				aria-label={`CAD drawing ${name}, ${formatSize(drawing.bounds.min, drawing.bounds.max, drawing.unit)}. The arrow keys move over it.`}
				data-drawing-preview
				onKeyDown={onKeyDown}
				{...dragProps}
				className={`relative min-h-0 flex-1 touch-none overflow-hidden focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-[var(--focus)] ${
					dragging ? "cursor-grabbing" : "cursor-grab"
				}`}
			/>
			{note ? <p className="flex-none border-t border-[var(--line)] px-4 py-2 text-sm text-[var(--ink-muted)]">{note}</p> : null}
		</div>
	);
}
