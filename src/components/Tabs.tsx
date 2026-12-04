import { useCallback, useEffect, useLayoutEffect, useMemo, useRef } from "react";
import { clipTo, useRail } from "../lib/use-rail";
import { Icon, type IconName } from "./Icon";

export type TabItem<Id extends string> = {
	id: Id;
	label: string;
	icon?: IconName;
	/** Drawn as a pill after the label. Null or left out draws nothing. */
	count?: number | null;
	countTone?: "warn" | "accent" | "quiet";
};

type TabsProps<Id extends string> = {
	tabs: TabItem<Id>[];
	value: Id;
	onChange: (id: Id) => void;
	/** Names the group for a screen reader. */
	label: string;
};

const COUNT_TONE = {
	warn: "text-[var(--warn)]",
	accent: "text-[var(--accent)]",
	quiet: "text-[var(--ink-muted)]",
};

/**
 * Tabs drawn as pills (decision 92): the one in view sits on a sunken pill,
 * the others are plain text that firms up under the pointer, with a count in
 * small figures after the label. A hairline under the row closes it off from
 * what the tab shows.
 *
 * The sunken pill is one sheet clipped to the tab in view, so it slides to
 * the tab picked instead of jumping. The row is a rail (`useRail`): a swipe
 * over it steps to the tab beside the one in view, and a press that is
 * dragged carries the pill to the tab under the pointer.
 */
export function Tabs<Id extends string>({ tabs, value, onChange, label }: TabsProps<Id>) {
	const row = useRef<HTMLDivElement>(null);
	const pill = useRef<HTMLSpanElement>(null);
	const ids = useMemo(() => tabs.map((entry) => entry.id), [tabs]);
	const held = useRail(row, { ids, value, onChange });
	const shown = held ?? value;

	const place = useCallback(() => {
		const frame = row.current;
		const sheet = pill.current;
		if (!frame || !sheet) return;
		const chosen = frame.querySelector<HTMLElement>('[data-shown="true"]');
		if (!chosen) {
			sheet.style.opacity = "0";
			return;
		}
		sheet.style.opacity = "1";
		sheet.style.clipPath = clipTo(frame, chosen, "var(--radius-md)");
	}, []);

	// After every render, before it is painted: the tab, the labels or a count may have changed.
	useLayoutEffect(place);

	// A tab picked from the keyboard or by a swipe may be off the edge of a row that scrolls.
	useLayoutEffect(() => {
		row.current?.querySelector<HTMLElement>('[aria-selected="true"]')?.scrollIntoView({ block: "nearest", inline: "nearest" });
	}, [value]);

	// A row that changes size without a render (a font arriving) moves its tabs, and the pill goes with them at once.
	useEffect(() => {
		const frame = row.current;
		if (!frame) return;
		const watch = new ResizeObserver(() => {
			const sheet = pill.current;
			if (!sheet) return;
			sheet.style.transition = "none";
			place();
			void sheet.offsetWidth;
			sheet.style.transition = "";
		});
		watch.observe(frame);
		return () => watch.disconnect();
	}, [place]);

	return (
		<div className="overflow-x-auto border-b border-[var(--line)] pb-3">
		<div ref={row} role="tablist" aria-label={label} className="relative flex w-max items-center gap-1">
			<span
				ref={pill}
				aria-hidden
				className="pointer-events-none absolute inset-0 bg-[var(--sunken)] opacity-0 transition-[clip-path] duration-[var(--duration-bouncy)] ease-[var(--ease-spring)]"
			/>
			{tabs.map((entry) => {
				const active = entry.id === value;
				return (
					<button
						key={entry.id}
						type="button"
						role="tab"
						aria-selected={active}
						data-shown={entry.id === shown}
						data-rail-option={entry.id}
						onClick={() => onChange(entry.id)}
						className={[
							"relative flex h-8 flex-none items-center gap-1.5 rounded-[var(--radius-md)] px-3 text-base whitespace-nowrap transition-[color,background-color,transform] duration-[var(--duration-fast)] ease-[var(--ease)] active:scale-[0.97]",
							entry.id === shown
								? "font-[var(--weight-medium)] text-[var(--ink)]"
								: "text-[var(--ink-muted)] hover:bg-[var(--hover)] hover:text-[var(--ink)]",
						].join(" ")}
					>
						{entry.icon ? <Icon name={entry.icon} size={16} /> : null}
						{entry.label}
						{entry.count !== undefined && entry.count !== null ? (
							<span className={["tabular text-micro", COUNT_TONE[entry.countTone ?? "quiet"]].join(" ")}>{entry.count}</span>
						) : null}
					</button>
				);
			})}
		</div>
		</div>
	);
}
