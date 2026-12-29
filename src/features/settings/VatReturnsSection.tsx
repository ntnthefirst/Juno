import { useEffect, useState } from "react";
import { upcomingVatReturns, vatReminderTitle, VAT_REMIND_MAX, VAT_REMIND_MIN, type VatScheme, type VatSettings } from "@shared/vat";
import { Button } from "../../components/Button";
import { CardSkeleton } from "../../components/CardSkeleton";
import { Field } from "../../components/Field";
import { Select } from "../../components/Select";
import { messageOf } from "../../lib/errors";
import { localToday } from "../accountant/periods";
import { formatDate } from "../reminders/format";
import { Section, SectionError } from "./Section";

type VatReturnsSectionProps = {
	onSaved: (message: string) => void;
};

const SCHEMES: { value: VatScheme; label: string }[] = [
	{ value: "off", label: "Off" },
	{ value: "be-quarterly", label: "Belgium quarterly" },
	{ value: "be-monthly", label: "Belgium monthly" },
	{ value: "nl-quarterly", label: "Netherlands quarterly" },
];

/** Which VAT returns Juno reminds about, and how far ahead (decision 115). */
export function VatReturnsSection({ onSaved }: VatReturnsSectionProps) {
	const [value, setValue] = useState<VatSettings | null>(null);
	// Held as typed, so the field can be emptied on the way to another number.
	const [days, setDays] = useState("");
	const [error, setError] = useState<string | null>(null);
	const [busy, setBusy] = useState(false);

	useEffect(() => {
		let cancelled = false;
		window.juno.settings
			.getVatReturns()
			.then((stored) => {
				if (cancelled) return;
				setValue(stored);
				setDays(String(stored.remindDays));
			})
			.catch((cause: unknown) => {
				if (!cancelled) setError(messageOf(cause));
			});
		return () => {
			cancelled = true;
		};
	}, []);

	async function save() {
		if (!value || busy) return;
		setBusy(true);
		setError(null);
		try {
			const stored = await window.juno.settings.setVatReturns({ scheme: value.scheme, remindDays: Number(days) });
			setValue(stored);
			setDays(String(stored.remindDays));
			onSaved("VAT return reminders were saved.");
		} catch (cause: unknown) {
			setError(messageOf(cause));
		} finally {
			setBusy(false);
		}
	}

	const next = value ? upcomingVatReturns(value.scheme, localToday(), 1)[0] : undefined;

	return (
		<Section
			title="VAT returns"
			anchor="vat-returns"
			description="Dates follow the general rule. Check your tax office's calendar for exceptions."
			action={
				<Button size="dense" variant="primary" disabled={!value || busy} onClick={() => void save()}>
					Save
				</Button>
			}
		>
			{value === null ? (
				<CardSkeleton lines={2} framed={false} />
			) : (
				<>
					<div className="grid max-w-[720px] grid-cols-1 gap-4 sm:grid-cols-2">
						<Select
							label="VAT returns"
							value={value.scheme}
							onChange={(scheme) => setValue({ ...value, scheme: scheme as VatScheme })}
							options={SCHEMES}
						/>
						<Field
							label="Remind me"
							type="number"
							tabular
							value={days}
							onChange={setDays}
							help={`Days before the date, ${VAT_REMIND_MIN} to ${VAT_REMIND_MAX}.`}
						/>
					</div>
					{next ? (
						<p className="tabular mt-3 text-sm text-[var(--ink-muted)]">
							Next: {vatReminderTitle(next)}, due {formatDate(next.dueOn)}.
						</p>
					) : null}
				</>
			)}
			<SectionError message={error} />
		</Section>
	);
}
