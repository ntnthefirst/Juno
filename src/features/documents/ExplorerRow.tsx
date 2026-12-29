import type { HTMLAttributes } from "react";
import { FileName } from "../../components/FileName";
import { modifiedLabel } from "../../lib/modified-label";
import { formatBytes } from "../projects/format";
import { belongsTo } from "./belongs-to";
import { SpecimenMark } from "./SpecimenMark";
import { modifiedOf, nameOf, projectOf, sizeOf, typeOf, type DateColumn, type ExplorerItem, type WhereColumn } from "./explorer-items";
import { ExplorerIcon } from "./ExplorerIcon";
import { STATUS_TONES, statusOf } from "./item-status";
import { OFFSCREEN_ROW } from "./offscreen-row";
import { RenameField } from "./RenameField";
import { RowShell } from "./RowShell";

type ExplorerRowProps = {
	item: ExplorerItem;
	/** The row's own handlers and state, from the list that owns the selection. */
	bind: HTMLAttributes<HTMLElement> & { ref: (element: HTMLElement | null) => void; draggable?: boolean };
	columns: string;
	selected: boolean;
	/** Cut and waiting for a paste: drawn faded, as a file manager does. */
	cut: boolean;
	/** A drag is over this folder row. */
	dropping: boolean;
	renaming: boolean;
	onRename: (name: string) => void;
	onRenameEnd: () => void;
	statusLabels: ReadonlyMap<string, string>;
	whereColumn: WhereColumn | null;
	dateColumn: DateColumn;
};

/** Where a document is kept, for a list that is not one record's own. */
function whereOf(item: ExplorerItem): string {
	if (item.kind !== "document") return "";
	return item.record.clientName || item.record.projectName ? belongsTo(item.record) : "No client";
}

/**
 * One row of the list: what it is, its name, type, size, when it changed and
 * its status. A document with more than one version says how many beside its
 * name. 36px, and the numbers line up.
 */
export function ExplorerRow({
	item,
	bind,
	columns,
	selected,
	cut,
	dropping,
	renaming,
	onRename,
	onRenameEnd,
	statusLabels,
	whereColumn,
	dateColumn,
}: ExplorerRowProps) {
	const status = statusOf(item, statusLabels);
	const size = sizeOf(item);
	const versions = item.kind === "document" && item.record.sourceKind !== "page" ? item.record.versionCount : null;

	return (
		<RowShell
			asButton={!renaming}
			{...bind}
			style={{ gridTemplateColumns: columns, height: "var(--row-height)", ...OFFSCREEN_ROW }}
			className={`grid w-full cursor-default items-center gap-3 rounded-[var(--radius-md)] px-3 text-left text-dense transition-colors duration-[var(--duration-fast)] ease-[var(--ease)] focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-[var(--focus)] ${
				dropping
					? "bg-[var(--accent-soft)] ring-1 ring-[var(--accent)] ring-inset"
					: selected
						? "bg-[var(--accent-soft)]"
						: "hover:bg-[var(--hover)]"
			} ${cut ? "opacity-55" : ""}`}
		>
			<span className="flex min-w-0 items-center gap-2.5">
				<span className="flex w-5 flex-none justify-center">
					<ExplorerIcon item={item} size={16} />
				</span>
				{renaming ? (
					<RenameField value={nameOf(item)} onCommit={onRename} onCancel={onRenameEnd} />
				) : (
					<FileName name={nameOf(item)} className={selected ? "text-[var(--ink)]" : ""} />
				)}
				{item.kind === "document" && item.record.isSpecimen ? <SpecimenMark /> : null}
				{versions !== null && versions > 1 ? (
					<span className="tabular flex-none text-micro text-[var(--ink-muted)]" title={`${versions} versions`}>
						v{versions}
					</span>
				) : null}
			</span>
			{whereColumn ? (
				<span className="min-w-0 truncate text-[var(--ink-muted)]">{whereColumn === "project" ? projectOf(item) : whereOf(item)}</span>
			) : null}
			<span className="min-w-0 truncate text-[var(--ink-muted)]">{typeOf(item)}</span>
			<span className="tabular truncate text-right text-[var(--ink-muted)]">{size === null ? "" : formatBytes(size)}</span>
			<span className="tabular truncate text-[var(--ink-muted)]">{modifiedLabel(dateColumn === "added" ? item.record.createdAt : modifiedOf(item))}</span>
			<span className={`min-w-0 truncate ${status ? STATUS_TONES[status.tone] : ""}`}>{status?.text ?? ""}</span>
		</RowShell>
	);
}
