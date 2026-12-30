import { useRef, useState } from "react";
import { formatMoment } from "@shared/mail-times";
import { Icon } from "../../components/Icon";
import { ContextMenu, type MenuItem } from "../../components/Menu";
import { MomentDialog } from "./MomentDialog";
import { NO_REMINDER, type Remind } from "./remind";

const DAYS: [number, string][] = [
	[2, "2 days"],
	[4, "4 days"],
	[7, "1 week"],
];

type RemindChoiceProps = {
	value: Remind;
	onChange: (value: Remind) => void;
	disabled?: boolean;
};

/** One quiet button beside Send. Its label says the choice once one is made. */
export function RemindChoice({ value, onChange, disabled = false }: RemindChoiceProps) {
	const trigger = useRef<HTMLButtonElement>(null);
	const [at, setAt] = useState<{ x: number; y: number } | null>(null);
	const [picking, setPicking] = useState(false);

	const chosen =
		value.days !== null
			? (DAYS.find(([days]) => days === value.days)?.[1] ?? `${value.days} days`)
			: value.until !== null
				? formatMoment(value.until)
				: null;

	const items: MenuItem[] = [
		...DAYS.map(([days, label]) => ({
			id: `days-${days}`,
			label: `If no reply in ${label}`,
			onSelect: () => onChange({ days, until: null }),
		})),
		{ id: "pick", label: "Pick a date...", separatorBefore: true, onSelect: () => setPicking(true) },
		...(chosen ? [{ id: "off", label: "Do not remind me", separatorBefore: true, onSelect: () => onChange(NO_REMINDER) }] : []),
	];

	return (
		<>
			<button
				ref={trigger}
				type="button"
				disabled={disabled}
				aria-haspopup="menu"
				aria-expanded={at !== null}
				title="Remind me if no reply"
				data-remind-choice
				onClick={() => {
					const box = trigger.current?.getBoundingClientRect();
					if (box) setAt({ x: box.right, y: box.bottom + 4 });
				}}
				className={[
					"inline-flex h-[40px] shrink-0 items-center gap-2 rounded-[var(--radius-md)] px-3 text-dense whitespace-nowrap",
					"transition-colors duration-[var(--duration-fast)] ease-[var(--ease)] hover:bg-[var(--hover)] disabled:pointer-events-none disabled:opacity-50",
					chosen ? "text-[var(--ink)]" : "text-[var(--ink-muted)]",
				].join(" ")}
			>
				<Icon name="reminders" size={16} />
				<span className="tabular">{chosen ? `No reply: ${chosen}` : "Remind me"}</span>
			</button>
			{at ? (
				<ContextMenu
					at={at}
					anchor="top-right"
					items={items}
					ariaLabel="Remind me if no reply"
					onClose={() => {
						setAt(null);
						trigger.current?.focus();
					}}
				/>
			) : null}
			{picking ? (
				<MomentDialog
					title="Remind me if no reply by"
					confirmLabel="Set"
					onClose={() => setPicking(false)}
					onPick={(moment) => {
						setPicking(false);
						onChange({ days: null, until: moment.toISOString() });
					}}
				/>
			) : null}
		</>
	);
}
