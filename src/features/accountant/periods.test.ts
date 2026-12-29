import { describe, expect, it } from "vitest";
import { accountantPeriods } from "./periods";

describe("the periods an accountant asks for", () => {
	it("puts the quarter before today first, and crosses the year in January", () => {
		const [last, current, lastYear, thisYear] = accountantPeriods("2027-01-14");
		expect(last).toMatchObject({ label: "Last quarter, Q4 2026", period: { from: "2026-10-01", to: "2026-12-31" } });
		expect(current).toMatchObject({ label: "This quarter, Q1 2027", period: { from: "2027-01-01", to: "2027-03-31" } });
		expect(lastYear?.period).toEqual({ from: "2026-01-01", to: "2026-12-31" });
		expect(thisYear?.period).toEqual({ from: "2027-01-01", to: "2027-12-31" });
	});

	it("ends a quarter on the last day of its month", () => {
		expect(accountantPeriods("2026-08-03")[0]?.period).toEqual({ from: "2026-04-01", to: "2026-06-30" });
		expect(accountantPeriods("2026-12-29")[1]?.period).toEqual({ from: "2026-10-01", to: "2026-12-31" });
	});
});
