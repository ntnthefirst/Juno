import { useEffect, useState, type ReactNode } from "react";
import type { NewRecordPrefill } from "@shared/types";
import { RowsSkeleton } from "../../components/RowsSkeleton";
import { messageOf } from "../../lib/errors";
import { readEditedEvent } from "./event-edit";
import { NewClientWindow } from "./NewClientWindow";
import { NewEventWindow } from "./NewEventWindow";
import { NewProjectWindow } from "./NewProjectWindow";
import { RecordWindow } from "./RecordWindow";

type LoadedRecordProps<T> = {
	/** The window's title while the record is read, and when it cannot be. */
	title: string;
	read: () => Promise<T>;
	children: (record: T) => ReactNode;
};

/**
 * Reads the record before the form is drawn, so every field starts from what is
 * stored and none is filled in under the person's cursor.
 */
function LoadedRecord<T>({ title, read, children }: LoadedRecordProps<T>) {
	const [load] = useState(() => read);
	const [state, setState] = useState<{ record: T } | { error: string } | null>(null);

	useEffect(() => {
		let cancelled = false;
		load()
			.then((record) => {
				if (!cancelled) setState({ record });
			})
			.catch((cause: unknown) => {
				if (!cancelled) setState({ error: messageOf(cause) });
			});
		return () => {
			cancelled = true;
		};
	}, [load]);

	if (state && "record" in state) return <>{children(state.record)}</>;
	return (
		<RecordWindow title={title} saveLabel="Save" busy={false} saveDisabled error={state?.error ?? null} onSubmit={() => {}}>
			{state ? null : <RowsSkeleton rows={5} />}
		</RecordWindow>
	);
}

type EditRecordWindowProps = {
	record: "event" | "client" | "project";
	prefill: NewRecordPrefill & { editId: string };
};

/** Editing is the window that makes the record, filled with it (decision 109). */
export function EditRecordWindow({ record, prefill }: EditRecordWindowProps) {
	switch (record) {
		case "event":
			return (
				<LoadedRecord title="Edit event" read={() => readEditedEvent(prefill)}>
					{(edited) => <NewEventWindow kind="event" prefill={{}} edited={edited} />}
				</LoadedRecord>
			);
		case "client":
			return (
				<LoadedRecord
					title="Edit client"
					read={async () => {
						const client = await window.juno.clients.get(prefill.editId);
						if (!client) throw new Error("That client no longer exists.");
						return client;
					}}
				>
					{(client) => <NewClientWindow client={client} />}
				</LoadedRecord>
			);
		case "project":
			return (
				<LoadedRecord
					title="Edit project"
					read={async () => {
						const project = await window.juno.projects.get(prefill.editId);
						if (!project) throw new Error("That project no longer exists.");
						return project;
					}}
				>
					{(project) => <NewProjectWindow prefill={prefill} project={project} />}
				</LoadedRecord>
			);
	}
}
