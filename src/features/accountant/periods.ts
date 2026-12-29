import type { DayPeriod } from "@shared/types";

export type NamedPeriod = { id: string; label: string; period: DayPeriod };

const pad = (value: number) => String(value).padStart(2, "0");

function quarter(year: number, index: number): DayPeriod {
	const first = index * 3 + 1;
	// Day 0 of the month after the quarter is the quarter's last day.
	const last = new Date(Date.UTC(year, first + 2, 0)).getUTCDate();
	return { from: `${year}-${pad(first)}-01`, to: `${year}-${pad(first + 2)}-${pad(last)}` };
}

/**
 * The periods an accountant asks for, counted from a calendar day
 * (YYYY-MM-DD): the quarter before it first, because that is the one a VAT
 * return is about, then the quarter it is in, then the two years.
 */
export function accountantPeriods(today: string): NamedPeriod[] {
	const year = Number(today.slice(0, 4));
	const index = Math.floor((Number(today.slice(5, 7)) - 1) / 3);
	const before = index === 0 ? { year: year - 1, index: 3 } : { year, index: index - 1 };
	return [
		{ id: "last-quarter", label: `Last quarter, Q${before.index + 1} ${before.year}`, period: quarter(before.year, before.index) },
		{ id: "this-quarter", label: `This quarter, Q${index + 1} ${year}`, period: quarter(year, index) },
		{ id: "last-year", label: `Last year, ${year - 1}`, period: { from: `${year - 1}-01-01`, to: `${year - 1}-12-31` } },
		{ id: "this-year", label: `This year, ${year}`, period: { from: `${year}-01-01`, to: `${year}-12-31` } },
	];
}

/** Today as a calendar day where the person is. */
export function localToday(now: Date = new Date()): string {
	return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}
