import { useId, useState } from "react";
import { localMoment } from "@shared/mail-times";
import { Button } from "../../components/Button";
import { Dialog } from "../../components/Dialog";
import { Field } from "../../components/Field";

type MomentDialogProps = {
	title: string;
	confirmLabel: string;
	/** One sentence on what happens at that moment. */
	note?: string;
	onPick: (at: Date) => void;
	onClose: () => void;
};

/** Tomorrow, as the date control writes it, which is what the dialog opens on. */
function tomorrow(): string {
	const at = new Date();
	at.setDate(at.getDate() + 1);
	const two = (n: number) => String(n).padStart(2, "0");
	return `${at.getFullYear()}-${two(at.getMonth() + 1)}-${two(at.getDate())}`;
}

/** A date and a time in the person's own zone, for the menus that offer "Pick a date". */
export function MomentDialog({ title, confirmLabel, note, onPick, onClose }: MomentDialogProps) {
	const [date, setDate] = useState(tomorrow);
	const [time, setTime] = useState("08:00");
	const [error, setError] = useState<string | null>(null);
	const form = useId();

	function submit(event: React.FormEvent) {
		event.preventDefault();
		const at = localMoment(date, time);
		if (!at) return setError("Fill in both the date and the time.");
		if (at.getTime() <= Date.now()) return setError("That time has already passed. Pick a later one.");
		onPick(at);
	}

	return (
		<Dialog
			title={title}
			width="narrow"
			onClose={onClose}
			actions={
				<>
					<Button onClick={onClose}>Cancel</Button>
					<Button type="submit" form={form} variant="primary">
						{confirmLabel}
					</Button>
				</>
			}
		>
			<form id={form} onSubmit={submit} noValidate>
				<div className="grid grid-cols-2 items-end gap-3">
					<Field label="Date" type="date" value={date} onChange={setDate} tabular />
					<Field label="Time" type="time" value={time} onChange={setTime} tabular />
				</div>
				{note ? <p className="mt-3 text-sm text-[var(--ink-muted)]">{note}</p> : null}
				{error ? (
					<p role="alert" className="mt-2 text-sm text-[var(--risk)]">
						{error}
					</p>
				) : null}
			</form>
		</Dialog>
	);
}
