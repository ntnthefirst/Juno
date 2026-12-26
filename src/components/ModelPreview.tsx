import { useCallback, useRef, useState, type KeyboardEvent } from "react";
import type { ModelPreview as ModelShape } from "@shared/model-preview";
import { boundsDiagonal, START_ANGLE } from "@shared/model-view";
import { formatSize, modelNote, modelSummary } from "../lib/model-measures";
import { createModelPainter, type ModelLook } from "../lib/model-painter";
import { arrowOf, modelFit, turned, type ViewSize } from "../lib/pan-view";
import { MAX_ZOOM_MODEL } from "../lib/preview-zoom";
import { useCanvasDrag } from "../lib/use-canvas-drag";
import { useGlCanvas } from "../lib/use-gl-canvas";
import { usePanZoom } from "../lib/use-pan-zoom";
import { NoCanvas } from "./NoCanvas";
import { Segmented, type SegmentedOption } from "./Segmented";
import { ZoomControls } from "./ZoomControls";

type ModelPreviewProps = {
	model: ModelShape;
	name: string;
};

const LOOKS: SegmentedOption<ModelLook>[] = [
	{ id: "solid", label: "Solid" },
	{ id: "edges", label: "Edges" },
];

/** Radians to a pixel of a drag, and to a press of an arrow key. */
const TURN_PER_PIXEL = 0.008;
const TURN_PER_KEY = Math.PI / 18;
/** Pixels an arrow key moves it with Shift held. */
const PAN_PER_KEY = 40;

/**
 * A 3D model to turn: solid in greys, or in the colours the file gives, and as
 * the edges of its triangles. A drag turns it; with Shift, or with the middle
 * or right button, it moves it. The arrow keys do the same once the model has
 * the focus, and only then, because outside it they go to the next file.
 */
export function ModelPreview({ model, name }: ModelPreviewProps) {
	const area = useRef<HTMLDivElement>(null);
	const angle = useRef(START_ANGLE);
	const [look, setLook] = useState<ModelLook>("solid");
	const shownLook = useRef(look);

	const read = useRef(() => ({ place: place.current, angle: angle.current, look: shownLook.current }));
	const create = useCallback(
		(gl: WebGL2RenderingContext, host: HTMLElement) => createModelPainter(gl, host, model, () => read.current()),
		[model],
	);
	const { redraw, failed } = useGlCanvas(area, create);
	const extent = useCallback(
		(view: ViewSize) => {
			const side = boundsDiagonal(model.bounds) * modelFit(boundsDiagonal(model.bounds), view);
			return { width: side, height: side };
		},
		[model],
	);
	const { zoom, place, panBy } = usePanZoom(area, { max: MAX_ZOOM_MODEL, extent, redraw });

	function turn(yaw: number, pitch: number) {
		angle.current = turned(angle.current, yaw, pitch);
		redraw();
	}

	const { dragging, dragProps } = useCanvasDrag(({ x, y, button, shift }) => {
		if (button !== 0 || shift) panBy(x, y);
		else turn(-x * TURN_PER_PIXEL, y * TURN_PER_PIXEL);
	});

	function onKeyDown(event: KeyboardEvent) {
		const way = arrowOf(event.key);
		if (!way || event.ctrlKey || event.metaKey || event.altKey) return;
		// The preview around this one would go to another file.
		event.preventDefault();
		if (event.shiftKey) panBy(way.x * PAN_PER_KEY, way.y * PAN_PER_KEY);
		else turn(-way.x * TURN_PER_KEY, way.y * TURN_PER_KEY);
	}

	if (failed) return <NoCanvas name={name} reason="This computer cannot draw this 3D model. Open it in its app to see it." />;
	const note = modelNote(model);
	return (
		<div className="animate-fade flex h-full min-h-0 flex-col">
			<div className="flex h-[48px] shrink-0 items-center justify-between gap-3 border-b border-[var(--line)] bg-[var(--surface)] px-4">
				<p data-selectable className="tabular min-w-0 truncate text-sm text-[var(--ink-muted)]">
					{modelSummary(model)}
				</p>
				<div className="flex shrink-0 items-center gap-3">
					<Segmented
						size="compact"
						label="Draw as"
						options={LOOKS}
						value={look}
						onChange={(next) => {
							shownLook.current = next;
							setLook(next);
							redraw();
						}}
					/>
					<ZoomControls zoom={zoom} fitLabel="Fit to the window" />
				</div>
			</div>
			<div
				ref={area}
				role="img"
				tabIndex={0}
				aria-label={`3D model ${name}, ${formatSize(model.bounds.min, model.bounds.max, model.unit)}. The arrow keys turn it.`}
				data-model-preview
				onKeyDown={onKeyDown}
				{...dragProps}
				className={`relative min-h-0 flex-1 touch-none overflow-hidden bg-[var(--sunken)] focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-[var(--focus)] ${
					dragging ? "cursor-grabbing" : "cursor-grab"
				}`}
			/>
			{note ? <p className="flex-none border-t border-[var(--line)] bg-[var(--surface)] px-4 py-2 text-sm text-[var(--ink-muted)]">{note}</p> : null}
		</div>
	);
}
