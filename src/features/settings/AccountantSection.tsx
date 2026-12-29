import { useEffect, useState } from "react";
import type { AccountantSettings, MailAccount } from "@shared/types";
import { Button } from "../../components/Button";
import { CardSkeleton } from "../../components/CardSkeleton";
import { Field } from "../../components/Field";
import { Select } from "../../components/Select";
import { messageOf } from "../../lib/errors";
import { Section, SectionError } from "./Section";

type AccountantSectionProps = {
	onSaved: (message: string) => void;
};

/** Where files for the accountant go: an inbox address, what it is called, and the account they leave from. */
export function AccountantSection({ onSaved }: AccountantSectionProps) {
	const [value, setValue] = useState<AccountantSettings | null>(null);
	const [accounts, setAccounts] = useState<MailAccount[]>([]);
	const [error, setError] = useState<string | null>(null);
	const [busy, setBusy] = useState(false);

	useEffect(() => {
		let cancelled = false;
		Promise.all([window.juno.accountant.getSettings(), window.juno.mail.accounts.list()])
			.then(([stored, list]) => {
				if (cancelled) return;
				setValue(stored);
				setAccounts(list);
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
			setValue(await window.juno.accountant.setSettings(value));
			onSaved("Your accountant was saved.");
		} catch (cause: unknown) {
			setError(messageOf(cause));
		} finally {
			setBusy(false);
		}
	}

	return (
		<Section
			title="Your accountant"
			lead
			anchor="accountant"
			description="The address your accounting tool gives you for documents. Send to accountant, on a file's right-click menu, mails the file there, one file a mail."
			action={
				<Button size="dense" variant="primary" disabled={!value || busy} onClick={() => void save()}>
					Save
				</Button>
			}
		>
			{value === null ? (
				<CardSkeleton lines={3} framed={false} />
			) : (
				<div className="grid max-w-[720px] grid-cols-1 gap-4 sm:grid-cols-2">
					<Field
						label="Inbox address"
						type="email"
						value={value.email}
						onChange={(email) => setValue({ ...value, email })}
						placeholder="documents@your-accounting-tool"
					/>
					<Field
						label="Name"
						value={value.label}
						onChange={(label) => setValue({ ...value, label })}
						placeholder="Octopus, Yuki, your accountant"
					/>
					<Select
						label="Send from"
						value={value.accountId ?? ""}
						onChange={(accountId) => setValue({ ...value, accountId: accountId || null })}
						placeholder="Your first account"
						options={accounts.map((account) => ({ value: account.id, label: account.email }))}
						help="Some tools only take mail from an address you registered with them."
					/>
				</div>
			)}
			<SectionError message={error} />
		</Section>
	);
}
