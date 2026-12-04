import { useEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { Button } from "./Button";
import { ListSearch } from "./ListSearch";
import { Icon, type IconName } from "./Icon";

type ListSearchBarProps = {
	/** What the bar holds at the left while nobody is searching: a segmented filter, or a heading. */
	leading?: ReactNode;
	search: string;
	onSearch: (value: string) => void;
	placeholder: string;
	/** The input's accessible name. Falls back to the placeholder. */
	ariaLabel?: string;
	/** The popover's accessible name. Falls back to "<ariaLabel> filters". */
	filtersAriaLabel?: string;
	/** The controls inside the funnel's popover. Leaving it out hides the funnel entirely. */
	filters?: ReactNode;
	/** How many filters are on, for the badge on the funnel and the Clear filters button. */
	filterCount?: number;
	onClearFilters?: () => void;
};

/** The popover's width, fixed so it can be held inside the window without measuring it. */
const POPOVER_WIDTH = 320;

/**
 * The bar over a list (decision 92): a segmented filter or a heading at the
 * left, and at the right the list's search, a glyph until it is used, and the
 * funnel, which opens a popover under itself and closes on a click outside
 * or Escape. Ctrl F opens the search on every list screen. While a search is
 * typed, the field takes the bar and the left side waits behind it.
 *
 * The mail list (`MailSearchBar.tsx`) had this shape first. Every list of
 * documents or records that needs a search and a handful of filters grows the
 * same parts, so they live here once.
 */
export function ListSearchBar({
	leading,
	search,
	onSearch,
	placeholder,
	ariaLabel,
	filtersAriaLabel,
	filters,
	filterCount = 0,
	onClearFilters,
}: ListSearchBarProps) {
	// Where the popover hangs, read from the funnel when it opens; null is closed.
	const [at, setAt] = useState<{ top: number; left: number } | null>(null);
	const open = at !== null;
	const funnel = useRef<HTMLButtonElement>(null);
	const popover = useRef<HTMLDivElement>(null);
	const label = ariaLabel ?? placeholder;

	// Closes on a click anywhere else and on Escape, like any popover.
	useEffect(() => {
		if (!open) return;
		const onDown = (event: MouseEvent) => {
			if (!(event.target instanceof Node)) return;
			if (funnel.current?.contains(event.target) || popover.current?.contains(event.target)) return;
			setAt(null);
		};
		const onKey = (event: KeyboardEvent) => {
			if (event.key === "Escape") setAt(null);
		};
		document.addEventListener("mousedown", onDown);
		document.addEventListener("keydown", onKey);
		return () => {
			document.removeEventListener("mousedown", onDown);
			document.removeEventListener("keydown", onKey);
		};
	}, [open]);

	function toggle() {
		if (open) {
			setAt(null);
			return;
		}
		const rect = funnel.current?.getBoundingClientRect();
		if (!rect) return;
		// Hung from the funnel's right edge, so it opens towards the page, and kept inside the window.
		const left = Math.max(8, Math.min(rect.right - POPOVER_WIDTH, window.innerWidth - 8 - POPOVER_WIDTH));
		setAt({ top: rect.bottom + 4, left });
	}

	return (
		<div className="flex h-12 flex-none items-center gap-1 px-4">
			<ListSearch value={search} onChange={onSearch} placeholder={label} leading={leading} />
			{filters ? (
				<>
					<button
						ref={funnel}
						type="button"
						aria-label="Filters"
						title="Filters"
						aria-expanded={open}
						onClick={toggle}
						className={[
							"inline-flex h-8 min-w-8 shrink-0 items-center justify-center gap-1 rounded-[var(--radius-md)] px-1.5 transition-[color,background-color,transform] duration-[var(--duration-fast)] ease-[var(--ease)] active:scale-90",
							filterCount > 0 || open
								? "bg-[var(--accent-soft)] text-[var(--accent)]"
								: "text-[var(--ink-muted)] hover:bg-[var(--hover)] hover:text-[var(--ink)]",
						].join(" ")}
					>
						<Icon name="filter" size={18} />
						{filterCount > 0 ? <span className="tabular text-micro">{filterCount}</span> : null}
					</button>
					{at
						? createPortal(
								<div
									ref={popover}
									role="group"
									aria-label={filtersAriaLabel ?? `${label} filters`}
									className="animate-pop fixed z-[60] rounded-[var(--radius-lg)] border border-[var(--line)] bg-[var(--surface)] p-3 shadow-[var(--shadow-popover)]"
									style={{ top: at.top, left: at.left, width: POPOVER_WIDTH }}
								>
									{filters}
									<div className="mt-3 flex justify-between">
										<Button size="dense" disabled={filterCount === 0} onClick={() => onClearFilters?.()}>
											Clear filters
										</Button>
										<Button size="dense" onClick={() => setAt(null)}>
											Done
										</Button>
									</div>
								</div>,
								document.body,
							)
						: null}
				</>
			) : null}
		</div>
	);
}

type FilterToggleProps = {
	label: string;
	icon: IconName;
	on: boolean;
	onClick: () => void;
};

/** A chip inside a filter popover: the funnel's own toggle button shape. */
export function FilterToggle({ label, icon, on, onClick }: FilterToggleProps) {
	return (
		<button
			type="button"
			aria-pressed={on}
			onClick={onClick}
			className={[
				"inline-flex h-[32px] items-center gap-1.5 rounded-[var(--radius-md)] px-2 text-dense transition-[color,background-color,transform] duration-[var(--duration-fast)] ease-[var(--ease)] active:scale-[0.97]",
				on
					? "bg-[var(--accent-soft)] text-[var(--accent)]"
					: "text-[var(--ink-muted)] hover:bg-[var(--hover)] hover:text-[var(--ink)]",
			].join(" ")}
		>
			<Icon name={icon} size={14} />
			{label}
		</button>
	);
}
