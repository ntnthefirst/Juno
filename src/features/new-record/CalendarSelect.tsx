import { useEffect, useId, useState } from "react";
import type { CalendarRemoteCalendar } from "@shared/types";
import { Icon } from "../../components/Icon";
import { LabelledRow } from "./LabelledRow";

type CalendarSelectProps = {
	/** A connected calendar's id, or null for Juno. */
	value: string | null;
	onChange: (id: string | null) => void;
	disabled?: boolean;
};

/**
 * Where an event is kept: in Juno, or in one of the connected calendars. The
 * row is only there when a calendar that can take an event is connected.
 */
export function CalendarSelect({ value, onChange, disabled = false }: CalendarSelectProps) {
	const id = useId();
	const [calendars, setCalendars] = useState<CalendarRemoteCalendar[]>([]);

	useEffect(() => {
		let cancelled = false;
		window.juno.calendar.accounts
			.list()
			.then((accounts) => {
				if (cancelled) return;
				setCalendars(accounts.flatMap((account) => account.calendars).filter((c) => c.synced && !c.readOnly));
			})
			.catch(() => undefined);
		return () => {
			cancelled = true;
		};
	}, []);

	if (calendars.length === 0) return null;
	return (
		<LabelledRow label="Calendar" htmlFor={id}>
			<div className="relative w-60">
				<select
					id={id}
					value={value ?? ""}
					disabled={disabled}
					onChange={(event) => onChange(event.target.value || null)}
					className="h-9 w-full appearance-none rounded-[var(--radius-sm)] border border-[var(--line-strong)] bg-[var(--surface)] pr-8 pl-3 text-base text-[var(--ink)] focus:border-[var(--focus)] focus:shadow-[inset_0_0_0_1px_var(--focus)] disabled:opacity-50"
				>
					<option value="">Juno</option>
					{calendars.map((calendar) => (
						<option key={calendar.id} value={calendar.id}>
							{calendar.name}
						</option>
					))}
				</select>
				<Icon name="chevron-down" className="pointer-events-none absolute top-1/2 right-2.5 -translate-y-1/2 text-[var(--ink)]" />
			</div>
		</LabelledRow>
	);
}
