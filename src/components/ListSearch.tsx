import { useEffect, useRef, useState, type ReactNode } from "react";
import { Icon } from "./Icon";
import { Tooltip } from "./Tooltip";
import { COMBOS, formatCombo, matchesCombo } from "../lib/shortcuts";
import { findShown } from "../lib/shown";

type ListSearchProps = {
	value: string;
	onChange: (value: string) => void;
	/** "Search clients". Also the field's accessible name. */
	placeholder: string;
	/** What the bar shows at the left while the search is folded away. */
	leading?: ReactNode;
};

/**
 * A list's own search, inside the bar over the list (decision 92). It is a
 * glyph at the right until it is wanted: a click or Ctrl F opens it across
 * the bar, and it folds back when it is left empty. Text typed into it keeps
 * it open, so a filtered list always shows what it is filtered by.
 *
 * A message or a page that is open finds inside itself with Ctrl F; those
 * listen on the document, which hears the key first, and mark the event
 * handled, so this one stands back. Escape empties the field, and a second
 * Escape folds it.
 */
export function ListSearch({ value, onChange, placeholder, leading }: ListSearchProps) {
	const input = useRef<HTMLInputElement>(null);
	const [wanted, setWanted] = useState(false);
	const open = wanted || value !== "";

	useEffect(() => {
		function onKeyDown(event: KeyboardEvent) {
			if (event.defaultPrevented || !matchesCombo(event, COMBOS.find)) return;
			if (findShown("[role='dialog']")) return;
			event.preventDefault();
			setWanted(true);
			// Already open: the field is there to take the cursor now.
			input.current?.focus();
			input.current?.select();
		}
		window.addEventListener("keydown", onKeyDown);
		return () => window.removeEventListener("keydown", onKeyDown);
	}, []);

	// Opened by a click or the keys: the cursor goes in once the field exists.
	useEffect(() => {
		if (wanted) input.current?.focus();
	}, [wanted]);

	if (!open) {
		return (
			<>
				<div className="flex min-w-0 flex-1 items-center">{leading}</div>
				<Tooltip label={placeholder} keys={formatCombo(COMBOS.find)} side="bottom" className="flex">
					<button
						type="button"
						aria-label={placeholder}
						onClick={() => setWanted(true)}
						className="inline-flex h-8 w-8 flex-none items-center justify-center rounded-[var(--radius-md)] text-[var(--ink-muted)] transition-[color,background-color,transform] duration-[var(--duration-fast)] ease-[var(--ease)] hover:bg-[var(--hover)] hover:text-[var(--ink)] active:scale-90"
					>
						<Icon name="search" size={18} />
					</button>
				</Tooltip>
			</>
		);
	}

	return (
		<label className="animate-fade flex h-8 min-w-0 flex-1 items-center gap-1.5 rounded-[var(--radius-md)] border border-[var(--line)] bg-[var(--sunken)] pr-2 pl-2.5 text-[var(--ink-faint)] transition-[border-color,background-color] duration-[var(--duration-fast)] ease-[var(--ease)] focus-within:border-[var(--focus)] focus-within:bg-[var(--surface)]">
			<Icon name="search" size={16} className="flex-none" />
			<input
				ref={input}
				type="search"
				value={value}
				onChange={(event) => onChange(event.target.value)}
				onBlur={() => {
					if (value === "") setWanted(false);
				}}
				onKeyDown={(event) => {
					if (event.key !== "Escape") return;
					event.preventDefault();
					if (value) onChange("");
					else {
						setWanted(false);
						input.current?.blur();
					}
				}}
				placeholder={placeholder}
				aria-label={placeholder}
				className="min-w-0 flex-1 bg-transparent text-dense text-[var(--ink)] outline-none placeholder:text-[var(--ink-faint)] [&::-webkit-search-cancel-button]:hidden"
			/>
			{value ? (
				<button
					type="button"
					aria-label="Clear search"
					onMouseDown={(event) => event.preventDefault()}
					onClick={() => {
						onChange("");
						input.current?.focus();
					}}
					className="-mr-1 flex h-5 w-5 flex-none items-center justify-center rounded-[var(--radius-sm)] text-[var(--ink-muted)] transition-colors duration-[var(--duration-fast)] ease-[var(--ease)] hover:bg-[var(--hover)] hover:text-[var(--ink)]"
				>
					<Icon name="close" size={12} />
				</button>
			) : (
				<kbd className="flex-none font-sans text-micro text-[var(--ink-faint)]">{formatCombo(COMBOS.find).join(" ")}</kbd>
			)}
		</label>
	);
}
