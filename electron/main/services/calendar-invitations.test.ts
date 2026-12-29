/**
 * Guests and invitations: the calendar text of a request, the one mail an
 * invitation makes, and what an answer from the mailbox may change.
 */
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { CalendarEvent, CalendarEventInput } from "../../shared/types";
import { createDrizzle, type Db } from "../db";
import { runMigrations } from "../db/migrate";
import { openDatabase } from "../db/node-sqlite-shim";
import * as calendar from "./calendar";
import { parseIcs } from "./calendar-ics";
import * as invitations from "./calendar-invitations";
import * as accounts from "./mail-accounts";
import { configureCredentialStore, MemoryCredentialStore } from "./mail-credentials";
import * as outbox from "./mail-outbox";
import { parseMessage } from "./mail-parse";
import { composeMessage } from "./mail-smtp";
import { configureSettings } from "./settings";

const MIGRATIONS = resolve(process.cwd(), "electron/main/db/migrations");
const STAMP = "2026-10-01T08:00:00.000Z";
const ORGANIZER = { email: "hallo@juno.test", name: "Juno Test" };
const GUESTS = [{ email: "an@example.be", name: "An Peeters" }];

let db: Db;
let dir: string;

beforeEach(async () => {
	const connection = openDatabase(":memory:");
	runMigrations(connection, MIGRATIONS);
	db = createDrizzle(connection);
	dir = mkdtempSync(join(tmpdir(), "juno-invitations-"));
	mkdirSync(join(dir, "outbox"));
	configureSettings(dir);
	configureCredentialStore(new MemoryCredentialStore());
	await accounts.create(
		{ email: "hallo@juno.test", imapHost: "imap.juno.test", smtpHost: "smtp.juno.test", password: "secret" },
		db,
	);
});

afterEach(() => rmSync(dir, { recursive: true, force: true }));

function make(input: Partial<CalendarEventInput> = {}) {
	return calendar.create(
		{
			title: "Kennismaking",
			startLocal: "2026-10-06T10:00",
			endLocal: "2026-10-06T11:00",
			timezone: "Europe/Brussels",
			location: "Kantoor",
			meetingUrl: "https://meet.google.com/abc-defg-hij",
			...input,
		},
		db,
	);
}

/** The VEVENT of a request, after the checks every request has to pass. */
function veventOf(text: string): string[] {
	expect(text.endsWith("\r\n")).toBe(true);
	expect(text.replace(/\r\n/g, "")).not.toMatch(/[\r\n]/);
	for (const line of text.split("\r\n")) expect(Buffer.byteLength(line, "utf8")).toBeLessThanOrEqual(75);
	expect(text).toContain("\r\nMETHOD:REQUEST\r\n");
	const lines = text.replace(/\r\n /g, "").split("\r\n");
	return lines.slice(lines.indexOf("BEGIN:VEVENT"), lines.indexOf("END:VEVENT") + 1);
}

function expected(event: CalendarEvent, times: string[]): string[] {
	return [
		"BEGIN:VEVENT",
		`UID:${event.icalUid}`,
		"DTSTAMP:20261001T080000Z",
		"SUMMARY:Kennismaking",
		"DESCRIPTION:Deelnemen: https://meet.google.com/abc-defg-hij",
		"LOCATION:Kantoor",
		"URL:https://meet.google.com/abc-defg-hij",
		"SEQUENCE:0",
		"STATUS:CONFIRMED",
		"ORGANIZER;CN=Juno Test:mailto:hallo@juno.test",
		"ATTENDEE;ROLE=REQ-PARTICIPANT;PARTSTAT=NEEDS-ACTION;RSVP=TRUE;CN=An Peeters:mailto:an@example.be",
		...times,
		"END:VEVENT",
	];
}

describe("the meeting link", () => {
	it("keeps an https address, gives a bare one https, and refuses the rest", async () => {
		expect((await make({ meetingUrl: "zoom.us/j/1" })).meetingUrl).toBe("https://zoom.us/j/1");
		await expect(make({ meetingUrl: "http://zoom.us/j/1" })).rejects.toThrow("https address");
		await expect(make({ meetingUrl: "javascript:alert(1)" })).rejects.toThrow("https address");
		expect((await make({ meetingUrl: "  " })).meetingUrl).toBeNull();
	});

	it("goes out as URL and comes back from what Outlook and Google write", async () => {
		await make();
		expect(await calendar.exportIcs({ from: "2026-10-01", to: "2026-10-31" }, db)).toContain(
			"URL:https://meet.google.com/abc-defg-hij",
		);
		const read = (line: string) =>
			parseIcs(
				`BEGIN:VCALENDAR\r\nVERSION:2.0\r\nBEGIN:VEVENT\r\nUID:x\r\nSUMMARY:x\r\nDTSTART:20261006T080000Z\r\n${line}\r\nEND:VEVENT\r\nEND:VCALENDAR\r\n`,
				"Europe/Brussels",
			).events[0]!.meetingUrl;
		expect(read("X-MICROSOFT-SKYPETEAMSMEETINGURL:https://teams.microsoft.com/l/1")).toBe(
			"https://teams.microsoft.com/l/1",
		);
		expect(read("X-GOOGLE-CONFERENCE:https://meet.google.com/a")).toBe("https://meet.google.com/a");
		expect(read("DESCRIPTION:Join at https://us02web.zoom.us/j/9.")).toBe("https://us02web.zoom.us/j/9");
		expect(read("LOCATION:https://zoom.us.example.com/j/9")).toBeNull();
		expect(read("DESCRIPTION:http://zoom.us/j/9")).toBeNull();
	});
});

describe("the text of an invitation", () => {
	it("writes a timed event in its zone", async () => {
		const event = await make();
		const text = invitations.buildRequest(event, GUESTS, ORGANIZER, STAMP);
		expect(veventOf(text)).toEqual(
			expected(event, ["DTSTART;TZID=Europe/Brussels:20261006T100000", "DTEND;TZID=Europe/Brussels:20261006T110000"]),
		);
		expect(text).toContain("BEGIN:VTIMEZONE");
		// The long attendee line is folded, not cut.
		expect(text).toContain(
			"\r\nATTENDEE;ROLE=REQ-PARTICIPANT;PARTSTAT=NEEDS-ACTION;RSVP=TRUE;CN=An Peeters\r\n :mailto:an@example.be\r\n",
		);
	});

	it("writes an all-day event as dates", async () => {
		const event = await make({ allDay: true, startLocal: "2026-10-06", endLocal: "2026-10-07" });
		const text = invitations.buildRequest(event, GUESTS, ORGANIZER, STAMP);
		expect(veventOf(text)).toEqual(expected(event, ["DTSTART;VALUE=DATE:20261006", "DTEND;VALUE=DATE:20261007"]));
	});

	it("writes a weekly event with its rule", async () => {
		const event = await make({ rrule: "FREQ=WEEKLY;BYDAY=TU" });
		const text = invitations.buildRequest(event, GUESTS, ORGANIZER, STAMP);
		expect(veventOf(text)).toEqual(
			expected(event, [
				"DTSTART;TZID=Europe/Brussels:20261006T100000",
				"DTEND;TZID=Europe/Brussels:20261006T110000",
				"RRULE:FREQ=WEEKLY;BYDAY=TU",
			]),
		);
	});

	it("goes into the mail as a calendar part and as invite.ics", async () => {
		const event = await make();
		const { raw } = await composeMessage({
			messageId: "<1@juno.test>",
			from: { name: null, address: "hallo@juno.test" },
			to: [{ name: null, address: "an@example.be" }],
			cc: [],
			bcc: [],
			subject: "Uitnodiging",
			text: "Beste",
			html: null,
			inReplyTo: null,
			references: [],
			attachments: [],
			calendar: { method: "REQUEST", content: invitations.buildRequest(event, GUESTS, ORGANIZER, STAMP) },
		});
		const source = raw.toString("utf8");
		expect(source).toContain("text/calendar; charset=utf-8; method=REQUEST");
		expect(source).toContain("filename=invite.ics");
		// What mail sync reads a reply from: a calendar part shows as an attachment.
		const parsed = await parseMessage(raw);
		expect(parsed.attachments.map((a) => a.mimeType)).toContain("text/calendar");
	});
});

describe("guests", () => {
	it("refuses what is not an address and keeps one of each", async () => {
		const event = await make();
		await expect(invitations.setAttendees(event.id, [{ email: "an" }], db)).rejects.toThrow("not an email address");
		const list = await invitations.setAttendees(
			event.id,
			[{ email: "An@Example.be", name: "An" }, { email: "an@example.be" }],
			db,
		);
		expect(list.map((guest) => [guest.email, guest.name])).toEqual([["an@example.be", "An"]]);
		expect(await invitations.setAttendees(event.id, [], db)).toEqual([]);
		expect(await invitations.setAttendees(event.id, [{ email: "an@example.be" }], db)).toHaveLength(1);
	});

	it("invites with one queued mail, and afterwards only who is behind", async () => {
		const event = await make();
		await invitations.setAttendees(event.id, [{ email: "an@example.be" }, { email: "bo@example.be" }], db);
		const first = await invitations.invite(event.id, undefined, db);
		expect(first.sentTo).toEqual(["an@example.be", "bo@example.be"]);

		const queued = await outbox.nextQueued(10, db);
		expect(queued).toHaveLength(1);
		expect(queued[0]!.subject).toBe("Uitnodiging: Kennismaking");
		expect(queued[0]!.bodyText).toContain("Deelnemen: https://meet.google.com/abc-defg-hij");
		expect(queued[0]!.bodyText).toContain("Datum: dinsdag 6 oktober 2026");
		expect(queued[0]!.calendar?.method).toBe("REQUEST");
		await expect(invitations.invite(event.id, undefined, db)).rejects.toThrow("already has the current version");

		await invitations.setAttendees(
			event.id,
			[{ email: "an@example.be" }, { email: "bo@example.be" }, { email: "cas@example.be" }],
			db,
		);
		expect((await invitations.invite(event.id, undefined, db)).sentTo).toEqual(["cas@example.be"]);

		// Notes are not worth a second mail, a new time is.
		expect((await calendar.update(event.id, { notes: "x" }, { scope: "all" }, db)).sequence).toBe(0);
		const moved = await calendar.update(
			event.id,
			{ startLocal: "2026-10-06T14:00", endLocal: "2026-10-06T15:00" },
			{ scope: "all" },
			db,
		);
		expect(moved.sequence).toBe(1);
		expect((await invitations.invite(event.id, undefined, db)).sentTo).toHaveLength(3);
	});

	it("tells the invited ones that a removed event is off, once", async () => {
		const event = await make();
		await invitations.setAttendees(event.id, [{ email: "an@example.be" }], db);
		await invitations.invite(event.id, undefined, db);
		await calendar.remove(event.id, { scope: "all" }, db);

		const result = await invitations.cancel(event.id, undefined, db);
		expect(result.sentTo).toEqual(["an@example.be"]);
		const cancelled = (await outbox.nextQueued(10, db))[1]!;
		expect(cancelled.subject).toBe("Geannuleerd: Kennismaking");
		expect(cancelled.calendar?.content).toContain("METHOD:CANCEL");
		expect(cancelled.calendar?.content).toContain("STATUS:CANCELLED");
		expect(cancelled.calendar?.content).toContain("SEQUENCE:1");
		await expect(invitations.cancel(event.id, undefined, db)).rejects.toThrow("Nobody has been invited");
	});
});

describe("an answer from the mailbox", () => {
	function reply(uid: string, address: string, partstat: string, sequence = 0, stamp = "20261002T090000Z") {
		return [
			"BEGIN:VCALENDAR",
			"VERSION:2.0",
			"METHOD:REPLY",
			"BEGIN:VEVENT",
			`UID:${uid}`,
			`SEQUENCE:${sequence}`,
			`DTSTAMP:${stamp}`,
			`ATTENDEE;PARTSTAT=${partstat}:mailto:${address}`,
			"END:VEVENT",
			"END:VCALENDAR",
		].join("\r\n");
	}

	async function invited() {
		const event = await make();
		await invitations.setAttendees(event.id, [{ email: "an@example.be" }], db);
		await invitations.invite(event.id, undefined, db);
		const guest = async () => (await invitations.listAttendees(event.id, db))[0]!;
		return { event, guest };
	}

	it("sets the guest's status", async () => {
		const { event, guest } = await invited();
		expect(invitations.readReply(reply(event.icalUid, "An@example.be", "ACCEPTED"), "an@example.be", db)).toBe(true);
		expect(await guest()).toMatchObject({ status: "accepted", respondedAt: "2026-10-02T09:00:00.000Z" });
		// An older answer that arrives later changes nothing.
		const older = reply(event.icalUid, "an@example.be", "DECLINED", 0, "20261001T090000Z");
		expect(invitations.readReply(older, "an@example.be", db)).toBe(false);
		expect((await guest()).status).toBe("accepted");
	});

	it("ignores an old version, an unknown event, a stranger and another method", async () => {
		const { event, guest } = await invited();
		await calendar.update(event.id, { title: "Nieuw" }, { scope: "all" }, db);
		const uid = event.icalUid;
		for (const [text, from] of [
			[reply(uid, "an@example.be", "ACCEPTED", 0), "an@example.be"],
			[reply("someone-else@x", "an@example.be", "ACCEPTED", 1), "an@example.be"],
			[reply(uid, "eve@example.be", "ACCEPTED", 1), "eve@example.be"],
			// Somebody else cannot answer for a guest.
			[reply(uid, "an@example.be", "ACCEPTED", 1), "eve@example.be"],
			[reply(uid, "an@example.be", "ACCEPTED", 1).replace("METHOD:REPLY", "METHOD:REQUEST"), "an@example.be"],
			["not a calendar", "an@example.be"],
		] as const) {
			expect(invitations.readReply(text, from, db)).toBe(false);
		}
		expect((await guest()).status).toBe("needs-action");
		expect(invitations.readReply(reply(uid, "an@example.be", "TENTATIVE", 1), "an@example.be", db)).toBe(true);
		expect((await guest()).status).toBe("tentative");
	});
});
