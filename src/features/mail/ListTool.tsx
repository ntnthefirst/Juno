import { useEffect, useRef, useState } from "react";
import { CheckIcon, ChevronDownIcon, ListBulletIcon, NumberedListIcon } from "@heroicons/react/24/outline";
import { softStroke } from "../../components/icon-stroke";
import { TOOLBAR_BUTTON, TOOLBAR_BUTTON_ACTIVE } from "../../components/toolbar-styles";
import { LIST_MARKERS, type ListMarker } from "./list-marker";

type ListToolProps = {
	ordered: boolean;
	/** The caret is in a list of this kind, which is when its marker can be chosen. */
	active: boolean;
	/** The marker that list has now, or null for one the menu does not offer. */
	marker: ListMarker | null;
	onToggle: () => void;
	onPick: (marker: ListMarker) => void;
};

const ROW =
	"flex h-8 w-full items-center gap-2 rounded-[var(--radius-md)] pr-2.5 pl-2 text-left text-base transition-colors duration-[var(--duration-fast)] ease-[var(--ease)] hover:bg-[var(--accent-soft)] focus-visible:bg-[var(--accent-soft)]";

/**
 * One of the two list buttons of the composer. It makes or ends a list, and
 * while the caret is in one it grows a chevron with the markers that list can
 * have. The menu is the same for both kinds, so picking numbers under a
 * bulleted list turns it into a numbered one.
 */
export function ListTool({ ordered, active, marker, onToggle, onPick }: ListToolProps) {
	const root = useRef<HTMLDivElement>(null);
	const [open, setOpen] = useState(false);
	const label = ordered ? "Numbered list" : "Bullet list";
	const ListIcon = ordered ? NumberedListIcon : ListBulletIcon;
	const shown = open && active;

	useEffect(() => {
		if (!shown) return;
		function onPointerDown(event: MouseEvent) {
			if (root.current?.contains(event.target as Node)) return;
			setOpen(false);
		}
		function onKey(event: KeyboardEvent) {
			if (event.key !== "Escape") return;
			// The composer closes on Escape too, so this one is the menu's alone.
			event.stopPropagation();
			setOpen(false);
		}
		document.addEventListener("mousedown", onPointerDown);
		document.addEventListener("keydown", onKey, true);
		return () => {
			document.removeEventListener("mousedown", onPointerDown);
			document.removeEventListener("keydown", onKey, true);
		};
	}, [shown]);

	function choose(next: ListMarker) {
		setOpen(false);
		onPick(next);
	}

	const toggle = (
		<button
			type="button"
			aria-label={label}
			aria-pressed={active}
			title={label}
			onClick={() => {
				setOpen(false);
				onToggle();
			}}
			className={`${TOOLBAR_BUTTON}${active ? ` ${TOOLBAR_BUTTON_ACTIVE} rounded-r-none!` : ""}`}
		>
			<ListIcon width={16} height={16} strokeWidth={softStroke(16)} aria-hidden />
		</button>
	);

	return (
		<div ref={root} className="relative flex">
			{toggle}
			{active ? (
				<button
					type="button"
					aria-label="List marker"
					aria-haspopup="menu"
					aria-expanded={shown}
					title="List marker"
					// The caret stays in the list, so the choice lands where it is.
					onMouseDown={(event) => event.preventDefault()}
					onClick={() => setOpen((current) => !current)}
					className={`${TOOLBAR_BUTTON} relative w-5! rounded-l-none! ${TOOLBAR_BUTTON_ACTIVE} before:absolute before:top-2 before:bottom-2 before:left-0 before:w-px before:bg-[var(--accent-ink)]/30`}
				>
					<ChevronDownIcon width={12} height={12} strokeWidth={softStroke(12)} aria-hidden />
				</button>
			) : null}

			{shown ? (
				<div
					role="menu"
					aria-label="List marker"
					onMouseDown={(event) => event.preventDefault()}
					className="animate-scale absolute top-[calc(100%+4px)] left-0 z-30 w-[228px] rounded-[var(--radius-lg)] border border-[var(--line)] bg-[var(--surface)] p-1.5"
					style={{ boxShadow: "var(--shadow-popover)" }}
				>
					<p className="px-2.5 pt-1.5 pb-1 text-overline text-[var(--ink-muted)] uppercase">List marker</p>
					{LIST_MARKERS.map((item, index) => (
						<div key={item.id} role="none">
							{index > 0 && LIST_MARKERS[index - 1]!.ordered !== item.ordered ? (
								<div className="mx-1 my-1 h-px bg-[var(--line)]" />
							) : null}
							<button
								type="button"
								role="menuitemradio"
								aria-checked={item.id === marker}
								onClick={() => choose(item.id)}
								className={ROW}
							>
								<span className="flex w-4 flex-none justify-center text-[var(--accent)]">
									{item.id === marker ? (
										<CheckIcon width={14} height={14} strokeWidth={softStroke(14)} aria-hidden />
									) : null}
								</span>
								<span className="min-w-0 flex-1 truncate">{item.name}</span>
								<span aria-hidden className="tabular flex-none text-sm text-[var(--ink-muted)]">
									{item.sample}
								</span>
							</button>
						</div>
					))}
					<p className="px-2.5 pt-2 pb-1 text-micro text-[var(--ink-muted)]">
						Some mail apps show a dash or a check as a dot.
					</p>
				</div>
			) : null}
		</div>
	);
}
