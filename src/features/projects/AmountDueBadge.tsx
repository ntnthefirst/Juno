import type { AmountDueState } from "@shared/types";

type AmountDueBadgeProps = {
	state: AmountDueState;
};

const STYLES: Record<AmountDueState, { label: string; className: string }> = {
	open: { label: "Open", className: "border-[var(--line)] text-[var(--ink-muted)]" },
	overdue: { label: "Overdue", className: "border-transparent bg-[var(--risk-soft)] text-[var(--risk)]" },
	paid: { label: "Paid", className: "border-transparent bg-[var(--ok-soft)] text-[var(--ok)]" },
};

export function AmountDueBadge({ state }: AmountDueBadgeProps) {
	const { label, className } = STYLES[state];
	return (
		<span
			className={`inline-block shrink-0 rounded-[var(--radius-sm)] border px-2 py-0.5 text-micro font-[var(--weight-medium)] ${className}`}
		>
			{label}
		</span>
	);
}
