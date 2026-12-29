/**
 * The reminder for the next VAT return (decision 115). Juno keeps exactly one
 * upcoming reminder for the scheme chosen in settings, and makes the next when
 * that one is ticked off or its filing date passes.
 *
 * A reminder of this kind is recognised by its seed key, `vat:` and the period,
 * never by its title. The key stays on a ticked off or deleted row, so a period
 * that was dealt with is not asked about again. A reminder Juno takes back
 * itself loses the key, so choosing the scheme again makes a fresh one.
 *
 * The quarterly VAT reminder Juno starts everyone off with would say the same
 * thing twice, less exactly. While a scheme is chosen it is set aside, and it
 * comes back when the setting goes off. One the person edited is left alone.
 */
import { and, eq, isNotNull, isNull, like } from "drizzle-orm";
import { upcomingVatReturns, vatReminderTitle, VAT_REMIND_MAX, VAT_REMIND_MIN, VAT_SCHEMES, type VatSettings } from "../../shared/vat";
import { getDb, type Db } from "../db";
import { now } from "../db/columns";
import { reminders } from "../db/schema";
import { todayIsoDate } from "./document-context";
import { nextOccurrence, type RecurrencePattern } from "./recurrence";
import * as settings from "./settings";

export const VAT_KEY_PREFIX = "vat:";

/** The seeded reminder a chosen scheme stands in for (reminders-seed.ts). */
const SEEDED_KEY = "vat_return";

const NOTE = "Dates follow the general rule. Check your tax office's calendar for exceptions.";

/** Takes an open reminder of Juno's back, leaving nothing to recognise it by. */
function release(id: string, db: Db): void {
	const stamp = now();
	db.update(reminders).set({ deletedAt: stamp, updatedAt: stamp, seedKey: null }).where(eq(reminders.id, id)).run();
}

/**
 * Sets the seeded reminder aside. `hidden_at` beside `deleted_at` is what tells
 * this from a delete of the person's own, which is never undone here.
 */
function setSeededAside(db: Db): void {
	const stamp = now();
	db.update(reminders)
		.set({ deletedAt: stamp, hiddenAt: stamp, updatedAt: stamp })
		.where(and(eq(reminders.seedKey, SEEDED_KEY), isNull(reminders.deletedAt), isNull(reminders.customisedAt)))
		.run();
}

/** Brings it back, moved on to its next date when the old one has passed. */
function restoreSeeded(db: Db, today: string): void {
	const row = db
		.select()
		.from(reminders)
		.where(and(eq(reminders.seedKey, SEEDED_KEY), isNotNull(reminders.deletedAt), isNotNull(reminders.hiddenAt)))
		.get();
	if (!row) return;
	const dueOn =
		row.dueOn >= today
			? row.dueOn
			: (nextOccurrence(
					row.dueOn,
					{ pattern: row.pattern as RecurrencePattern, interval: row.interval, anchorDay: row.anchorDay ?? undefined },
					today,
				) ?? row.dueOn);
	db.update(reminders).set({ deletedAt: null, hiddenAt: null, dueOn, updatedAt: now() }).where(eq(reminders.id, row.id)).run();
}

/**
 * Makes the reminders match the setting. Safe to call any number of times: on
 * launch, when the setting changes, when one is ticked off and once a day.
 */
export async function ensureVatReminder(db: Db = getDb(), today: string = todayIsoDate()): Promise<void> {
	const { scheme, remindDays } = await settings.getVatReturns();
	const rows = db
		.select()
		.from(reminders)
		.where(like(reminders.seedKey, `${VAT_KEY_PREFIX}%`))
		.all();
	const open = rows.filter((row) => row.deletedAt === null && row.completedAt === null);

	if (scheme === "off") {
		for (const row of open) release(row.id, db);
		restoreSeeded(db, today);
		return;
	}
	setSeededAside(db);

	// The first return still to come that has not been ticked off or deleted.
	// Eight is two years of quarters, further than anyone files ahead.
	const target = upcomingVatReturns(scheme, today, 8).find(
		(entry) =>
			!rows.some((row) => row.seedKey === `${VAT_KEY_PREFIX}${entry.period}` && (row.deletedAt ?? row.completedAt) !== null),
	);
	if (!target) return;
	const key = `${VAT_KEY_PREFIX}${target.period}`;

	// Another return still to come, left over from another scheme or a reopened
	// one. One the person edited is theirs; one already past is still owed.
	for (const row of open) {
		if (row.seedKey !== key && row.dueOn >= today && row.customisedAt === null) release(row.id, db);
	}

	const existing = open.find((row) => row.seedKey === key);
	if (!existing) {
		db.insert(reminders)
			.values({
				seedKey: key,
				title: vatReminderTitle(target),
				notes: NOTE,
				dueOn: target.dueOn,
				leadDays: remindDays,
				category: "paperwork",
			})
			.run();
		return;
	}
	const dueOn = existing.customisedAt === null ? target.dueOn : existing.dueOn;
	if (dueOn === existing.dueOn && existing.leadDays === remindDays) return;
	db.update(reminders)
		.set({ dueOn, leadDays: remindDays, updatedAt: now() })
		.where(and(eq(reminders.id, existing.id), isNull(reminders.deletedAt)))
		.run();
}

export async function getVatReturns(): Promise<VatSettings> {
	return settings.getVatReturns();
}

/** What a change would be, or why it cannot be made. Stores nothing. */
export async function reviewVatReturns(patch: Partial<VatSettings>): Promise<VatSettings> {
	const next = { ...(await settings.getVatReturns()), ...patch };
	if (!VAT_SCHEMES.includes(next.scheme)) {
		throw new Error(`Choose one of ${VAT_SCHEMES.join(", ")}.`);
	}
	if (!Number.isInteger(next.remindDays) || next.remindDays < VAT_REMIND_MIN || next.remindDays > VAT_REMIND_MAX) {
		throw new Error(`Remind me has to be a whole number of days from ${VAT_REMIND_MIN} to ${VAT_REMIND_MAX}.`);
	}
	return next;
}

export async function setVatReturns(patch: Partial<VatSettings>, db: Db = getDb(), today: string = todayIsoDate()): Promise<VatSettings> {
	const stored = await settings.setVatReturns(await reviewVatReturns(patch));
	await ensureVatReminder(db, today);
	return stored;
}
