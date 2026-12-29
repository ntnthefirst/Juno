import { ReminderForm } from "./ReminderForm";
import { closeReminderEditor, useReminderEdit } from "./reminder-editor";

/** Draws the reminder popup over the screen that asked for it. Mounted once, by the shell. */
export function ReminderEditorHost() {
	const edit = useReminderEdit();
	if (!edit) return null;
	return (
		<ReminderForm
			key={edit.reminder.id}
			reminder={edit.reminder}
			onClose={closeReminderEditor}
			onSaved={() => {
				closeReminderEditor();
				edit.onSaved();
			}}
		/>
	);
}
