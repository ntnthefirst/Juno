import { describe, expect, it } from "vitest";
import { upcomingVatReturns, vatReminderTitle } from "./vat";

const dues = (entries: { dueOn: string }[]) => entries.map((entry) => entry.dueOn);

describe("upcomingVatReturns", () => {
	it("gives nothing when off", () => {
		expect(upcomingVatReturns("off", "2026-12-29", 3)).toEqual([]);
	});

	it("files a Belgian quarter on the 25th after it, across the new year", () => {
		const entries = upcomingVatReturns("be-quarterly", "2026-12-29", 4);
		expect(dues(entries)).toEqual(["2027-01-25", "2027-04-25", "2027-07-25", "2027-10-25"]);
		expect(entries.map((entry) => entry.period)).toEqual(["2026-Q4", "2027-Q1", "2027-Q2", "2027-Q3"]);
		expect(vatReminderTitle(entries[0]!)).toBe("VAT return, Q4 2026");
	});

	it("files a Belgian month on the 20th of the next one, across the new year", () => {
		const entries = upcomingVatReturns("be-monthly", "2026-12-20", 3);
		expect(dues(entries)).toEqual(["2026-12-20", "2027-01-20", "2027-02-20"]);
		expect(entries.map(vatReminderTitle)).toEqual([
			"VAT return, November 2026",
			"VAT return, December 2026",
			"VAT return, January 2027",
		]);
	});

	it("files a Dutch quarter on the last day of the month after it", () => {
		expect(dues(upcomingVatReturns("nl-quarterly", "2026-12-29", 4))).toEqual([
			"2027-01-31",
			"2027-04-30",
			"2027-07-31",
			"2027-10-31",
		]);
	});

	it("moves on the day after a filing date", () => {
		expect(upcomingVatReturns("be-quarterly", "2027-01-25", 1)[0]!.period).toBe("2026-Q4");
		expect(upcomingVatReturns("be-quarterly", "2027-01-26", 1)[0]!.period).toBe("2027-Q1");
	});
});
