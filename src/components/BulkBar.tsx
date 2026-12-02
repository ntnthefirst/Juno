import { useEffect, useState } from "react";
import { announce } from "@/lib/announce";
import { Icon, type IconName } from "./Icon";

export type BulkAction = {
	id: string;
	label: string;
	icon: IconName;
	/** A longer name for the tooltip and a screen reader, when the label is a single word. */
	description?: string;
	/** The keys that do the same, as the tooltip says them. */
	keys?: string;
	danger?: boolean;
	disabled?: boolean;
	onSelect: () => void;
};

type BulkBarProps = {
	/** How many rows are selected. Nothing is drawn at none. */
	count: number;
	/** How many the list holds, when that is known. */
	total?: number | null;
	actions: BulkAction[];
	onClear: () => void;
	/**
	 * `sticky` for a list that is part of a longer page: the bar stays at the
	 * foot of what is in view for as long as the list is, and takes no room.
	 */
	placement?: "float" | "sticky";
};

/** How long the bar takes to leave, which is `--duration-fast`. */
const LEAVE_MS = 120;

type Shown = { count: number; total: number | null };

/**
 * What can be done to the rows that are selected, floating over the foot of
 * the list (the Bulk Bar in each list's Selecting frame). It floats so that
 * selecting a row never pushes the list down under the pointer, and it sits at
 * the bottom because that is where the eye is not reading.
 *
 * It is drawn at two or more rows, and at one in a list where a single row has
 * nothing else showing what can be done to it. The screen decides which by the
 * count it passes. It stays mounted at none, so it can be seen leaving.
 *
 * The parent has to be `relative`: the bar is placed against it.
 */
export function BulkBar({ count, total = null, actions, onClear, placement = "float" }: BulkBarProps) {
	// What it showed last is kept while it leaves, so the count does not drop to
	// nothing in the frames before it has gone.
	const [last, setLast] = useState<Shown | null>(null);
	const [leaving, setLeaving] = useState(false);
	const open = count > 0;
	if (open && (last === null || last.count !== count || last.total !== total || leaving)) {
		setLast({ count, total });
		if (leaving) setLeaving(false);
	}
	if (!open && last !== null && !leaving) setLeaving(true);

	useEffect(() => {
		if (!leaving) return;
		const id = window.setTimeout(() => {
			setLast(null);
			setLeaving(false);
		}, LEAVE_MS);
		return () => window.clearTimeout(id);
	}, [leaving]);

	useEffect(() => {
		if (count > 0) announce(`${count} selected`);
	}, [count]);

	if (last === null) return null;

	return (
		<div
			className={`pointer-events-none z-20 flex justify-center px-4 ${
				placement === "sticky" ? "sticky bottom-5 h-0 items-end" : "absolute inset-x-0 bottom-5"
			}`}
		>
			<div
				role="toolbar"
				aria-label="Selection"
				inert={leaving}
				className={`pointer-events-auto flex max-w-full items-center gap-0.5 rounded-[var(--radius-lg)] border border-[var(--line)] bg-[var(--surface)] p-1.5 pl-4 shadow-[var(--shadow-popover)] ${
					leaving ? "animate-sink" : "animate-lift"
				}`}
			>
				<span className="tabular shrink-0 pr-2 text-dense font-[var(--weight-medium)] whitespace-nowrap text-[var(--ink)]">
					{last.total !== null && last.total >= last.count
						? `${last.count} of ${last.total} selected`
						: `${last.count} selected`}
				</span>
				<span aria-hidden className="mx-1 h-4 w-px shrink-0 bg-[var(--line)]" />
				{actions.map((action) => (
					<button
						key={action.id}
						type="button"
						disabled={action.disabled}
						onClick={action.onSelect}
						aria-label={action.description ?? action.label}
						title={`${action.description ?? action.label}${action.keys ? ` (${action.keys})` : ""}`}
						className={`inline-flex h-8 shrink-0 items-center gap-1.5 rounded-[var(--radius-md)] px-2.5 text-dense font-[var(--weight-medium)] whitespace-nowrap transition-[color,background-color,transform] duration-[var(--duration-fast)] ease-[var(--ease)] active:scale-[0.97] disabled:pointer-events-none disabled:opacity-50 ${
							action.danger
								? "text-[var(--risk)] hover:bg-[var(--risk-soft)]"
								: "text-[var(--ink)] hover:bg-[var(--hover)]"
						}`}
					>
						<Icon name={action.icon} size={14} />
						{action.label}
					</button>
				))}
				<span aria-hidden className="mx-1 h-4 w-px shrink-0 bg-[var(--line)]" />
				<button
					type="button"
					onClick={onClear}
					aria-label="Clear the selection"
					title="Clear the selection (Esc)"
					className="inline-flex h-8 shrink-0 items-center gap-1.5 rounded-[var(--radius-md)] px-2.5 text-dense text-[var(--ink-muted)] transition-[color,background-color,transform] duration-[var(--duration-fast)] ease-[var(--ease)] hover:bg-[var(--hover)] hover:text-[var(--ink)] active:scale-[0.97]"
				>
					Clear
				</button>
			</div>
		</div>
	);
}
