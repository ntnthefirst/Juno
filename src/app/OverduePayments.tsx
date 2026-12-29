import type { OpenAmountDue } from "@shared/types";
import { formatMoney } from "../features/projects/format";
import { TitleMenuHeading } from "./TitleMenu";

type OverduePaymentsProps = {
	rows: OpenAmountDue[];
	onOpen: (row: OpenAmountDue) => void;
};

/** What clients are late with, under the reminders in the bell. A click opens the project. */
export function OverduePayments({ rows, onOpen }: OverduePaymentsProps) {
	if (rows.length === 0) return null;
	return (
		<section aria-label="Overdue payments">
			<TitleMenuHeading>
				Overdue payments <span className="tabular">{rows.length}</span>
			</TitleMenuHeading>
			{rows.map((row) => (
				<button
					key={row.id}
					type="button"
					onClick={() => onOpen(row)}
					className="flex w-full items-center gap-2.5 rounded-[var(--radius-md)] px-2.5 py-1.5 text-left transition-colors duration-[var(--duration-fast)] ease-[var(--ease)] hover:bg-[var(--hover)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus"
				>
					<span className="min-w-0 flex-1">
						<span className="block truncate text-base text-[var(--ink)]">{row.clientName ?? "No client"}</span>
						<span className="block truncate text-sm text-[var(--ink-muted)]">{row.projectName}</span>
					</span>
					<span className="flex-none text-right">
						<span className="tabular block whitespace-nowrap text-dense text-[var(--ink)]">
							{formatMoney(row.amountCents, row.currency)}
						</span>
						<span className="tabular block whitespace-nowrap text-sm text-[var(--risk)]">
							{row.daysLate} {row.daysLate === 1 ? "day" : "days"} late
						</span>
					</span>
				</button>
			))}
		</section>
	);
}
