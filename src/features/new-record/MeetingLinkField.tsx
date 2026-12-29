import { Icon } from "../../components/Icon";

type MeetingLinkFieldProps = {
	value: string;
	onChange: (value: string) => void;
	disabled?: boolean;
};

/** The meeting link, drawn like the location row above it. The service checks the address. */
export function MeetingLinkField({ value, onChange, disabled = false }: MeetingLinkFieldProps) {
	return (
		<label className="flex h-9 items-center gap-2 rounded-[var(--radius-sm)] border border-[var(--line-strong)] bg-[var(--surface)] pr-2.5 pl-3 focus-within:border-[var(--focus)] focus-within:shadow-[inset_0_0_0_1px_var(--focus)]">
			<Icon name="link" className="flex-none" />
			<input
				type="url"
				aria-label="Meeting link"
				value={value}
				disabled={disabled}
				onChange={(event) => onChange(event.target.value)}
				placeholder="Paste a Teams, Meet or Zoom link"
				className="min-w-0 flex-1 bg-transparent text-base text-[var(--ink)] outline-none placeholder:text-[var(--ink-faint)] disabled:opacity-50"
			/>
		</label>
	);
}
