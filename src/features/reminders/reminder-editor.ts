import { useSyncExternalStore } from "react";
import type { Reminder } from "@shared/types";

/**
 * The reminder being edited, if any. Editing one is a popup over whatever
 * screen asked for it (decision 107), so the one being edited is kept here
 * and drawn once by the shell, and a screen asks for it instead of giving
 * its own content away to a page.
 */
export type ReminderEdit = { reminder: Reminder; onSaved: () => void };

let current: ReminderEdit | null = null;
const listeners = new Set<() => void>();

function set(next: ReminderEdit | null) {
	current = next;
	for (const listener of listeners) listener();
}

/** Opens the popup for a stored reminder. `onSaved` runs after it is saved, so the screen behind reads again. */
export function editReminder(reminder: Reminder, onSaved: () => void): void {
	set({ reminder, onSaved });
}

export function closeReminderEditor(): void {
	set(null);
}

function subscribe(listener: () => void): () => void {
	listeners.add(listener);
	return () => listeners.delete(listener);
}

export function useReminderEdit(): ReminderEdit | null {
	return useSyncExternalStore(subscribe, () => current);
}
