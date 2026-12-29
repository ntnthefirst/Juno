import { useState, type FormEvent } from "react";
import type { MailAccount } from "@shared/types";
import { providerOfAccount } from "@shared/mail-providers";
import { Button } from "../../../components/Button";
import { Field } from "../../../components/Field";
import { messageOf } from "../../../lib/errors";
import { SectionError } from "../Section";

type AccountPasswordProps = {
	account: MailAccount;
	/** The new password was saved, said in one sentence. */
	onChanged: (message: string) => void;
};

const LINK =
	"rounded-[var(--radius-sm)] text-dense text-[var(--accent)] hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus";

/**
 * Changing the password Juno signs in with. The field is one way: it is never
 * filled in, and what is typed is tried both ways before it replaces the stored
 * one. The password itself is changed at the provider, which this only opens.
 */
export function AccountPassword({ account, onChanged }: AccountPasswordProps) {
	const provider = providerOfAccount(account);
	const [open, setOpen] = useState(false);
	const [password, setPassword] = useState("");
	const [busy, setBusy] = useState(false);
	const [error, setError] = useState<string | null>(null);
	const byPassword = account.authKind === "password";
	const appPassword = provider?.appPassword ?? null;

	if (!byPassword && !provider?.passwordPage) return null;

	function close() {
		setOpen(false);
		setPassword("");
		setError(null);
	}

	async function save(event: FormEvent) {
		event.preventDefault();
		if (busy || !password) return;
		setBusy(true);
		setError(null);
		try {
			const result = await window.juno.mail.accounts.changePassword(account.id, password);
			if (result.ok) {
				close();
				onChanged("Password changed.");
			} else {
				setError(result.message);
			}
		} catch (cause: unknown) {
			setError(messageOf(cause));
		} finally {
			setBusy(false);
		}
	}

	function openPage(action: "password" | "app") {
		if (!provider) return;
		setError(null);
		const opening =
			action === "password"
				? window.juno.mail.accounts.openPasswordPage(provider.id)
				: window.juno.mail.accounts.openProviderPage(provider.id);
		opening.catch((cause: unknown) => setError(messageOf(cause)));
	}

	return (
		<div className="mt-4 flex max-w-[620px] flex-col gap-3">
			{/* A quiet button's padding would set it in from the labels above. */}
			<div className={`flex flex-wrap items-center gap-x-4 gap-y-2 ${byPassword && !open ? "-ml-4" : ""}`}>
				{byPassword && !open ? <Button onClick={() => setOpen(true)}>Change password</Button> : null}
				{provider?.passwordPage ? (
					<button type="button" className={LINK} onClick={() => openPage("password")}>
						Change it at {provider.name}
					</button>
				) : null}
			</div>
			{open ? (
				<form onSubmit={(event) => void save(event)} className="flex flex-col gap-3">
					<Field
						label="New password"
						type="password"
						value={password}
						onChange={setPassword}
						help={
							appPassword
								? `A password is set. ${provider?.name} needs an app password here.`
								: "A password is set. Type the new one to replace it."
						}
					/>
					{appPassword ? (
						<div>
							<button type="button" className={LINK} onClick={() => openPage("app")}>
								{appPassword.open}
							</button>
						</div>
					) : null}
					<div className="flex gap-2">
						<Button type="submit" variant="primary" disabled={busy || !password}>
							{busy ? "Testing" : "Test and save"}
						</Button>
						<Button disabled={busy} onClick={close}>
							Cancel
						</Button>
					</div>
				</form>
			) : null}
			<SectionError message={error} />
		</div>
	);
}
