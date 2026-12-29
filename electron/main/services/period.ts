/**
 * A period of calendar days, as a person in Belgium means it: from the first
 * midnight up to the midnight after the last day. Stored times are UTC, so the
 * bounds are instants and the days are read back the same way.
 */
import type { DayPeriod } from "../../shared/types";
import { addLocalDays, isLocalDate, localDateStartUtc, utcToLocal } from "./calendar-time";

export const HOME_ZONE = "Europe/Brussels";

export class PeriodError extends Error {
	readonly code = "invalid-period";
	constructor(message: string) {
		super(message);
		this.name = "PeriodError";
	}
}

/** `from` included, `until` excluded, both UTC ISO-8601. */
export function periodBounds(period: DayPeriod): { from: string; until: string } {
	for (const day of [period.from, period.to]) {
		if (typeof day !== "string" || !isLocalDate(day)) {
			throw new PeriodError("Give both days of the period as YYYY-MM-DD, for example 2026-01-01 and 2026-03-31.");
		}
	}
	if (period.from > period.to) throw new PeriodError("The period ends before it starts. Swap the two days.");
	return {
		from: localDateStartUtc(period.from, HOME_ZONE),
		until: localDateStartUtc(addLocalDays(period.to, 1), HOME_ZONE),
	};
}

/** The calendar day an instant fell on, YYYY-MM-DD. */
export function dayOfInstant(iso: string): string {
	return utcToLocal(iso, HOME_ZONE).slice(0, 10);
}
