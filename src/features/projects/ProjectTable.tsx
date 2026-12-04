import type { ProjectSummary } from "@shared/types";
import { Checkbox } from "../../components/Checkbox";
import { Icon } from "../../components/Icon";
import { RecordLink } from "../../components/RecordLink";
import { StatusBadge } from "../../components/StatusBadge";
import { contextMenuFor } from "../../lib/native-menu";
import type { ListSelectionApi } from "../../lib/use-list-selection";
import { requestOpenClient } from "../../lib/open-client";
import { formatCents, formatDate, LINK_ICONS, LINK_LABELS } from "./format";
import { ProjectCover } from "./ProjectCover";

type ProjectTableProps = {
	rows: ProjectSummary[];
	/**
	 * rows carries a thumbnail and a line of description. list is one 36px line
	 * each, which is the shape for two hundred projects and a narrow window.
	 */
	dense: boolean;
	/** What is selected, and what a click, a key and a right click do to it. */
	list: ListSelectionApi;
	onOpen: (project: ProjectSummary) => void;
	onRemove: (project: ProjectSummary) => void;
	onArchiveMany: (ids: string[]) => void;
	onDeleteMany: (ids: string[]) => void;
	/** The main process could not do what the menu asked. */
	onFailed: (message: string) => void;
};

const HEADS = ["Project", "Client", "Status", "Due", "Value"];

/**
 * Rows are the structure. No outer border, no filled header, no card, per
 * brand/BRAND.md section 7. The two layouts share one table because the only
 * thing that differs is whether a row carries a thumbnail and a second line.
 *
 * A click selects a row and a double click or Enter opens it. The box takes
 * the thumbnail's place, or in the one-line list a slot of its own in front of
 * the name: under the pointer, and on every row once several are selected.
 */
export function ProjectTable({ rows, dense, list, onOpen, onRemove, onArchiveMany, onDeleteMany, onFailed }: ProjectTableProps) {
	const { held } = list;
	const selecting = held.size >= 2;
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
			<table className="w-full table-fixed border-collapse">
				{/* Project is the only column with no width: table-layout fixed
					gives it whatever the other four leave behind. */}
				<colgroup>
					<col />
					<col className="w-44" />
					<col className="w-32" />
					<col className="w-28" />
					<col className="w-32" />
				</colgroup>
				<thead>
					<tr>
						{HEADS.map((head) => (
							<th
								key={head}
								className={[
									"border-b border-[var(--line)] px-3 pb-2 text-sm font-[var(--weight-medium)] text-[var(--ink-muted)]",
									head === "Due" || head === "Value" ? "text-right" : "text-left",
								].join(" ")}
							>
								{head}
							</th>
						))}
					</tr>
				</thead>
				<tbody>
					{rows.map((row) => {
						const checked = held.has(row.id);
						return (
							<tr
								key={row.id}
								{...list.rowProps(row.id)}
								onContextMenu={(event) => menuFor(row, list.targets(row.id))(event)}
								className={`group outline-none [&>td]:transition-colors [&>td]:duration-[var(--duration-fast)] [&>td]:ease-[var(--ease)] [&>td:first-child]:rounded-l-[var(--radius-md)] [&>td:last-child]:rounded-r-[var(--radius-md)] ${
									checked
										? "[&>td]:border-transparent [&>td]:bg-[var(--accent-soft)]"
										: "hover:[&>td]:bg-[var(--hover)] focus-visible:[&>td]:bg-[var(--hover)] active:[&>td]:bg-[var(--line)]/50"
								}`}
							>
								<td
									className="border-b border-[var(--line)] px-3 text-dense"
									style={dense ? { height: "var(--row-height)" } : undefined}
								>
									<div className="flex w-full items-center gap-3 py-1">
										<span
											className={`relative flex flex-none items-center justify-center ${dense ? "size-7" : "h-[40px] w-[64px]"}`}
										>
											{dense ? null : (
												<span className={selecting ? "invisible" : "group-hover:invisible"}>
													<ProjectCover
														assetId={row.coverAssetId}
														name={row.name}
														compact
														className="h-[40px] w-[64px] flex-none rounded-[var(--radius-sm)] border border-[var(--line)]"
													/>
												</span>
											)}
											<label
												className={[
													"absolute inset-0 flex items-center justify-center transition-opacity duration-[var(--duration-fast)] ease-[var(--ease)]",
													selecting ? "" : "opacity-0 group-hover:opacity-100 has-[:focus-visible]:opacity-100",
												].join(" ")}
											>
												<Checkbox
													checked={checked}
													onChange={(event) => list.toggle(row.id, (event.nativeEvent as MouseEvent).shiftKey)}
													aria-label={`Select ${row.name}`}
												/>
											</label>
										</span>
										<div className="flex min-w-0 flex-1 items-center text-left">
											<span className="min-w-0 flex-1">
												<span className="flex items-center gap-2">
													<span className="truncate">{row.name}</span>
													{row.linkKinds.map((kind) => (
														<span
															key={kind}
															title={LINK_LABELS[kind]}
															className="flex-none text-[var(--ink-faint)]"
														>
															<Icon name={LINK_ICONS[kind]} size={13} />
														</span>
													))}
												</span>
												{dense || !row.description ? null : (
													<span className="mt-0.5 block truncate text-sm text-[var(--ink-muted)]">
														{row.description}
													</span>
												)}
											</span>
										</div>
									</div>
								</td>
								<td className="border-b border-[var(--line)] px-3 text-dense text-[var(--ink-muted)]">
									{row.clientId && row.clientName && !selecting ? (
										// The client opens on its own; the rest of the row still opens the project.
										<RecordLink tone="quiet" onOpen={() => requestOpenClient(row.clientId!, row.clientName!)}>
											{row.clientName}
										</RecordLink>
									) : (
										<span className="block truncate">{row.clientName ?? "Your own work"}</span>
									)}
								</td>
								<td className="border-b border-[var(--line)] px-3 text-dense">
									{row.status ? (
										<StatusBadge label={row.status.label} tone={row.status.tone} />
									) : null}
								</td>
								<td className="tabular truncate border-b border-[var(--line)] px-3 text-right text-dense text-[var(--ink-muted)]">
									{formatDate(row.dueOn)}
								</td>
								<td className="tabular truncate border-b border-[var(--line)] px-3 text-right text-dense text-[var(--ink-muted)]">
									{formatCents(row.agreedValueCents)}
								</td>
							</tr>
						);
					})}
				</tbody>
			</table>

		</>
	);
}
