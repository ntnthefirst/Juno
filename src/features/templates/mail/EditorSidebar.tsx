import type { MailLayout } from "@shared/types";
import { Icon } from "../../../components/Icon";
import type { DropTarget, Selection } from "./canvas/CanvasView";
import { LayerTree } from "./canvas/LayerTree";

/** What the middle of the editor is showing. */
export type EditorMode = "canvas" | "preview" | "code";

type EditorSidebarProps = {
	layout: MailLayout;
	selection: Selection;
	onSelect: (selection: Selection) => void;
	onHidden: (id: string, hidden: boolean) => void;
	onDrop: (id: string, target: DropTarget) => void;
	onStep: (id: string, by: -1 | 1) => void;
	onCollapse: () => void;
};

/**
 * The left panel: what is in the message, as a tree.
 *
 * Who the message goes to and what it is called are over the canvas, where a
 * mail has them, so this column is the layers and nothing else. Which view the
 * middle shows is on the toolbar over the canvas, the way Figma keeps its
 * modes there. The panel folds away, which is what a screen narrow enough to
 * need the room does with it.
 */
export function EditorSidebar({ layout, selection, onSelect, onHidden, onDrop, onStep, onCollapse }: EditorSidebarProps) {
	return (
		<div className="flex h-full min-h-0 w-[240px] flex-none flex-col border-r border-[var(--line)] bg-[var(--surface)]">
			<div className="flex h-[34px] flex-none items-center pr-1.5 pl-3">
				<h2 className="min-w-0 flex-1 text-overline text-[var(--ink-muted)] uppercase">Layers</h2>
				<button
					type="button"
					aria-label="Hide the layers"
					title="Hide the layers"
					onClick={onCollapse}
					className="flex h-[28px] w-[28px] flex-none items-center justify-center rounded-[var(--radius-sm)] text-[var(--ink-muted)] transition-colors duration-[var(--duration-fast)] ease-[var(--ease)] hover:bg-[var(--hover)] hover:text-[var(--ink)] focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-focus"
				>
					<Icon name="sidebar" size={14} />
				</button>
			</div>
			<div className="relative min-h-0 flex-1 overflow-y-auto px-1.5 pb-1.5">
				<LayerTree
					layout={layout}
					selection={selection}
					onSelect={onSelect}
					onHidden={onHidden}
					onDrop={onDrop}
					onStep={onStep}
				/>
			</div>
		</div>
	);
}
