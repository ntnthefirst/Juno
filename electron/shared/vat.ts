/**
 * When a VAT return is due, for the schemes Juno knows. Pure and shared, so the
 * settings page shows the same date the reminder gets.
 *
 * These are the general rules of the tax offices. Weekends, holidays and the
 * summer extensions are not applied: the settings page says to check the
 * calendar for exceptions.
 */

export type VatScheme = "off" | "be-quarterly" | "be-monthly" | "nl-quarterly";

export const VAT_SCHEMES: VatScheme[] = ["off", "be-quarterly", "be-monthly", "nl-quarterly"];

export const VAT_REMIND_MIN = 1;
export const VAT_REMIND_MAX = 30;
export const VAT_REMIND_DEFAULT = 7;

export interface VatSettings {
	scheme: VatScheme;
	/** How many days before the filing date the reminder starts asking. */
	remindDays: number;
}

export interface VatReturn {
	/** `2026-Q4` or `2026-11`. Names the period whatever country files it. */
	period: string;
	/** `Q4 2026` or `November 2026`. */
	label: string;
	/** The filing date, `YYYY-MM-DD`. */
	dueOn: string;
}

const MONTHS = [
	"January",
	"February",
	"March",
	"April",
	"May",
	"June",
	"July",
	"August",
	"September",
	"October",
	"November",
	"December",
];

const pad = (value: number) => String(value).padStart(2, "0");

/** The last day of a month, months counted from 1. */
function lastDay(year: number, month: number): number {
	return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

/** The return of one period, counted from 1: a quarter for the quarterly schemes, a month for the monthly one. */
function returnFor(scheme: Exclude<VatScheme, "off">, year: number, index: number): VatReturn {
	const monthly = scheme === "be-monthly";
	const afterMonth = monthly ? index + 1 : index * 3 + 1;
	const dueYear = afterMonth > 12 ? year + 1 : year;
	const dueMonth = afterMonth > 12 ? afterMonth - 12 : afterMonth;
	const day = scheme === "be-monthly" ? 20 : scheme === "be-quarterly" ? 25 : lastDay(dueYear, dueMonth);
	return {
		period: monthly ? `${year}-${pad(index)}` : `${year}-Q${index}`,
		label: monthly ? `${MONTHS[index - 1]} ${year}` : `Q${index} ${year}`,
		dueOn: `${dueYear}-${pad(dueMonth)}-${pad(day)}`,
	};
}

/**
 * The next `count` returns whose filing date is today or later, soonest first.
 * `today` is a calendar day, `YYYY-MM-DD`. None for `off`.
 */
export function upcomingVatReturns(scheme: VatScheme, today: string, count: number): VatReturn[] {
	if (scheme === "off") return [];
	const perYear = scheme === "be-monthly" ? 12 : 4;
	const out: VatReturn[] = [];
	// The year before, because the last period of a year is filed in the next one.
	for (let year = Number(today.slice(0, 4)) - 1; out.length < count; year++) {
		for (let index = 1; index <= perYear && out.length < count; index++) {
			const entry = returnFor(scheme, year, index);
			if (entry.dueOn >= today) out.push(entry);
		}
	}
	return out;
}

export function vatReminderTitle(entry: VatReturn): string {
	return `VAT return, ${entry.label}`;
}
