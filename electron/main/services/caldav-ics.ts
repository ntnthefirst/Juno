/**
 * One calendar resource in and out. Reading says whether Juno can keep all of
 * it; writing changes only what Juno changed and leaves alarms, categories and
 * anything else the server's copy carries where they were.
 *
 * The rule (decision 118): what cannot be kept whole is shown read only and
 * never written back.
 */
import ICAL from "ical.js";
import { buildIcs, parseIcs, type IcsEvent } from "./calendar-ics";
import { isValidTimeZone } from "./calendar-time";

export interface ReadResource {
	event: IcsEvent;
	readOnly: boolean;
}

function parseRoot(ics: string): ICAL.Component {
	return new ICAL.Component(ICAL.parse(ics.replace(/\r?\n/g, "\r\n")));
}

function keyOf(component: ICAL.Component): string {
	return component.getFirstProperty("recurrence-id")?.getFirstValue()?.toString() ?? "";
}

/** True when something in the resource would be lost or changed by writing it from Juno's fields. */
function beyondJuno(root: ICAL.Component): boolean {
	const events = root.getAllSubcomponents("vevent");
	const master = events.find((event) => !keyOf(event));
	if (!master) return true;
	const start = master.getFirstProperty("dtstart");
	const value = start?.getFirstValue();
	if (!(value instanceof ICAL.Time)) return true;
	if (!value.isDate) {
		const tzid = start!.getParameter("tzid");
		const named = typeof tzid === "string" && isValidTimeZone(tzid);
		const utc = value.zone === ICAL.Timezone.utcTimezone;
		// A floating time means "wherever you are", and a series in UTC does not
		// move with the clocks. Writing either back with a zone would change it.
		if (!named && !utc) return true;
		if (!named && master.getFirstProperty("rrule")) return true;
	}
	return events.some(
		(event) =>
			// Writing to a server that mails attendees itself would send mail nobody approved.
			event.getFirstProperty("attendee") !== null ||
			event.getFirstProperty("organizer") !== null ||
			event.getFirstProperty("rdate") !== null ||
			event.getFirstProperty("exrule") !== null ||
			event.getFirstProperty("recurrence-id")?.getParameter("range") !== undefined ||
			String(event.getFirstPropertyValue("status") ?? "").toUpperCase() === "CANCELLED" && !keyOf(event),
	);
}

/** Null for a resource with no event in it, such as a task. */
export function readResource(ics: string, zone: string): ReadResource | null {
	let parsed: ReturnType<typeof parseIcs>;
	let root: ICAL.Component;
	try {
		root = parseRoot(ics);
		if (root.getAllSubcomponents("vevent").length === 0) return null;
		parsed = parseIcs(ics, zone);
	} catch {
		return null;
	}
	const event = parsed.events[0];
	if (!event) return null;
	return { event, readOnly: parsed.warnings.length > 0 || parsed.events.length > 1 || beyondJuno(root) };
}

const copy = (property: ICAL.Property) => new ICAL.Property(structuredClone(property.toJSON()));

function take(target: ICAL.Component, source: ICAL.Component, names: string[]): void {
	for (const name of names) {
		target.removeAllProperties(name);
		for (const property of source.getAllProperties(name)) target.addProperty(copy(property));
	}
}

/**
 * The resource to PUT. `raw` is what the server last sent, or null for an event
 * it has never had.
 */
export function writeResource(raw: string | null, event: IcsEvent, zone: string): string {
	const fresh = parseRoot(buildIcs([event]));
	// A stored object carries no METHOD (RFC 4791, section 4.1).
	fresh.removeAllProperties("method");
	const before = raw ? readResource(raw, zone)?.event : undefined;
	if (!raw || !before) return fresh.toString();

	const root = parseRoot(raw);
	const master = root.getAllSubcomponents("vevent").find((component) => !keyOf(component));
	const freshMaster = fresh.getAllSubcomponents("vevent").find((component) => !keyOf(component));
	if (!master || !freshMaster) return fresh.toString();

	const changed: string[] = [];
	if (before.title !== event.title) changed.push("summary");
	if ((before.notes ?? null) !== (event.notes ?? null)) changed.push("description");
	if ((before.location ?? null) !== (event.location ?? null)) changed.push("location");
	if ((before.meetingUrl ?? null) !== (event.meetingUrl ?? null)) changed.push("url");
	const moved =
		before.startLocal !== event.startLocal ||
		before.endLocal !== event.endLocal ||
		before.allDay !== event.allDay ||
		before.timezone !== event.timezone;
	if (moved) {
		master.removeAllProperties("duration");
		changed.push("dtstart", "dtend");
	}
	if (before.rrule !== event.rrule) changed.push("rrule");
	take(master, freshMaster, [...changed, "exdate", "dtstamp"]);
	if (moved) {
		const sequence = Number(master.getFirstPropertyValue("sequence") ?? 0);
		master.updatePropertyWithValue("sequence", sequence + 1);
	}

	// The changed occurrences are Juno's to say. One that was already there keeps
	// its own extras.
	const old = new Map(
		root
			.getAllSubcomponents("vevent")
			.filter((component) => keyOf(component))
			.map((component) => [keyOf(component), component]),
	);
	for (const component of old.values()) root.removeSubcomponent(component);
	for (const override of fresh.getAllSubcomponents("vevent").filter((component) => keyOf(component))) {
		const kept = old.get(keyOf(override));
		if (kept) {
			kept.removeAllProperties("duration");
			take(kept, override, ["summary", "description", "location", "dtstart", "dtend", "dtstamp"]);
		}
		root.addSubcomponent(kept ?? override);
	}

	const zones = new Set(root.getAllSubcomponents("vtimezone").map((tz) => String(tz.getFirstPropertyValue("tzid"))));
	for (const timezone of fresh.getAllSubcomponents("vtimezone")) {
		if (!zones.has(String(timezone.getFirstPropertyValue("tzid")))) root.addSubcomponent(timezone);
	}
	return root.toString();
}
