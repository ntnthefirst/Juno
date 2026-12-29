import { useEffect, useId, useState } from "react";
import type { NewRecordPrefill, Project, ReferenceItem } from "@shared/types";
import { Button } from "../../components/Button";
import { Field } from "../../components/Field";
import { Icon } from "../../components/Icon";
import { MarkdownEditor } from "../../components/MarkdownEditor";
import { Select } from "../../components/Select";
import { messageOf } from "../../lib/errors";
import { minutesToHours, parseHours } from "../projects/time-format";
import { FieldRow } from "./FieldRow";
import { centsToInput, parseAmount } from "./project-values";
import { RecordWindow } from "./RecordWindow";
import { usePickLists } from "./use-pick-lists";

type NewProjectWindowProps = {
	prefill: NewRecordPrefill;
	/**
	 * Set when this project is being edited (decision 109). A `clientId` in the
	 * prefill then fixes the client, which is how a client record opens one.
	 */
	project?: Project;
};

/**
 * New project (frame 90:9368). Editing a project is this window too, with its
 * status, start date, agreed value and estimate. Where its files are kept is
 * not here: moving them copies gigabytes, so it is an act on the record.
 */
export function NewProjectWindow({ prefill, project }: NewProjectWindowProps) {
	const lists = usePickLists();
	const descriptionId = useId();
	const locked = project !== undefined && prefill.clientId !== undefined;
	const [name, setName] = useState(project?.name ?? "");
	const [clientId, setClientId] = useState(prefill.clientId ?? project?.clientId ?? "");
	const [statusId, setStatusId] = useState(project?.statusId ?? "");
	const [statuses, setStatuses] = useState<ReferenceItem[]>([]);
	const [startsOn, setStartsOn] = useState(project?.startsOn ?? "");
	const [dueOn, setDueOn] = useState(project ? (project.dueOn ?? "") : (prefill.date ?? ""));
	const [agreedValue, setAgreedValue] = useState(centsToInput(project?.agreedValueCents ?? null));
	const [estimatedHours, setEstimatedHours] = useState(() => minutesToHours(project?.estimatedMinutes ?? null));
	const [localPath, setLocalPath] = useState(project?.localPath ?? "");
	const [description, setDescription] = useState(project?.description ?? "");
	const [nameError, setNameError] = useState<string | null>(null);
	const [valueError, setValueError] = useState<string | null>(null);
	const [hoursError, setHoursError] = useState<string | null>(null);
	const [error, setError] = useState<string | null>(null);
	const [busy, setBusy] = useState(false);

	const editing = project !== undefined;
	const ownStatus = project?.statusId;
	useEffect(() => {
		if (!editing) return;
		let cancelled = false;
		window.juno.reference
			.getSet("project_status")
			.then((set) => {
				// A hidden status stays on the projects that have it (decision 16).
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

	async function pickFolder() {
		try {
			const chosen = await window.juno.projects.chooseLocalFolder();
			if (chosen) setLocalPath(chosen);
		} catch (cause: unknown) {
			setError(messageOf(cause));
		}
	}

	async function save() {
		const trimmed = name.trim();
		const amount = parseAmount(agreedValue);
		const hours = parseHours(estimatedHours);
		setNameError(trimmed.length === 0 ? "Enter a name." : null);
		setValueError(amount.ok ? null : "Use an amount like 1250,00.");
		setHoursError(hours.ok ? null : "Use hours like 14 or 7,5.");
		if (trimmed.length === 0 || !amount.ok || !hours.ok) return;
		setError(null);
		setBusy(true);
		// startsOn and dueOn stay YYYY-MM-DD strings. A Date round trip shifts
		// them by a timezone offset, which moves a due date to the day before.
		const fields = {
			name: trimmed,
			clientId: clientId || null,
			dueOn: dueOn || null,
			localPath: localPath.trim() || null,
			description: description.trim() || null,
		};
		try {
			if (project) {
				await window.juno.projects.update(project.id, {
					...fields,
					statusId: statusId || null,
					startsOn: startsOn || null,
					agreedValueCents: amount.cents,
					estimatedMinutes: hours.minutes,
				});
			} else {
				await window.juno.projects.create(fields);
			}
			await window.juno.window.closeNewRecord(true);
		} catch (cause: unknown) {
			setError(`Could not save this project. ${messageOf(cause)}`);
			setBusy(false);
		}
	}

	const clientSelect = (
		<Select
			label="Client"
			value={clientId}
			onChange={setClientId}
			placeholder="Your own work"
			options={lists.clients.map((client) => ({ value: client.id, label: client.name }))}
		/>
	);
	const statusSelect = (
		<Select
			label="Status"
			value={statusId}
			onChange={setStatusId}
			placeholder="No status"
			options={statuses.map((item) => ({ value: item.id, label: item.label }))}
		/>
	);
	const dueField = <Field label="Due date" type="date" value={dueOn} onChange={setDueOn} tabular />;

	return (
		<RecordWindow
			title={project ? "Edit project" : "New project"}
			saveLabel={project ? "Save" : "Save project"}
			busy={busy}
			error={error ?? lists.error}
			onSubmit={() => void save()}
		>
			<Field label="Name" required value={name} onChange={setName} error={nameError} />
			{project ? (
				<>
					{locked ? (
						statusSelect
					) : (
						<FieldRow columns="1fr 1fr">
							{clientSelect}
							{statusSelect}
						</FieldRow>
					)}
					<FieldRow columns="1fr 1fr">
						<Field label="Start date" type="date" value={startsOn} onChange={setStartsOn} tabular />
						{dueField}
					</FieldRow>
					<FieldRow columns="1fr 1fr">
						<Field
							label="Agreed value"
							value={agreedValue}
							onChange={setAgreedValue}
							error={valueError}
							inputMode="decimal"
							placeholder="1250,00"
							tabular
						/>
						<Field
							label="Estimated hours"
							value={estimatedHours}
							onChange={setEstimatedHours}
							error={hoursError}
							inputMode="decimal"
							placeholder="14"
							tabular
						/>
					</FieldRow>
				</>
			) : (
				<FieldRow columns="1fr 1fr">
					{clientSelect}
					{dueField}
				</FieldRow>
			)}
			<div className="flex items-end gap-2">
				<div className="min-w-0 flex-1">
					<Field label="Folder" value={localPath} onChange={setLocalPath} />
				</div>
				<Button onClick={() => void pickFolder()}>
					<Icon name="folder-open" />
					Choose
				</Button>
			</div>
			{project ? (
				<div>
					<label htmlFor={descriptionId} className="mb-1.5 block text-sm font-[var(--weight-medium)] text-[var(--ink)]">
						Description
					</label>
					<MarkdownEditor id={descriptionId} value={description} onChange={setDescription} rows={3} />
				</div>
			) : (
				<Field label="Description" multiline rows={1} value={description} onChange={setDescription} />
			)}
		</RecordWindow>
	);
}
