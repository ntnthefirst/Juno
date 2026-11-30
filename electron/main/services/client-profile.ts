/**
 * A client with everything that hangs off it, read in one call and changed in
 * one call (decision 86).
 *
 * Reading a client's details used to be six calls: the row, then its emails,
 * phones, addresses, links and contacts. Changing three of them was three
 * calls and three approvals. `full` is the one read. `updateDetails` adds and
 * edits across all five kinds in one transaction, and `removeDetails` takes
 * away across all five in one transaction.
 *
 * Adding and removing are two functions on purpose. A removal is a delete, and
 * a delete waits for a person whatever the owner allowed (mcp.md section 4);
 * the gate judges a tool by its name, so the call that removes has to be a
 * tool of its own or every added phone number would wait with it.
 *
 * Each rule about one email or one address still lives in that kind's own
 * service. This file composes them and adds two checks of its own: every row
 * a call names belongs to the client it names, and a call that could not run
 * is refused before it is parked.
 */
import { and, eq, inArray, isNull, sql } from "drizzle-orm";
import type {
	Client,
	ClientAddress,
	ClientDetailChanges,
	ClientDetailKind,
	ClientDetailRemovals,
	ClientEmail,
	ClientLink,
	ClientPhone,
	ClientProfile,
	Contact,
} from "../../shared/types";
import { getDb, type Db } from "../db";
import { clientAddresses, clientEmails, clientLinks, clientPhones, contacts, documents } from "../db/schema";
import type { BulkReview } from "./bulk";
import { insertAddress, listForClient as listAddresses, removeAddress, updateAddress } from "./client-addresses";
import { insertEmail, listForClient as listEmails, removeEmail, updateEmail } from "./client-emails";
import { insertLink, listForClient as listLinks, removeLink, updateLink } from "./client-links";
import { insertPhone, listForClient as listPhones, removePhone, updatePhone } from "./client-phones";
import { requireClient } from "./clients";
import { insertContact, listForClient as listContacts, removeContact, updateContact } from "./contacts";
import { countForClient as countThreads } from "./mail-threads";
import * as projects from "./projects";

/** The most rows one call may add, change or remove. More than this is a mistake, not a task. */
export const MAX_DETAIL_CHANGES = 50;
/** How many of a client's projects the full read names. The count is always the real one. */
export const PROFILE_PROJECTS = 20;

const KINDS: ClientDetailKind[] = ["emails", "phones", "addresses", "links", "contacts"];

const NOUN: Record<ClientDetailKind, string> = {
	emails: "Email",
	phones: "Phone",
	addresses: "Address",
	links: "Link",
	contacts: "Contact",
};

/** What a call may set on a row of each kind. Anything else it carries is left out, not stored. */
const FIELDS: Record<ClientDetailKind, readonly string[]> = {
	emails: ["email", "label", "isPrimary"],
	phones: ["phone", "label", "isPrimary"],
	addresses: ["addressLine1", "addressLine2", "postalCode", "city", "country", "label", "isPrimary"],
	links: ["url", "kind", "label"],
	contacts: ["name", "role", "email", "phone", "notes", "isPrimary"],
};

const FIELD_WORDS: Record<string, string> = {
	email: "email",
	phone: "phone",
	label: "label",
	addressLine1: "street",
	addressLine2: "second line",
	postalCode: "postal code",
	city: "city",
	country: "country",
	url: "address",
	kind: "kind",
	name: "name",
	role: "role",
	notes: "notes",
};

type AnyRow = ClientEmail | ClientPhone | ClientAddress | ClientLink | Contact;

function picked(kind: ClientDetailKind, entry: unknown): Record<string, unknown> {
	if (typeof entry !== "object" || entry === null) throw new Error("Each entry is an object with the fields to set.");
	const out: Record<string, unknown> = {};
	for (const field of FIELDS[kind]) {
		if (field in entry) out[field] = (entry as Record<string, unknown>)[field];
	}
	return out;
}

function listOf(value: unknown, what: string): unknown[] {
	if (value === undefined || value === null) return [];
	if (!Array.isArray(value)) throw new Error(`Pass ${what} as a list.`);
	return value;
}

/** The live rows of one kind with these ids, whichever client they belong to. */
function rowsOf(kind: ClientDetailKind, ids: string[], db: Db): AnyRow[] {
	if (ids.length === 0) return [];
	switch (kind) {
		case "emails":
			return db.select().from(clientEmails).where(and(inArray(clientEmails.id, ids), isNull(clientEmails.deletedAt))).all();
		case "phones":
			return db.select().from(clientPhones).where(and(inArray(clientPhones.id, ids), isNull(clientPhones.deletedAt))).all();
		case "addresses":
			return db
				.select()
				.from(clientAddresses)
				.where(and(inArray(clientAddresses.id, ids), isNull(clientAddresses.deletedAt)))
				.all();
		case "links":
			return db.select().from(clientLinks).where(and(inArray(clientLinks.id, ids), isNull(clientLinks.deletedAt))).all();
		case "contacts":
			return db.select().from(contacts).where(and(inArray(contacts.id, ids), isNull(contacts.deletedAt))).all();
	}
}

/**
 * The rows a call names, in the order given. One that does not exist, was
 * deleted, or belongs to another client refuses the whole call, with the same
 * sentence for all three, so a caller learns nothing about another client's rows.
 */
function ownRows(kind: ClientDetailKind, ids: string[], clientId: string, db: Db): AnyRow[] {
	const byId = new Map(rowsOf(kind, ids, db).map((row) => [row.id, row]));
	return ids.map((id) => {
		const row = byId.get(id);
		if (!row || row.clientId !== clientId) {
			throw new Error(
				`No ${NOUN[kind].toLowerCase()} with id "${id}" on this client. Nothing was changed. Read the client again with clients.get_full.`,
			);
		}
		return row;
	});
}

/** A row as a person names it: "Email info@hyge.be (Facturatie), primary". */
function say(kind: ClientDetailKind, row: Record<string, unknown>): string {
	const text = (key: string) => (typeof row[key] === "string" ? (row[key] as string).trim() : "");
	let main: string;
	let aside: string;
	switch (kind) {
		case "emails":
			main = text("email");
			aside = text("label");
			break;
		case "phones":
			main = text("phone");
			aside = text("label");
			break;
		case "addresses":
			main = [text("addressLine1"), [text("postalCode"), text("city")].filter(Boolean).join(" ")].filter(Boolean).join(", ");
			aside = text("label");
			break;
		case "links":
			main = text("url");
			aside = text("label");
			break;
		case "contacts":
			main = text("name");
			aside = text("role");
			break;
	}
	return `${NOUN[kind]} ${main || "(empty)"}${aside ? ` (${aside})` : ""}${row.isPrimary === true ? ", primary" : ""}`;
}

/** What an edit changes, in words: `label to "Kantoor", made primary`. */
function sayPatch(patch: Record<string, unknown>): string {
	const parts: string[] = [];
	for (const [field, value] of Object.entries(patch)) {
		if (field === "isPrimary") {
			if (value === true) parts.push("made primary");
			else if (value === false) parts.push("no longer primary");
			continue;
		}
		const word = FIELD_WORDS[field] ?? field;
		parts.push(value === null || value === "" ? `${word} cleared` : `${word} to "${String(value)}"`);
	}
	return parts.join(", ");
}

/* --------------------------------------------------------------- reading */

/**
 * A client with its emails, phones, addresses, links and contacts, how many
 * documents and conversations it has, and its projects by name, open ones
 * first. `briefing.client` says what is open and due; this says who they are.
 */
export async function full(clientId: string, db: Db = getDb()): Promise<ClientProfile | null> {
	if (typeof clientId !== "string" || clientId.trim() === "") throw new Error("Name the client with its id.");
	let client: Client;
	try {
		client = requireClient(clientId, db);
	} catch {
		return null;
	}
	const all = await projects.list({ clientId }, db);
	const isOpen = (key: string | undefined) => key !== "delivered" && key !== "archived";
	const open = all.filter((project) => isOpen(project.status?.key));
	const ordered = [...open, ...all.filter((project) => !isOpen(project.status?.key))];
	const documentCount =
		db
			.select({ n: sql<number>`count(*)` })
			.from(documents)
			.where(and(eq(documents.clientId, clientId), isNull(documents.deletedAt)))
			.get()?.n ?? 0;
	return {
		client,
		emails: await listEmails(clientId, db),
		phones: await listPhones(clientId, db),
		addresses: await listAddresses(clientId, db),
		links: await listLinks(clientId, db),
		contacts: await listContacts(clientId, db),
		projects: {
			total: all.length,
			open: open.length,
			items: ordered.slice(0, PROFILE_PROJECTS).map((project) => ({
				id: project.id,
				name: project.name,
				status: project.status?.label ?? null,
				dueOn: project.dueOn,
				open: isOpen(project.status?.key),
			})),
		},
		counts: { documents: Number(documentCount), threads: await countThreads(clientId, db) },
	};
}

async function requireFull(clientId: string, db: Db): Promise<ClientProfile> {
	const profile = await full(clientId, db);
	if (!profile) throw new Error(`No client with id "${clientId}". It does not exist or it was deleted.`);
	return profile;
}

/* -------------------------------------------------------------- changing */

type Line = { text: string };

function refuseTwoPrimaries(entries: Record<string, unknown>[], kind: ClientDetailKind): void {
	const primaries = entries.filter((entry) => entry.isPrimary === true).length;
	if (primaries > 1) {
		throw new Error(`Only one of the ${kind} in a call can be made primary, but ${primaries} are. Mark one.`);
	}
}

/**
 * Applies the adds and the edits, in that order within each kind, and returns
 * what it did as lines a person can read. Runs inside the caller's transaction.
 */
function applyChanges(input: ClientDetailChanges, tx: Db): { added: Line[]; changed: Line[] } {
	const client = requireClient(input.clientId, tx);
	const added: Line[] = [];
	const changed: Line[] = [];
	let count = 0;

	for (const kind of KINDS) {
		const adds = listOf(input.add?.[kind], `add.${kind}`).map((entry) => picked(kind, entry));
		const edits = listOf(input.update?.[kind], `update.${kind}`).map((entry) => {
			const id = typeof entry === "object" && entry !== null ? (entry as { id?: unknown }).id : undefined;
			if (typeof id !== "string" || id.trim() === "") throw new Error(`Each entry of update.${kind} names its row with id.`);
			return { id, patch: picked(kind, entry) };
		});
		count += adds.length + edits.length;
		if (count > MAX_DETAIL_CHANGES) throw new Error(`At most ${MAX_DETAIL_CHANGES} changes at a time. Split the call.`);
		refuseTwoPrimaries([...adds, ...edits.map((edit) => edit.patch)], kind);

		adds.forEach((entry, index) => {
			try {
				const values = { ...entry, clientId: client.id };
				const row =
					kind === "emails"
						? insertEmail(values as Parameters<typeof insertEmail>[0], tx)
						: kind === "phones"
							? insertPhone(values as Parameters<typeof insertPhone>[0], tx)
							: kind === "addresses"
								? insertAddress(values as Parameters<typeof insertAddress>[0], tx)
								: kind === "links"
									? insertLink(values as Parameters<typeof insertLink>[0], tx)
									: insertContact(values as Parameters<typeof insertContact>[0], tx);
				added.push({ text: say(kind, row as unknown as Record<string, unknown>) });
			} catch (cause) {
				throw new Error(`add.${kind}[${index}]: ${cause instanceof Error ? cause.message : String(cause)}`);
			}
		});

		const before = ownRows(kind, edits.map((edit) => edit.id), client.id, tx);
		edits.forEach(({ id, patch }, index) => {
			if (Object.keys(patch).length === 0) {
				throw new Error(`update.${kind}[${index}] changes nothing. Give at least one field beside id.`);
			}
			try {
				if (kind === "emails") updateEmail(id, patch, tx);
				else if (kind === "phones") updatePhone(id, patch, tx);
				else if (kind === "addresses") updateAddress(id, patch, tx);
				else if (kind === "links") updateLink(id, patch, tx);
				else updateContact(id, patch, tx);
			} catch (cause) {
				throw new Error(`update.${kind}[${index}]: ${cause instanceof Error ? cause.message : String(cause)}`);
			}
			changed.push({ text: `${say(kind, before[index] as unknown as Record<string, unknown>)}: ${sayPatch(patch)}` });
		});
	}

	if (count === 0) throw new Error("Nothing to change. Give at least one entry to add or to update.");
	return { added, changed };
}

const ROLLBACK = Symbol("rollback");

/** Runs a change and undoes it, so what it would do and whether it can are known without doing it. */
function rehearse<T>(db: Db, work: (tx: Db) => T): T {
	let result: T | undefined;
	try {
		db.transaction((tx) => {
			result = work(tx);
			throw ROLLBACK;
		});
	} catch (cause) {
		if (cause !== ROLLBACK) throw cause;
	}
	return result as T;
}

function plural(n: number, one: string, many: string): string {
	return `${n} ${n === 1 ? one : many}`;
}

/**
 * Adds and edits a client's emails, phones, addresses, links and contacts in
 * one transaction: all of it is saved or none of it. Removing is
 * `removeDetails`.
 */
export async function updateDetails(input: ClientDetailChanges, db: Db = getDb()): Promise<ClientProfile> {
	db.transaction((tx) => applyChanges(input, tx));
	return requireFull(input.clientId, db);
}

/**
 * What a person reads before an agent's change runs: every row it adds and
 * every row it edits, in words. The change is rehearsed and rolled back, so a
 * call that could not run is refused here instead of being parked.
 */
export function reviewUpdate(input: ClientDetailChanges, db: Db = getDb()): BulkReview {
	const client = requireClient(input.clientId, db);
	const { added, changed } = rehearse(db, (tx) => applyChanges(input, tx));
	const parts = [`Change the details of ${client.name}. Everything below is saved together, or none of it.`];
	if (added.length > 0) parts.push(`Add:\n${added.map((line) => `- ${line.text}`).join("\n")}`);
	if (changed.length > 0) parts.push(`Change:\n${changed.map((line) => `- ${line.text}`).join("\n")}`);
	return {
		summary: `Change ${plural(added.length + changed.length, "detail", "details")} of ${client.name}`,
		preview: parts.join("\n\n"),
	};
}

const REMOVAL_KEYS: Record<ClientDetailKind, keyof ClientDetailRemovals> = {
	emails: "emailIds",
	phones: "phoneIds",
	addresses: "addressIds",
	links: "linkIds",
	contacts: "contactIds",
};

function applyRemovals(input: ClientDetailRemovals, tx: Db): Line[] {
	const client = requireClient(input.clientId, tx);
	const removed: Line[] = [];
	for (const kind of KINDS) {
		const ids = listOf(input[REMOVAL_KEYS[kind]], REMOVAL_KEYS[kind]).map((id) => {
			if (typeof id !== "string" || id.trim() === "") throw new Error(`Every entry of ${REMOVAL_KEYS[kind]} is a text id.`);
			return id;
		});
		const unique = [...new Set(ids)];
		const rows = ownRows(kind, unique, client.id, tx);
		if (removed.length + rows.length > MAX_DETAIL_CHANGES) {
			throw new Error(`At most ${MAX_DETAIL_CHANGES} removals at a time. Split the call.`);
		}
		for (const row of rows) {
			if (kind === "emails") removeEmail(row.id, tx);
			else if (kind === "phones") removePhone(row.id, tx);
			else if (kind === "addresses") removeAddress(row.id, tx);
			else if (kind === "links") removeLink(row.id, tx);
			else removeContact(row.id, tx);
			removed.push({ text: say(kind, row as unknown as Record<string, unknown>) });
		}
	}
	if (removed.length === 0) throw new Error("Nothing to remove. Give at least one id.");
	return removed;
}

/**
 * Removes emails, phones, addresses, links and contacts of one client in one
 * transaction. Each is a soft delete, restored with its kind's own restore.
 */
export async function removeDetails(input: ClientDetailRemovals, db: Db = getDb()): Promise<ClientProfile> {
	db.transaction((tx) => applyRemovals(input, tx));
	return requireFull(input.clientId, db);
}

/** What a person reads before an agent's removal runs: every row by what it says. */
export function reviewRemoval(input: ClientDetailRemovals, db: Db = getDb()): BulkReview {
	const client = requireClient(input.clientId, db);
	const removed = rehearse(db, (tx) => applyRemovals(input, tx));
	return {
		summary: `Remove ${plural(removed.length, "detail", "details")} of ${client.name}`,
		preview: [
			`Remove ${removed.length === 1 ? "this detail" : `these ${removed.length} details`} from ${client.name}. Each can be restored afterwards.`,
			removed.map((line) => `- ${line.text}`).join("\n"),
		].join("\n\n"),
	};
}
