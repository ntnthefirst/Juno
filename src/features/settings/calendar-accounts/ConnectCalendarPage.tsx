import { useId, useState, type FormEvent } from "react";
import type { CalendarDiscovery } from "@shared/types";
import { Button } from "../../../components/Button";
import { Field } from "../../../components/Field";
import { FormPage } from "../../../components/FormPage";
import { Segmented } from "../../../components/Segmented";
import { messageOf } from "../../../lib/errors";
import { CalendarChoiceRow } from "./CalendarChoiceRow";

type ConnectCalendarPageProps = {
	onClose: () => void;
	onSaved: (message: string) => void;
};

const PRESETS: { id: string; label: string; server: string }[] = [
	{ id: "icloud", label: "iCloud", server: "https://caldav.icloud.com" },
	{ id: "fastmail", label: "Fastmail", server: "https://caldav.fastmail.com" },
	{ id: "other", label: "Other (Nextcloud, your own server)", server: "" },
];

const STEPS = [{ label: "Sign in" }, { label: "Calendars" }];

/**
 * Connect a calendar account (decision 118): sign in, then tick the calendars
 * to sync. Nothing is saved before the second step is confirmed.
 */
export function ConnectCalendarPage({ onClose, onSaved }: ConnectCalendarPageProps) {
	const formId = useId();
	const [preset, setPreset] = useState("icloud");
	const [server, setServer] = useState(PRESETS[0]!.server);
	const [username, setUsername] = useState("");
	const [password, setPassword] = useState("");
	const [found, setFound] = useState<CalendarDiscovery | null>(null);
	const [ticked, setTicked] = useState<string[]>([]);
	const [busy, setBusy] = useState(false);
	const [error, setError] = useState<string | null>(null);

	function choosePreset(id: string) {
		setPreset(id);
		setServer(PRESETS.find((option) => option.id === id)!.server);
		setError(null);
	}

	async function submit(event: FormEvent) {
		event.preventDefault();
		if (busy) return;
		setBusy(true);
		setError(null);
		const input = { server, username, password };
		try {
			if (found) {
				const account = await window.juno.calendar.accounts.connect(input, ticked);
				onSaved(`${account.host} connected.`);
				return;
			}
			const discovery = await window.juno.calendar.accounts.find(input);
			setFound(discovery);
			setTicked(discovery.calendars.filter((calendar) => !calendar.readOnly).map((calendar) => calendar.href));
		} catch (cause: unknown) {
			setError(messageOf(cause));
		}
		setBusy(false);
	}

	const ready = found ? ticked.length > 0 : server.trim() !== "" && username.trim() !== "" && password !== "";

	return (
		<FormPage
			title="Connect a calendar account"
			onBack={onClose}
			backLabel="Accounts"
			description="Use an app password from your provider. Google and Microsoft calendars need their own sign-in and are not supported here yet; subscribe to their .ics address instead."
			steps={STEPS}
			step={found ? 1 : 0}
			onStep={() => setFound(null)}
			actions={
				<div className="flex w-full items-center justify-end gap-2">
					<Button variant="quiet" onClick={onClose}>
						Cancel
					</Button>
					<Button variant="primary" type="submit" form={formId} disabled={!ready || busy}>
						{found ? (busy ? "Syncing" : "Connect") : busy ? "Signing in" : "Continue"}
					</Button>
				</div>
			}
		>
			<form id={formId} onSubmit={(event) => void submit(event)} className="flex flex-col gap-4">
				{found ? (
					<fieldset>
						<legend className="mb-1.5 text-sm font-[var(--weight-medium)] text-[var(--ink)]">
							Calendars on {found.host}
						</legend>
						<ul className="overflow-hidden rounded-[var(--radius-md)] border border-[var(--line)] bg-[var(--surface)]">
							{found.calendars.map((calendar) => (
								<CalendarChoiceRow
									key={calendar.href}
									name={calendar.name}
									readOnly={calendar.readOnly}
									checked={ticked.includes(calendar.href)}
									onChange={(checked) =>
										setTicked((current) =>
											checked ? [...current, calendar.href] : current.filter((href) => href !== calendar.href),
										)
									}
								/>
							))}
						</ul>
					</fieldset>
				) : (
					<>
						<div>
							<Segmented
								label="Provider"
								value={preset}
								onChange={choosePreset}
								options={PRESETS.map(({ id, label }) => ({ id, label }))}
							/>
						</div>
						<Field label="Server address" type="url" value={server} onChange={setServer} placeholder="https://" />
						<Field label="User name" value={username} onChange={setUsername} />
						<Field label="Password" type="password" value={password} onChange={setPassword} help="An app password." />
					</>
				)}

				{error ? (
					<p role="alert" data-selectable className="border-l-2 border-[var(--risk)] pl-3 text-sm text-[var(--risk)]">
						{error}
					</p>
				) : null}
			</form>
		</FormPage>
	);
}
