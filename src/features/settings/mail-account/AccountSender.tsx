import { useState, type FormEvent } from "react";
import type { MailAccount } from "@shared/types";
import { SIGNATURE_MAX } from "@shared/signature";
import { Avatar } from "../../../components/Avatar";
import { Button } from "../../../components/Button";
import { Field } from "../../../components/Field";
import { messageOf } from "../../../lib/errors";
import { SectionError } from "../Section";

type AccountSenderProps = {
	account: MailAccount;
	/** Something was saved, said in one sentence. */
	onChanged: (message: string) => void;
};

/** How an account appears: the name on its mail, the signature under it, and its picture in Juno. */
export function AccountSender({ account, onChanged }: AccountSenderProps) {
	const [fromName, setFromName] = useState(account.fromName ?? "");
	const [signature, setSignature] = useState(account.signature ?? "");
	const [busy, setBusy] = useState<"save" | "picture" | null>(null);
	const [error, setError] = useState<string | null>(null);

	const changed = fromName.trim() !== (account.fromName ?? "") || signature.trim() !== (account.signature ?? "");

	async function save(event: FormEvent) {
		event.preventDefault();
		setBusy("save");
		setError(null);
		try {
			const saved = await window.juno.mail.accounts.update(account.id, {
				fromName: fromName.trim() || null,
				signature: signature.trim() || null,
			});
			setFromName(saved.fromName ?? "");
			setSignature(saved.signature ?? "");
			onChanged("Name and signature saved.");
		} catch (cause: unknown) {
			setError(messageOf(cause));
		} finally {
			setBusy(null);
		}
	}

	async function picture(action: "choose" | "remove") {
		setBusy("picture");
		setError(null);
		try {
			const saved =
				action === "choose"
					? await window.juno.mail.accounts.choosePicture(account.id)
					: await window.juno.mail.accounts.removePicture(account.id);
			if (saved) onChanged(action === "choose" ? "Picture saved." : "Picture removed.");
		} catch (cause: unknown) {
			setError(messageOf(cause));
		} finally {
			setBusy(null);
		}
	}

	return (
		<div className="flex max-w-[620px] flex-col gap-6">
			<form onSubmit={(event) => void save(event)} className="flex flex-col gap-4">
				<Field label="Sender name" value={fromName} onChange={setFromName} placeholder="Defaults to your name in Settings" />
				<Field
					label="Signature"
					value={signature}
					onChange={setSignature}
					multiline
					rows={5}
					help="Added under every new message from this account."
					error={signature.length > SIGNATURE_MAX ? `At most ${SIGNATURE_MAX} characters.` : null}
				/>
				<div>
					<Button type="submit" variant="primary" disabled={busy !== null || !changed || signature.length > SIGNATURE_MAX}>
						{busy === "save" ? "Saving" : "Save"}
					</Button>
				</div>
			</form>
			<div className="flex items-center gap-4">
				<Avatar name={account.label} src={account.pictureUrl} size={56} />
				<div className="min-w-0">
					<div className="flex gap-2">
						<Button disabled={busy !== null} onClick={() => void picture("choose")}>
							Choose picture
						</Button>
						{account.pictureUrl ? (
							<Button variant="quiet" disabled={busy !== null} onClick={() => void picture("remove")}>
								Remove picture
							</Button>
						) : null}
					</div>
					<p className="mt-1.5 text-sm text-[var(--ink-muted)]">
						Shown in Juno only. Your mail provider decides what others see.
					</p>
				</div>
			</div>
			<SectionError message={error} />
		</div>
	);
}
