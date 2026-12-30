import { Checkbox } from "../../../components/Checkbox";

type CalendarChoiceRowProps = {
	name: string;
	readOnly: boolean;
	checked: boolean;
	disabled?: boolean;
	onChange: (checked: boolean) => void;
};

/** One calendar to tick, on the connect page and on the account's own page. */
export function CalendarChoiceRow({ name, readOnly, checked, disabled = false, onChange }: CalendarChoiceRowProps) {
	return (
		<li className="border-b border-[var(--line)] last:border-b-0">
			<label className="flex min-h-[40px] items-center gap-3 px-3.5">
				<Checkbox checked={checked} disabled={disabled} onChange={(event) => onChange(event.target.checked)} />
				<span className="min-w-0 flex-1 truncate text-base">{name}</span>
				{readOnly ? <span className="text-sm text-[var(--ink-muted)]">read only</span> : null}
			</label>
		</li>
	);
}
