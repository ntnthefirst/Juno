/**
 * The times offered for snoozing, for sending later and for waiting on a reply
 * (decision 117). Worked out in the person's own time zone, by setting the
 * wall clock and letting the date do the rest, so a choice made across a
 * change of the clocks still says 08:00. What is stored is UTC.
 */

export type TimeChoice = { id: string; label: string; at: Date };

/** Later today is not offered from this hour on. */
const LATER_TODAY_LAST_HOUR = 20;
const LATER_TODAY_HOURS = 3;
const MORNING_HOUR = 8;

function morningIn(days: number, now: Date): Date {
	return new Date(now.getFullYear(), now.getMonth(), now.getDate() + days, MORNING_HOUR, 0, 0, 0);
}

/** The Monday after today: a week from now when today is one. */
function nextMondayMorning(now: Date): Date {
	return morningIn(((8 - now.getDay()) % 7) || 7, now);
}

export function snoozeChoices(now: Date = new Date()): TimeChoice[] {
	const later: TimeChoice[] =
		now.getHours() < LATER_TODAY_LAST_HOUR
			? [{ id: "later-today", label: "Later today", at: new Date(now.getTime() + LATER_TODAY_HOURS * 3_600_000) }]
			: [];
	return [
		...later,
		{ id: "tomorrow", label: "Tomorrow morning", at: morningIn(1, now) },
		{ id: "next-week", label: "Next week", at: nextMondayMorning(now) },
	];
}

export function sendLaterChoices(now: Date = new Date()): TimeChoice[] {
	const tomorrow = morningIn(1, now);
	const monday = nextMondayMorning(now);
	const choices: TimeChoice[] = [{ id: "tomorrow", label: "Tomorrow morning", at: tomorrow }];
	// On a Sunday the two are the same morning.
	if (monday.getTime() !== tomorrow.getTime()) choices.push({ id: "monday", label: "Monday morning", at: monday });
	return choices;
}

/** A date and a time as the two date controls give them, read as local time. Null when either is not filled in. */
export function localMoment(date: string, time: string): Date | null {
	const day = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date);
	const clock = /^(\d{2}):(\d{2})/.exec(time);
	if (!day || !clock) return null;
	const at = new Date(Number(day[1]), Number(day[2]) - 1, Number(day[3]), Number(clock[1]), Number(clock[2]), 0, 0);
	return Number.isNaN(at.getTime()) ? null : at;
}

/** "Mon 5 Jan, 08:00" in the person's own time. */
export function formatMoment(iso: string): string {
	const at = new Date(iso);
	const day = at.toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short" });
	const time = at.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" });
	return `${day}, ${time}`;
}
