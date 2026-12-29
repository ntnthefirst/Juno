import { EventForm } from "./EventForm";
import type { ScheduleForm } from "./schedule-form";

type ScheduleFormPageProps = {
	/** A date. A reminder is edited in its popup and never reaches this page. */
	form: Extract<ScheduleForm, { kind: "event" }>;
	/** Where back goes, in words: "Client" or "Project". */
	backLabel: string;
	onClose: () => void;
	onSaved: () => void;
};

export function ScheduleFormPage({ form, backLabel, onClose, onSaved }: ScheduleFormPageProps) {
	return <EventForm event={form.event} backLabel={backLabel} onClose={onClose} onSaved={onSaved} />;
}
