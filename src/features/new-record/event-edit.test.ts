import { afterEach, describe, expect, it, vi } from "vitest";
import type { CalendarEvent, CalendarOccurrence } from "@shared/types";
import { machineTimeZone } from "../calendar/dates";
import { eventValues, saveEventEdit, type EditedEvent } from "./event-edit";

const event = {
	id: "event-1",
	title: "Weekly call",
	allDay: false,
	startLocal: "2026-03-03T10:00:00",
	endLocal: "2026-03-03T11:00:00",
	startUtc: "2026-03-03T09:00:00.000Z",
	endUtc: "2026-03-03T10:00:00.000Z",
	timezone: machineTimeZone(),
	rrule: "FREQ=WEEKLY;BYDAY=TU",
	location: null,
	meetingUrl: null,
	sequence: 0,
	notes: null,
	clientId: "client-1",
	projectId: null,
} as CalendarEvent;

const occurrence = {
	...event,
	title: "Call, moved",
	occurrenceStartLocal: "2026-03-10T10:00:00",
	startLocal: "2026-03-10T14:00:00",
	endLocal: "2026-03-10T15:00:00",
} as unknown as CalendarOccurrence;

/** Saves the form of `edited` unchanged apart from `title`, and gives what was sent. */
async function saved(edited: EditedEvent, title: string) {
	const update = vi.fn().mockResolvedValue(undefined);
	vi.stubGlobal("window", { juno: { calendar: { update } } });
	const { startDate, startTime, endDate, endTime } = edited.values;
	await saveEventEdit(edited, { ...edited.values, title }, `${startDate}T${startTime}`, `${endDate}T${endTime}`);
	return update.mock.calls[0] as [string, Record<string, unknown>, Record<string, unknown>];
}

describe("editing an event", () => {
	afterEach(() => vi.unstubAllGlobals());

	it("starts a whole series from the series and one occurrence from itself", () => {
		expect(eventValues(event, null, "all")).toMatchObject({ title: "Weekly call", startDate: "2026-03-03", startTime: "10:00" });
		expect(eventValues(event, occurrence, "this")).toMatchObject({ title: "Call, moved", startDate: "2026-03-10", startTime: "14:00" });
	});

	it("shows the last day of an all-day event, not the day after it", () => {
		const day = { ...event, allDay: true, startLocal: "2026-03-03", endLocal: "2026-03-05", rrule: null };
		expect(eventValues(day, null, "all")).toMatchObject({ startDate: "2026-03-03", endDate: "2026-03-04" });
	});

	it("leaves the rule alone when the repeat was not touched", async () => {
		const [, patch, target] = await saved({ event, occurrence: null, scope: "all", values: eventValues(event, null, "all") }, "Call");
		expect(patch).not.toHaveProperty("rrule");
		expect(patch.clientId).toBe("client-1");
		expect(target).toEqual({ scope: "all" });
	});

	it("sends nothing that belongs to the series for one occurrence", async () => {
		const values = eventValues(event, occurrence, "this");
		const [, patch, target] = await saved({ event, occurrence, scope: "this", values }, "Call");
		expect(Object.keys(patch).sort()).toEqual(["endLocal", "location", "notes", "startLocal", "title"]);
		expect(target).toEqual({ scope: "this", occurrenceStartLocal: "2026-03-10T10:00:00" });
	});
});
