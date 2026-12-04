import type { CalendarItem } from "@shared/types";
import { warmSlot } from "../../lib/warm";
import { monthGrid, todayIso } from "./dates";

/** A month's grid with everything on it, as the calendar last read it. */
export type CalendarMonth = { anchor: string; dates: string[]; items: CalendarItem[] };

/** The month the calendar last drew: what it starts from when it opens on that month again. */
export const calendarMonth = warmSlot<CalendarMonth>("calendar.month");

/** Reads the month a day is in, with reminders, deadlines and subscriptions, ahead of the screen. */
export async function readCalendarMonth(anchor: string = todayIso()): Promise<void> {
	const dates = monthGrid(anchor);
	const from = dates[0];
	const to = dates[dates.length - 1];
	if (!from || !to) return;
	const items = await window.juno.calendar.list({
		from,
		to,
		includeReminders: true,
		includeDeadlines: true,
		includeSubscriptions: true,
	});
	calendarMonth.keep({ anchor, dates, items });
}
