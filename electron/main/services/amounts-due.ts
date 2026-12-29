/**
 * What a client still owes on a project, and the reminder that asks for it
 * (decision 116).
 *
 * Juno remembers an amount and helps write a message about it. It does not
 * invoice, number or collect anything (decision 9), and it never sends a
 * reminder: it makes a draft a person sends or does not.
 *
 * "Today" is the day in Brussels, whatever the machine's clock zone says, and a
 * due date is a day and not an instant. An amount is overdue from the day after
 * it was due.
 */
import { and, asc, eq, isNull } from "drizzle-orm";
import { safeLinkHref } from "../../shared/blocks";
import { ownerDisplayName } from "../../shared/owner";
import type {
	AmountDue,
	AmountDueInput,
	AmountDuePatch,
	MailOutboxMessage,
	OpenAmountDue,
	PaymentReminderOptions,
	PaymentTone,
} from "../../shared/types";
import { getDb, type Db } from "../db";
import { now } from "../db/columns";
import { clients, projectAmountsDue, projects } from "../db/schema";
import { isLocalDate } from "./calendar-time";
import * as clientEmails from "./client-emails";
import * as accounts from "./mail-accounts";
import * as outbox from "./mail-outbox";
import { dayOfInstant } from "./period";
import { requireProject } from "./projects";
import * as settings from "./settings";

export class AmountDueError extends Error {
	readonly code = "invalid-amount-due";
	constructor(message: string) {
		super(message);
		this.name = "AmountDueError";
	}
}

export const PAYMENT_TONES: PaymentTone[] = ["friendly", "firm", "final"];

const MAX_LABEL = 120;

type Row = typeof projectAmountsDue.$inferSelect;

/* ------------------------------------------------------------- checking */

function checkAmount(value: unknown): number {
	if (typeof value !== "number" || !Number.isSafeInteger(value) || value <= 0) {
		throw new AmountDueError("The amount is a whole number of cents above zero. 1250,00 EUR is 125000.");
	}
	return value;
}

function checkCurrency(value: unknown): string {
	const code = typeof value === "string" ? value.trim().toUpperCase() : "";
	if (!/^[A-Z]{3}$/.test(code)) throw new AmountDueError("A currency is three letters, such as EUR.");
	return code;
}

function checkDay(value: unknown, what: string): string {
	if (typeof value !== "string" || !isLocalDate(value)) {
		throw new AmountDueError(`Give the ${what} as YYYY-MM-DD, for example 2027-01-14.`);
	}
	return value;
}

function cleanLabel(value: unknown): string | null {
	const text = typeof value === "string" ? value.replace(/\s+/g, " ").trim() : "";
	if (text.length > MAX_LABEL) throw new AmountDueError(`Keep the description under ${MAX_LABEL} characters.`);
	return text === "" ? null : text;
}

/** https only: it is printed in a mail a client opens. */
function cleanLink(value: unknown): string | null {
	const text = typeof value === "string" ? value.trim() : "";
	if (text === "") return null;
	const href = safeLinkHref(text);
	if (!href?.startsWith("https://")) throw new AmountDueError("A payment link is an https address. Paste it whole.");
	return href;
}

/* -------------------------------------------------------------- reading */

/** Whole days from one YYYY-MM-DD to another. Both are read as UTC, so a clock change cannot add an hour. */
function daysBetween(from: string, to: string): number {
	return Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000);
}

function toRecord(row: Row, today: string): AmountDue {
	const late = row.paidOn === null && row.dueOn < today;
	return {
		...row,
		state: row.paidOn !== null ? "paid" : late ? "overdue" : "open",
		daysLate: late ? daysBetween(row.dueOn, today) : 0,
	};
}

function todayAt(at: Date): string {
	return dayOfInstant(at.toISOString());
}

function requireRow(id: string, db: Db): Row {
	const row = db
		.select()
		.from(projectAmountsDue)
		.where(and(eq(projectAmountsDue.id, id), isNull(projectAmountsDue.deletedAt)))
		.get();
	if (!row) throw new AmountDueError(`No amount with id "${id}". It may have been deleted.`);
	return row;
}

export async function get(id: string, db: Db = getDb(), at: Date = new Date()): Promise<AmountDue | null> {
	const row = db
		.select()
		.from(projectAmountsDue)
		.where(and(eq(projectAmountsDue.id, id), isNull(projectAmountsDue.deletedAt)))
		.get();
	return row ? toRecord(row, todayAt(at)) : null;
}

/** Everything noted on one project, paid ones included, soonest due first. */
export async function listForProject(projectId: string, db: Db = getDb(), at: Date = new Date()): Promise<AmountDue[]> {
	const today = todayAt(at);
	return db
		.select()
		.from(projectAmountsDue)
		.where(and(eq(projectAmountsDue.projectId, projectId), isNull(projectAmountsDue.deletedAt)))
		.orderBy(asc(projectAmountsDue.dueOn), asc(projectAmountsDue.id))
		.all()
		.map((row) => toRecord(row, today));
}

/** What is unpaid across every live project, soonest due first. */
export async function listOpen(
	query: { overdueOnly?: boolean } = {},
	db: Db = getDb(),
	at: Date = new Date(),
): Promise<OpenAmountDue[]> {
	const today = todayAt(at);
	return db
		.select({ amount: projectAmountsDue, projectName: projects.name, clientId: projects.clientId, clientName: clients.name })
		.from(projectAmountsDue)
		.innerJoin(projects, eq(projects.id, projectAmountsDue.projectId))
		.leftJoin(clients, eq(clients.id, projects.clientId))
		.where(and(isNull(projectAmountsDue.deletedAt), isNull(projectAmountsDue.paidOn), isNull(projects.deletedAt)))
		.orderBy(asc(projectAmountsDue.dueOn), asc(projectAmountsDue.id))
		.all()
		.map(({ amount, projectName, clientId, clientName }) => ({
			...toRecord(amount, today),
			projectName,
			clientId,
			clientName,
		}))
		.filter((row) => !query.overdueOnly || row.state === "overdue");
}

/* -------------------------------------------------------------- writing */

export async function create(input: AmountDueInput, db: Db = getDb()): Promise<AmountDue> {
	const project = requireProject(input.projectId, db);
	if (!project.clientId) {
		throw new AmountDueError("This project has no client, so there is nobody who owes anything. Give it a client first.");
	}
	const row = db
		.insert(projectAmountsDue)
		.values({
			projectId: project.id,
			label: cleanLabel(input.label),
			amountCents: checkAmount(input.amountCents),
			currency: input.currency === undefined ? "EUR" : checkCurrency(input.currency),
			dueOn: checkDay(input.dueOn, "due date"),
			paymentLink: cleanLink(input.paymentLink),
		})
		.returning()
		.get();
	return toRecord(row, todayAt(new Date()));
}

function write(id: string, values: Partial<typeof projectAmountsDue.$inferInsert>, db: Db): AmountDue {
	const row = db
		.update(projectAmountsDue)
		.set({ ...values, updatedAt: now() })
		.where(eq(projectAmountsDue.id, id))
		.returning()
		.get();
	return toRecord(row, todayAt(new Date()));
}

export async function update(id: string, patch: AmountDuePatch, db: Db = getDb()): Promise<AmountDue> {
	requireRow(id, db);
	const values: Partial<typeof projectAmountsDue.$inferInsert> = {};
	if (patch.label !== undefined) values.label = cleanLabel(patch.label);
	if (patch.amountCents !== undefined) values.amountCents = checkAmount(patch.amountCents);
	if (patch.currency !== undefined) values.currency = checkCurrency(patch.currency);
	if (patch.dueOn !== undefined) values.dueOn = checkDay(patch.dueOn, "due date");
	if (patch.paymentLink !== undefined) values.paymentLink = cleanLink(patch.paymentLink);
	return write(id, values, db);
}

export async function markPaid(id: string, paidOn?: string | null, db: Db = getDb()): Promise<AmountDue> {
	requireRow(id, db);
	return write(id, { paidOn: paidOn ? checkDay(paidOn, "day it was paid") : todayAt(new Date()) }, db);
}

export async function reopen(id: string, db: Db = getDb()): Promise<AmountDue> {
	requireRow(id, db);
	return write(id, { paidOn: null }, db);
}

export async function remove(id: string, db: Db = getDb()): Promise<AmountDue> {
	requireRow(id, db);
	return write(id, { deletedAt: now() }, db);
}

/* ------------------------------------------------------------- reminding */

function dutchMoney(cents: number, currency: string): string {
	return new Intl.NumberFormat("nl-BE", { style: "currency", currency }).format(cents / 100);
}

function dutchDay(day: string): string {
	return new Intl.DateTimeFormat("nl-BE", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" }).format(
		new Date(`${day}T00:00:00Z`),
	);
}

/** Addressed with "u", and free of any claim about interest, costs or the law. */
function reminderParagraph(tone: PaymentTone, amount: string, label: string | null, due: string): string {
	const what = label ? `${amount} (${label})` : amount;
	switch (tone) {
		case "friendly":
			return `Volgens onze administratie staat er nog een bedrag van ${what} open, met vervaldatum ${due}. Misschien is dit aan uw aandacht ontsnapt. Wilt u het even nakijken en de betaling in orde brengen?`;
		case "firm":
			return `Eerder herinnerden wij u aan het openstaande bedrag van ${what}, met vervaldatum ${due}. Wij hebben uw betaling nog niet ontvangen. Mogen wij u vragen dit bedrag zo snel mogelijk te betalen?`;
		case "final":
			return `Ondanks onze eerdere herinneringen staat het bedrag van ${what}, met vervaldatum ${due}, nog altijd open. Dit is onze laatste herinnering. Gelieve dit bedrag nu te betalen, of neem contact met ons op als er iets in de weg staat.`;
	}
}

/**
 * The name under the message, then the account's signature. A signature that
 * carries the name, or opens with the first name, stands for both, so nobody
 * signs twice.
 */
function closing(name: string, signature: string | null): string {
	const opening = signature?.split("\n")[0]?.trim();
	const named = signature?.includes(name) || opening === name.split(" ")[0];
	const own = name && !named ? `\n${name}` : "";
	const below = signature ? `${own ? "\n\n" : "\n"}${signature}` : "";
	return `Met vriendelijke groeten,${own}${below}`;
}

async function writingAccount(accountId: string | null | undefined, db: Db) {
	const all = await accounts.list(db);
	if (accountId) {
		const chosen = all.find((account) => account.id === accountId);
		if (!chosen) throw new AmountDueError("That mail account does not exist.");
		return chosen;
	}
	const first = all.find((account) => account.smtpHost !== null) ?? all[0];
	if (!first) throw new AmountDueError("Add a mail account first, under Settings, Mail accounts.");
	return first;
}

/**
 * Makes a plain draft asking for one amount and leaves it in Drafts. Nothing is
 * sent here: sending is the composer's button, or `mail.send` with a person's
 * approval. The amount is stamped with when this was last done.
 */
export async function draftReminder(
	id: string,
	options: PaymentReminderOptions & { actor?: "user" | "agent" },
	db: Db = getDb(),
): Promise<MailOutboxMessage> {
	if (!PAYMENT_TONES.includes(options.tone)) {
		throw new AmountDueError(`A tone is one of: ${PAYMENT_TONES.join(", ")}.`);
	}
	const row = requireRow(id, db);
	if (row.paidOn !== null) throw new AmountDueError("This amount is marked paid, so there is nothing to ask for.");
	const project = requireProject(row.projectId, db);
	const client = project.clientId
		? db.select().from(clients).where(and(eq(clients.id, project.clientId), isNull(clients.deletedAt))).get()
		: undefined;
	if (!client) throw new AmountDueError("This project has no client, so there is nobody to write to.");
	const addresses = await clientEmails.listForClient(client.id, db);
	const address = addresses.find((entry) => entry.isPrimary) ?? addresses[0];
	if (!address) {
		throw new AmountDueError(`${client.name} has no email address. Add one on the client first.`);
	}
	const account = await writingAccount(options.accountId, db);
	const name = ownerDisplayName(await settings.getOwner());
	const body = [
		"Beste,",
		reminderParagraph(options.tone, dutchMoney(row.amountCents, row.currency), row.label, dutchDay(row.dueOn)),
		...(row.paymentLink ? [`U kunt betalen via: ${row.paymentLink}`] : []),
		closing(name, account.signature),
	].join("\n\n");
	const draft = await outbox.createDraft(
		{
			accountId: account.id,
			to: [{ name: null, address: address.email }],
			subject: `Herinnering: openstaand bedrag ${project.name}`,
			bodyText: body,
			clientId: client.id,
			projectId: project.id,
			// The signature is already under the name, so nothing adds it again.
			signature: false,
			...(options.actor ? { actor: options.actor } : {}),
		},
		db,
	);
	write(id, { remindedAt: now() }, db);
	return draft;
}
