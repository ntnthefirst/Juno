import { announceRecordsChanged, openEditRecord } from "../../lib/new-record";
import { editReminder } from "../reminders/reminder-editor";

/**
 * Edits a date or a reminder from a client or a project. A date opens the
 * small window on the whole series, a reminder its popup (decisions 107 and
 * 109). Both are read first, so one that is gone says so where it was asked.
 */
export async function editScheduled(target: { kind: "event" | "reminder"; id: string }): Promise<void> {
	if (target.kind === "event") {
		const event = await window.juno.calendar.get(target.id);
		if (!event) throw new Error("That event no longer exists.");
		openEditRecord("event", event.id, { scope: "all" });
		return;
	}
	const reminder = await window.juno.reminders.get(target.id);
	if (!reminder) throw new Error("That reminder no longer exists.");
	editReminder(reminder, announceRecordsChanged);
}
