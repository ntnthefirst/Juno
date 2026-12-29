import { useState, type FormEvent, type KeyboardEvent } from "react";
import type { AmountDue } from "@shared/types";
import { Button } from "../../components/Button";
import { Field } from "../../components/Field";
import { messageOf } from "../../lib/errors";
import { centsToInput, parseAmount } from "../new-record/project-values";

type AmountDueEditorProps = {
	projectId: string;
	/** The one being changed, or null for a new one. */
	amount: AmountDue | null;
	onCancel: () => void;
	onSaved: () => void;
};

/** One amount, written in its own row of the list. Enter saves, Escape gives up. */
export function AmountDueEditor({ projectId, amount, onCancel, onSaved }: AmountDueEditorProps) {
	const [label, setLabel] = useState(amount?.label ?? "");
	const [value, setValue] = useState(centsToInput(amount?.amountCents ?? null));
	const [dueOn, setDueOn] = useState(amount?.dueOn ?? "");
	const [link, setLink] = useState(amount?.paymentLink ?? "");
	const [amountError, setAmountError] = useState<string | null>(null);
	const [dueError, setDueError] = useState<string | null>(null);
	const [error, setError] = useState<string | null>(null);
	const [busy, setBusy] = useState(false);

	async function save(event: FormEvent) {
		event.preventDefault();
		const parsed = parseAmount(value);
		const cents = parsed.ok ? parsed.cents : null;
		setAmountError(cents !== null && cents > 0 ? null : "Use an amount like 1250,00.");
		setDueError(dueOn ? null : "Choose a date.");
		if (cents === null || cents <= 0 || !dueOn) return;
		setError(null);
		setBusy(true);
		const fields = { label: label || null, amountCents: cents, dueOn, paymentLink: link || null };
		try {
			if (amount) await window.juno.projects.amountsDue.update(amount.id, fields);
			else await window.juno.projects.amountsDue.create({ ...fields, projectId });
			onSaved();
		} catch (cause: unknown) {
			setError(messageOf(cause));
			setBusy(false);
		}
	}

	function onKeyDown(event: KeyboardEvent) {
		if (event.key !== "Escape") return;
		// The screen behind also closes the record on Escape.
		event.preventDefault();
		event.stopPropagation();
		onCancel();
	}

	return (
		<li className="border-b border-[var(--line)] bg-[var(--sunken)] px-2 py-3">
			<form
				noValidate
				aria-label={amount ? "Edit amount" : "Add amount"}
				onSubmit={(event) => void save(event)}
				onKeyDown={onKeyDown}
				className="flex flex-col gap-2"
			>
				<div className="grid items-start gap-3 md:grid-cols-[minmax(0,2fr)_minmax(0,1fr)_minmax(0,1fr)_minmax(0,2fr)]">
					<Field label="What for" value={label} onChange={setLabel} placeholder="Deposit or your reference" />
					<Field label="Amount" value={value} onChange={setValue} inputMode="decimal" tabular error={amountError} />
					<Field label="Due date" type="date" value={dueOn} onChange={setDueOn} tabular error={dueError} />
					<Field label="Payment link" value={link} onChange={setLink} placeholder="https://" />
				</div>
				{error ? <p className="text-sm text-[var(--risk)]">{error}</p> : null}
				<div className="flex justify-end gap-2">
					<Button size="dense" onClick={onCancel}>
						Cancel
					</Button>
					<Button size="dense" variant="primary" type="submit" disabled={busy}>
						Save
					</Button>
				</div>
			</form>
		</li>
	);
}
