import { useId, useState, type FormEvent } from "react";
import type { CalendarAccount } from "@shared/types";
import { Button } from "../../../components/Button";
import { Field } from "../../../components/Field";
import { FormPage } from "../../../components/FormPage";
import { messageOf } from "../../../lib/errors";
import { CalendarChoiceRow } from "./CalendarChoiceRow";
import { RemoveCalendarAccountDialog } from "./RemoveCalendarAccountDialog";

type CalendarAccountPageProps = {
	account: CalendarAccount;
	onClose: () => void;
	onSaved: (message: string) => void;
};

/** One connected account: which calendars are synced, its app password, and removing it. */
export function CalendarAccountPage({ account: opened, onClose, onSaved }: CalendarAccountPageProps) {
	const formId = useId();
	const [account, setAccount] = useState(opened);
	const [password, setPassword] = useState("");
	const [busy, setBusy] = useState(false);
	const [error, setError] = useState<string | null>(null);
	const [removing, setRemoving] = useState(false);

	async function run(work: () => Promise<CalendarAccount>): Promise<boolean> {
		setBusy(true);
		setError(null);
		try {
			setAccount(await work());
			return true;
		} catch (cause: unknown) {
			setError(messageOf(cause));
			return false;
		} finally {
			setBusy(false);
		}
	}

	async function submit(event: FormEvent) {
		event.preventDefault();
		if (busy || !password) return;
		if (await run(() => window.juno.calendar.accounts.changePassword(account.id, password))) setPassword("");
	}

	async function remove(keepEvents: boolean) {
		setRemoving(false);
		try {
			await window.juno.calendar.accounts.remove(account.id, keepEvents);
			onSaved(`${account.host} removed.`);
		} catch (cause: unknown) {
			setError(messageOf(cause));
		}
	}

	return (
		<FormPage
			title="Calendar account"
			onBack={onClose}
			backLabel="Accounts"
			description={`${account.username} on ${account.host}. An unticked calendar leaves Juno and stays on the server.`}
			actions={
				<div className="flex w-full items-center gap-2">
					<Button variant="danger" onClick={() => setRemoving(true)}>
						Remove
					</Button>
					<span className="flex-1" />
					<Button variant="primary" onClick={onClose}>
						Done
					</Button>
				</div>
			}
		>
			<div className="flex flex-col gap-4">
				<ul className="overflow-hidden rounded-[var(--radius-md)] border border-[var(--line)] bg-[var(--surface)]">
					{account.calendars.map((calendar) => (
						<CalendarChoiceRow
							key={calendar.id}
							name={calendar.name}
							readOnly={calendar.readOnly}
							checked={calendar.synced}
							disabled={busy}
							onChange={(checked) =>
								void run(() => window.juno.calendar.accounts.setSynced(calendar.id, checked))
							}
						/>
					))}
				</ul>

				<form id={formId} onSubmit={(event) => void submit(event)} className="flex items-end gap-2">
					<div className="min-w-0 flex-1">
						<Field label="New app password" type="password" value={password} onChange={setPassword} />
					</div>
					<Button type="submit" disabled={busy || !password}>
						Change password
					</Button>
				</form>

				{(error ?? account.lastError) ? (
					<p role="alert" data-selectable className="border-l-2 border-[var(--risk)] pl-3 text-sm text-[var(--risk)]">
						{error ?? account.lastError}
					</p>
				) : null}
			</div>

			{removing ? (
				<RemoveCalendarAccountDialog
					host={account.host}
					onClose={() => setRemoving(false)}
					onRemove={(keepEvents) => void remove(keepEvents)}
				/>
			) : null}
		</FormPage>
	);
}
