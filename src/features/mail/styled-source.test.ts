import { describe, expect, it } from "vitest";
import type { StyledSource } from "@shared/types";
import { sourceLine } from "./styled-source";

// Local noon, so the calendar day is the same wherever the test runs.
const NOW = new Date(2026, 10, 30, 12, 0, 0);
const at = (year: number, month: number, date: number, hour = 9) => new Date(year, month, date, hour).toISOString();

function source(patch: Partial<StyledSource>): StyledSource {
	return { kind: "draft", id: "x", name: "Offerte", firstRecipient: null, sentAt: null, updatedAt: at(2026, 10, 30), ...patch };
}

describe("the line under a card", () => {
	it("says who a sent mail went to and on which day", () => {
		const sent = source({ kind: "sent", firstRecipient: { name: "Noir koffiebar", address: "hallo@noir.be" }, sentAt: at(2026, 10, 28) });
		expect(sourceLine(sent, NOW)).toBe("Sent to Noir koffiebar, 28 Nov");
		expect(sourceLine({ ...sent, firstRecipient: { name: null, address: "hallo@noir.be" } }, NOW)).toBe("Sent to hallo@noir.be, 28 Nov");
		expect(sourceLine({ ...sent, sentAt: at(2025, 2, 3) }, NOW)).toBe("Sent to Noir koffiebar, 3 Mar 2025");
		expect(sourceLine({ ...sent, sentAt: at(2026, 10, 30, 8) }, NOW)).toBe("Sent to Noir koffiebar, today");
		expect(sourceLine({ ...sent, firstRecipient: null }, NOW)).toBe("Sent 28 Nov");
	});

	it("says when a draft was last edited, by the calendar day and not by the hours since", () => {
		expect(sourceLine(source({}), NOW)).toBe("Draft, edited today");
		// Late last night is yesterday, however few hours ago it was.
		expect(sourceLine(source({ updatedAt: at(2026, 10, 29, 23) }), NOW)).toBe("Draft, edited yesterday");
		expect(sourceLine(source({ updatedAt: at(2026, 10, 12) }), NOW)).toBe("Draft, edited 12 Nov");
	});

	it("calls an older template a saved design", () => {
		expect(sourceLine(source({ kind: "design" }), NOW)).toBe("Saved design");
	});
});
