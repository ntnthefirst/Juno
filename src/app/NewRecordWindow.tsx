import type { NewRecordKind, NewRecordPrefill } from "@shared/types";
import { EditRecordWindow } from "../features/new-record/EditRecordWindow";
import { NewClientWindow } from "../features/new-record/NewClientWindow";
import { NewEventWindow } from "../features/new-record/NewEventWindow";
import { NewProjectWindow } from "../features/new-record/NewProjectWindow";
import { useThemeSync } from "../lib/theme";

type NewRecordWindowProps = {
	record: NewRecordKind;
	prefill: NewRecordPrefill;
};

/**
 * The shell of a new-record window (decision 60), chosen by the address the
 * main process loaded it with. Each is a modal child of the main window, a
 * fixed size, and closes through `closeNewRecord`, which tells the screen
 * behind it to refresh when something was saved. An address with `editId`
 * opens the same window on a record that exists (decision 109).
 */
export function NewRecordWindow({ record, prefill }: NewRecordWindowProps) {
	// The theme is application-wide, so this window follows the one the main window has.
	useThemeSync();
	const { editId } = prefill;
	// A reminder is edited in its popup (decision 107), never here.
	if (editId && record !== "reminder") return <EditRecordWindow record={record} prefill={{ ...prefill, editId }} />;
	switch (record) {
		case "event":
		case "reminder":
			// One window with a switch between the two (frames 175:12676 and 184:399).
			return <NewEventWindow kind={record} prefill={prefill} />;
		case "client":
			return <NewClientWindow />;
		case "project":
			return <NewProjectWindow prefill={prefill} />;
	}
}
