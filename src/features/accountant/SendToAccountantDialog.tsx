import { useEffect, useState } from "react";
import type { AccountantSettings, AccountantSources } from "@shared/types";
import { Button } from "../../components/Button";
import { Dialog } from "../../components/Dialog";
import { messageOf } from "../../lib/errors";

type SendToAccountantDialogProps = {
	sources: AccountantSources;
	/** What is being sent, for the question: a file's name, or "3 files". */
	what: string;
	onClose: () => void;
	/** Told once the mails are in the outbox, with a sentence to show. */
	onSent: (message: string) => void;
};

/**
 * The question before a file goes to the accountant. It names the address
 * every time, because the address is a setting and the press should never go
 * somewhere the person has not just read.
 */
export function SendToAccountantDialog({ sources, what, onClose, onSent }: SendToAccountantDialogProps) {
	const [settings, setSettings] = useState<AccountantSettings | null>(null);
	const [error, setError] = useState<string | null>(null);
	const [busy, setBusy] = useState(false);

	useEffect(() => {
		let cancelled = false;
		window.juno.accountant
			.getSettings()
			.then((value) => {
				if (!cancelled) setSettings(value);
			})
			.catch((cause: unknown) => {
				if (!cancelled) setError(messageOf(cause));
			});
		return () => {
			cancelled = true;
		};
	}, []);

	async function send() {
		if (busy) return;
		setBusy(true);
		setError(null);
		try {
			const result = await window.juno.accountant.send(sources);
			const count = result.queued.length;
			onSent(`${count === 1 ? (result.queued[0]?.fileName ?? "The file") : `${count} files`} sent to ${result.label || result.address}.`);
		} catch (cause: unknown) {
			setError(messageOf(cause));
			setBusy(false);
		}
	}

	const missing = settings !== null && !settings.email;

	return (
		<Dialog
			title="Send to accountant"
			width="narrow"
			onClose={onClose}
			actions={
				<>
					<Button onClick={onClose}>Cancel</Button>
					{missing ? (
						<Button
							variant="primary"
							onClick={() => {
								void window.juno.window.openSettings("business");
								onClose();
							}}
						>
							Open settings
						</Button>
					) : (
						<Button variant="primary" disabled={settings === null || busy} onClick={() => void send()}>
							Send
						</Button>
					)}
				</>
			}
		>
			{missing ? (
				<p className="text-[var(--ink-muted)]">
					There is no accountant address yet. Add the inbox address your accounting tool gives you under Settings, Your business,
					Accounting.
				</p>
			) : settings ? (
				<p data-selectable className="text-[var(--ink-muted)]">
					Send {what} to {settings.label ? `${settings.label} at ` : ""}
					<span className="break-all font-[var(--weight-medium)] text-[var(--ink)]">{settings.email}</span>? Each file goes as a mail of
					its own.
				</p>
			) : null}
			{error ? (
				<p role="alert" className="mt-3 text-sm text-[var(--risk)]">
					{error}
				</p>
			) : null}
		</Dialog>
	);
}
