import { useEffect, useId, useState } from "react";
import type { Client, ReferenceItem } from "@shared/types";
import { CLIENT_LANGUAGES, DEFAULT_CLIENT_LANGUAGE } from "@shared/client-language";
import { Field } from "../../components/Field";
import { MarkdownEditor } from "../../components/MarkdownEditor";
import { Select } from "../../components/Select";
import { messageOf } from "../../lib/errors";
import { FieldRow } from "./FieldRow";
import { RecordWindow } from "./RecordWindow";

type NewClientWindowProps = {
	/** Set when this client is being edited (decision 109). */
	client?: Client;
};

/**
 * New client (frame 90:9301). A status is not asked for here, as the frame
 * does not draw one: it is set on the record, beside the name.
 *
 * Editing a client is this window too, with its status and website. The
 * email, phone and address of a client that exists are kept on its record.
 */
export function NewClientWindow({ client }: NewClientWindowProps) {
	const notesId = useId();
	const [name, setName] = useState(client?.name ?? "");
	const [email, setEmail] = useState("");
	const [phone, setPhone] = useState("");
	const [address, setAddress] = useState("");
	const [statusId, setStatusId] = useState(client?.statusId ?? "");
	const [statuses, setStatuses] = useState<ReferenceItem[]>([]);
	const [website, setWebsite] = useState(client?.website ?? "");
	const [vatNumber, setVatNumber] = useState(client?.vatNumber ?? "");
	const [language, setLanguage] = useState<string>(client?.language ?? DEFAULT_CLIENT_LANGUAGE);
	const [notes, setNotes] = useState(client?.notes ?? "");
	const [nameError, setNameError] = useState<string | null>(null);
	const [error, setError] = useState<string | null>(null);
	const [busy, setBusy] = useState(false);

	const editing = client !== undefined;
	const ownStatus = client?.statusId;
	useEffect(() => {
		if (!editing) return;
		let cancelled = false;
		window.juno.reference
			.getSet("client_status")
			.then((set) => {
				// A hidden status stays on the clients that have it (decision 16).
				const offered = set?.items.filter((item) => item.hiddenAt === null || item.id === ownStatus) ?? [];
				if (!cancelled) setStatuses(offered);
			})
			.catch((cause: unknown) => {
				if (!cancelled) setError(`Could not load the status list. ${messageOf(cause)}`);
			});
		return () => {
			cancelled = true;
		};
	}, [editing, ownStatus]);

	async function save() {
		const trimmed = name.trim();
		if (trimmed.length === 0) {
			setNameError("Enter a name.");
			return;
		}
		setNameError(null);
		setError(null);
		setBusy(true);
		try {
			if (client) {
				await window.juno.clients.update(client.id, {
					name: trimmed,
					statusId: statusId || null,
					vatNumber: vatNumber.trim() || null,
					website: website.trim() || null,
					language,
					// The record writes its notes as they are typed, so an untouched
					// copy here must not be written back over them.
					...(notes !== (client.notes ?? "") ? { notes: notes.trim() || null } : {}),
				});
			} else {
				await window.juno.clients.create({
					name: trimmed,
					language,
					vatNumber: vatNumber.trim() || null,
					notes: notes.trim() || null,
					email,
					phone,
					address,
				});
			}
			await window.juno.window.closeNewRecord(true);
		} catch (cause: unknown) {
			setError(`Could not save this client. ${messageOf(cause)}`);
			setBusy(false);
		}
	}

	const languageSelect = (
		<Select
			label="Language"
			value={language}
			onChange={setLanguage}
			options={CLIENT_LANGUAGES.map((item) => ({ value: item.value, label: item.label }))}
		/>
	);

	return (
		<RecordWindow
			title={client ? "Edit client" : "New client"}
			saveLabel={client ? "Save" : "Save client"}
			busy={busy}
			error={error}
			onSubmit={() => void save()}
		>
			<Field label="Name" required value={name} onChange={setName} error={nameError} />
			{client ? (
				<>
					<FieldRow columns="1fr 1fr">
						<Select
							label="Status"
							value={statusId}
							onChange={setStatusId}
							placeholder="No status"
							options={statuses.map((item) => ({ value: item.id, label: item.label }))}
						/>
						{languageSelect}
					</FieldRow>
					<FieldRow columns="1fr 1fr">
						<Field label="VAT number" value={vatNumber} onChange={setVatNumber} />
						<Field label="Website" type="url" value={website} onChange={setWebsite} />
					</FieldRow>
					<div>
						<label htmlFor={notesId} className="mb-1.5 block text-sm font-[var(--weight-medium)] text-[var(--ink)]">
							Notes
						</label>
						<MarkdownEditor id={notesId} value={notes} onChange={setNotes} rows={4} />
					</div>
				</>
			) : (
				<>
					<FieldRow columns="1fr 1fr">
						<Field label="Email" type="email" value={email} onChange={setEmail} />
						<Field label="Phone" type="tel" value={phone} onChange={setPhone} />
					</FieldRow>
					<Field label="Address" value={address} onChange={setAddress} />
					<FieldRow columns="1fr 1fr">
						<Field label="VAT number" value={vatNumber} onChange={setVatNumber} />
						{languageSelect}
					</FieldRow>
					<Field label="Notes" multiline rows={1} value={notes} onChange={setNotes} />
				</>
			)}
		</RecordWindow>
	);
}
