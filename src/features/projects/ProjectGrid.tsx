import { useLayoutEffect, useRef } from "react";
import type { ProjectSummary, ProjectsView } from "@shared/types";
import { Checkbox } from "../../components/Checkbox";
import { Icon } from "../../components/Icon";
import { contextMenuFor } from "../../lib/native-menu";
import type { ListSelectionApi } from "../../lib/use-list-selection";
import { formatCents, formatDate, LINK_ICONS, LINK_LABELS } from "./format";
import { ProjectCover } from "./ProjectCover";
import { StatusBadge } from "../../components/StatusBadge";

type ProjectGridProps = {
	rows: ProjectSummary[];
	size: ProjectsView["size"];
	previews: boolean;
	/** What is selected, and what a click, a key and a right click do to it. */
	list: ListSelectionApi;
	/** How many cards fit across, told whenever it changes, for the up and down arrows. */
	onColumns: (columns: number) => void;
	onOpen: (project: ProjectSummary) => void;
	onRemove: (project: ProjectSummary) => void;
	onArchiveMany: (ids: string[]) => void;
	onDeleteMany: (ids: string[]) => void;
	/** The main process could not do what the menu asked. */
	onFailed: (message: string) => void;
};

/**
 * Tile widths, as a minimum for an auto-fill grid rather than a column count.
 * A fixed count leaves a card stretched across half the screen on a wide
 * window, and four cards crushed to nothing on a narrow one.
 */
const MINIMUM: Record<ProjectsView["size"], string> = {
	small: "180px",
	medium: "240px",
	large: "320px",
};

/** Covers keep 16:10, which is the shape of a screenshot of almost anything. */
const COVER_HEIGHT: Record<ProjectsView["size"], string> = {
	small: "h-[112px]",
	medium: "h-[150px]",
	large: "h-[200px]",
};

/**
 * A click selects a card and a double click or Enter opens it. A card has no
 * avatar for the box to stand in for, so the box sits at its top left: under
 * the pointer, and on every card once several are selected.
 */
export function ProjectGrid({
	rows,
	size,
	previews,
	list,
	onColumns,
	onOpen,
	onRemove,
	onArchiveMany,
	onDeleteMany,
	onFailed,
}: ProjectGridProps) {
	const { held } = list;
	const selecting = held.size >= 2;
	const grid = useRef<HTMLUListElement>(null);
	// The cards level with the first are the ones on the first row.
	useLayoutEffect(() => {
		const element = grid.current;
		if (!element) return;
		const measure = () => {
			const cards = Array.from(element.children) as HTMLElement[];
			const top = cards[0]?.offsetTop;
			onColumns(Math.max(1, cards.filter((card) => card.offsetTop === top).length));
		};
		measure();
		const observer = new ResizeObserver(measure);
		observer.observe(element);
		return () => observer.disconnect();
	}, [onColumns, rows.length, size]);
	// A right click on one of several selected rows acts on all of them, and on a row outside the selection on that row.
	const menuFor = (row: ProjectSummary, ids: string[]) =>
		ids.length > 1
			? contextMenuFor(
					{ kind: "project", id: row.id, context: "several" },
					{ archive: () => onArchiveMany(ids), delete: () => onDeleteMany(ids), failed: onFailed },
				)
			: contextMenuFor({ kind: "project", id: row.id }, { open: () => onOpen(row), delete: () => onRemove(row), failed: onFailed });
	return (
		<>
			<ul
				ref={grid}
				className="grid gap-4"
				style={{ gridTemplateColumns: `repeat(auto-fill, minmax(${MINIMUM[size]}, 1fr))` }}
			>
				{rows.map((row) => {
					const checked = held.has(row.id);
					return (
						<li key={row.id} className="group relative">
							<div
								{...list.rowProps(row.id)}
								onContextMenu={(event) => menuFor(row, list.targets(row.id))(event)}
								className={[
									"flex h-full w-full flex-col overflow-hidden rounded-[var(--radius-lg)] border text-left transition-[color,background-color,border-color,transform] duration-[var(--duration-fast)] ease-[var(--ease)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus)] active:scale-[0.99]",
									checked
										? "border-[var(--accent)] bg-[var(--accent-soft)]"
										: "border-[var(--line)] bg-[var(--surface)] hover:border-[var(--line-strong)] hover:bg-[var(--hover)]",
								].join(" ")}
							>
								{previews ? (
									<ProjectCover
										assetId={row.coverAssetId}
										name={row.name}
										className={`w-full border-b border-[var(--line)] ${COVER_HEIGHT[size]}`}
									/>
								) : null}

								<div className={`flex min-w-0 flex-1 flex-col gap-1 p-3 ${previews ? "" : "pl-11"}`}>
									<div className="flex min-w-0 items-start gap-2">
										<span className="min-w-0 flex-1 truncate font-[var(--weight-medium)]">
											{row.name}
										</span>
										{row.status ? <StatusBadge label={row.status.label} tone={row.status.tone} /> : null}
									</div>

									<span className="truncate text-sm text-[var(--ink-muted)]">
										{row.clientName ?? "Your own work"}
									</span>

									<div className="mt-1 flex items-center gap-3 text-[var(--ink-faint)]">
										{row.linkKinds.map((kind) => (
											// A row of silent glyphs otherwise. The title is what a person
											// hovering gets, and the alternative is a card full of words.
											<span key={kind} title={LINK_LABELS[kind]}>
												<Icon name={LINK_ICONS[kind]} size={14} />
											</span>
										))}
										{row.assetCount > 0 ? (
											<span className="tabular flex items-center gap-1 text-micro">
												<Icon name="image" size={14} />
												{row.assetCount}
											</span>
										) : null}
										{row.commandCount > 0 ? <Icon name="terminal" size={14} /> : null}

										<span className="tabular ml-auto whitespace-nowrap text-micro">
											{row.dueOn ? formatDate(row.dueOn) : formatCents(row.agreedValueCents)}
										</span>
									</div>
								</div>
							</div>
							<label
								className={[
									"absolute top-2 left-2 flex size-8 items-center justify-center",
									selecting
										? ""
										: "opacity-0 transition-opacity duration-[var(--duration-fast)] ease-[var(--ease)] group-hover:opacity-100 has-[:focus-visible]:opacity-100",
								].join(" ")}
							>
								<Checkbox
									checked={checked}
									onChange={(event) => list.toggle(row.id, (event.nativeEvent as MouseEvent).shiftKey)}
									aria-label={`Select ${row.name}`}
								/>
							</label>
						</li>
					);
				})}
			</ul>

		</>
	);
}
