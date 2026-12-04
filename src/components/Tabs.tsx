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
 */
export function Tabs<Id extends string>({ tabs, value, onChange, label }: TabsProps<Id>) {
	return (
		<div role="tablist" aria-label={label} className="flex items-center gap-1 overflow-x-auto border-b border-[var(--line)] pb-3">
			{tabs.map((entry) => {
				const active = entry.id === value;
				return (
					<button
						key={entry.id}
						type="button"
						role="tab"
						aria-selected={active}
						onClick={() => onChange(entry.id)}
						className={[
							"flex h-8 flex-none items-center gap-1.5 rounded-[var(--radius-md)] px-3 text-base whitespace-nowrap transition-[color,background-color,transform] duration-[var(--duration-fast)] ease-[var(--ease)] active:scale-[0.97]",
							active
								? "bg-[var(--sunken)] font-[var(--weight-medium)] text-[var(--ink)]"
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
	);
}
