/**
 * What a request is limited to, for a grant to be made narrow (decision 96).
 *
 * The rule is the narrowest thing the request itself carries. A mail goes to
 * people, so the limit is the clients those people belong to, and when any
 * recipient belongs to no client, the exact addresses. A filing acts on
 * threads, messages or a folder, so the limit is the mailbox they sit in.
 * Anything else has no limit here, and a request with no limit is approved one
 * at a time, because "everything" is not something one yes should cover.
 *
 * Reads only. It is injected into the grant store at startup because it reads
 * the mail tables, and the store must not import what imports the gate.
 */
import { eq, inArray } from "drizzle-orm";
import type { AgentGrantLimit } from "../../shared/types";
import { getDb, type Db } from "../db";
import { mailAccounts, mailFolders, mailMessages, mailOutbox, mailThreads } from "../db/schema";
import { clientMatches } from "./mail-recipients";

function ids(value: unknown): string[] {
	return Array.isArray(value) ? value.filter((v): v is string => typeof v === "string") : [];
}

function addressesOf(json: string): string[] {
	try {
		const parsed: unknown = JSON.parse(json);
		if (!Array.isArray(parsed)) return [];
		return parsed
			.map((entry) => (entry && typeof entry === "object" ? (entry as { address?: unknown }).address : null))
			.filter((address): address is string => typeof address === "string" && address.trim() !== "")
			.map((address) => address.trim().toLowerCase());
	} catch {
		return [];
	}
}

function limitOfSend(args: Record<string, unknown>, db: Db): AgentGrantLimit | null {
	if (typeof args.id !== "string") return null;
	const draft = db.select().from(mailOutbox).where(eq(mailOutbox.id, args.id)).get();
	if (!draft) return null;
	const addresses = [
		...new Set([...addressesOf(draft.toJson), ...addressesOf(draft.ccJson), ...addressesOf(draft.bccJson)]),
	];
	if (addresses.length === 0) return null;

	const matches = clientMatches(db, addresses);
	const everyoneIsAClient = addresses.every((address) => (matches.get(address) ?? []).length > 0);
	if (!everyoneIsAClient) return { kind: "recipients", addresses };

	const byId = new Map<string, string>();
	for (const list of matches.values()) for (const match of list) byId.set(match.clientId, match.clientName);
	return { kind: "clients", clientIds: [...byId.keys()], names: [...byId.values()] };
}

function limitOfFiling(args: Record<string, unknown>, db: Db): AgentGrantLimit | null {
	const accountIds = new Set<string>();
	const threads = ids(args.thread_ids);
	const messages = ids(args.message_ids);
	if (threads.length > 0) {
		for (const row of db
			.select({ accountId: mailThreads.accountId })
			.from(mailThreads)
			.where(inArray(mailThreads.id, threads))
			.all()) {
			accountIds.add(row.accountId);
		}
		// A thread id that is not here is a call that cannot be narrowed.
		if (accountIds.size === 0) return null;
	}
	if (messages.length > 0) {
		const before = accountIds.size;
		for (const row of db
			.select({ accountId: mailMessages.accountId })
			.from(mailMessages)
			.where(inArray(mailMessages.id, messages))
			.all()) {
			accountIds.add(row.accountId);
		}
		if (accountIds.size === before && before === 0) return null;
	}
	if (typeof args.folder_id === "string") {
		const folder = db.select().from(mailFolders).where(eq(mailFolders.id, args.folder_id)).get();
		if (!folder) return null;
		accountIds.add(folder.accountId);
	}
	if (accountIds.size === 0) return null;

	const rows = db
		.select({ id: mailAccounts.id, label: mailAccounts.label, email: mailAccounts.email })
		.from(mailAccounts)
		.where(inArray(mailAccounts.id, [...accountIds]))
		.all();
	if (rows.length !== accountIds.size) return null;
	return {
		kind: "account",
		accountIds: rows.map((row) => row.id),
		names: rows.map((row) => row.email || row.label),
	};
}

/** The limit a call carries, or null when it carries none that is narrow enough. */
export async function resolveLimit(
	toolName: string,
	args: Record<string, unknown>,
	db: Db = getDb(),
): Promise<AgentGrantLimit | null> {
	if (toolName === "mail.send") return limitOfSend(args, db);
	if (toolName.startsWith("mail.file.")) return limitOfFiling(args, db);
	return null;
}
