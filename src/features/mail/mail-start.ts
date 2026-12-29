import type { MailAccount, MailFolder, MailThreadIdsQuery, MailThreadSummary } from "@shared/types";
import { warmSlot } from "../../lib/warm";
import type { NavSelection } from "./FolderNav";
import { NO_FILTERS, activeFilterCount, type MailFilters } from "./mail-filters";

/**
 * Rows per page, and the ceiling the service will answer with.
 *
 * Asking for a bigger page rather than keeping a cursor is deliberate here: a
 * filing action refreshes the list, and a cursor would collapse it back to the
 * first page every time somebody archived something halfway down.
 */
export const PAGE = 100;

/** The accounts with what the folder list draws for each. */
export type MailAccounts = {
	list: MailAccount[];
	byAccount: Record<string, MailFolder[]>;
	drafts: Record<string, number>;
	outgoing: Record<string, number>;
};

/** The folder Mail opens on, with its first page of conversations. */
export type MailHome = { selection: NavSelection; threads: MailThreadSummary[] };

/** What Mail last read for its folder list and for the folder it opens on: what the screen starts from. */
export const mailAccounts = warmSlot<MailAccounts>("mail.accounts");
export const mailHome = warmSlot<MailHome>("mail.home");

/**
 * The accounts, each with its folders and its counts. Every account is asked
 * at once: one after another, six accounts were eighteen round trips before
 * the folder list could draw and the first conversation could be asked for.
 */
export async function readMailAccounts(): Promise<MailAccounts> {
	const list = await window.juno.mail.accounts.list();
	const each = await Promise.all(
		list.map(async (account) => {
			const [folders, drafts, waiting] = await Promise.all([
				window.juno.mail.folders.list(account.id),
				window.juno.mail.threads.countDrafts(account.id),
				window.juno.mail.outbox.counts(account.id),
			]);
			return { id: account.id, folders, drafts, outgoing: waiting.pending + waiting.queued + waiting.failed };
		}),
	);
	const accounts: MailAccounts = { list, byAccount: {}, drafts: {}, outgoing: {} };
	for (const entry of each) {
		accounts.byAccount[entry.id] = entry.folders;
		accounts.drafts[entry.id] = entry.drafts;
		accounts.outgoing[entry.id] = entry.outgoing;
	}
	mailAccounts.keep(accounts);
	return accounts;
}

/**
 * Where Mail opens: the inbox of the first account, by id, so the list is a
 * folder and not everything that has ever been synced. Null with no account.
 */
export function homeSelection(list: MailAccount[], byAccount: Record<string, MailFolder[]>): NavSelection | null {
	const first = list[0];
	if (!first) return null;
	const inbox = byAccount[first.id]?.find((folder) => folder.specialUse === "inbox");
	return inbox ? { accountId: first.id, folderId: inbox.id, view: "inbox" } : { accountId: null, folderId: null, view: "inbox" };
}

export function sameSelection(a: NavSelection | null, b: NavSelection | null): boolean {
	return a !== null && b !== null && a.accountId === b.accountId && a.folderId === b.folderId && a.view === b.view;
}

/** Whether the list is the one Mail opens on: that folder, its first page, nothing typed and nothing narrowed. */
export function isHomeList(selection: NavSelection | null, home: NavSelection | null, term: string, filters: MailFilters, limit: number): boolean {
	return sameSelection(selection, home) && term === "" && activeFilterCount(filters) === 0 && limit === PAGE;
}

/** What the list is asking for, without paging. Null where there are no conversations to ask for. */
export function threadQuery(selection: NavSelection | null, term: string, filters: MailFilters): MailThreadIdsQuery | null {
	if (!selection || selection.view === "outbox") return null;
	// What is put away is one list across the folders, with nothing to search or narrow.
	if (selection.view === "snoozed") return { snoozed: true, ...(selection.accountId ? { accountId: selection.accountId } : {}) };
	const active = selection.view === "drafts" ? NO_FILTERS : filters;
	return {
		...(selection.accountId ? { accountId: selection.accountId } : {}),
		// A search stays in the folder it was typed in. Dropping the folder
		// showed the same conversation under Inbox, Sent and Trash alike, and
		// made it look as if a deleted message was still in all three.
		...(term ? { search: term } : {}),
		...(selection.folderId ? { folderId: selection.folderId } : { folderSpecialUse: selection.view }),
		unreadOnly: active.unreadOnly,
		flaggedOnly: active.flaggedOnly,
		withAttachments: active.withAttachments,
		...(active.fromAddress.trim() ? { fromAddress: active.fromAddress.trim() } : {}),
		...(active.since ? { since: active.since } : {}),
		...(active.until ? { until: active.until } : {}),
	};
}

/** Reads what Mail opens on, ahead of the screen. */
export async function readMailHome(): Promise<void> {
	const accounts = await readMailAccounts();
	const selection = homeSelection(accounts.list, accounts.byAccount);
	const query = threadQuery(selection, "", NO_FILTERS);
	if (!selection || !query) return;
	const threads = await window.juno.mail.threads.list({ ...query, limit: PAGE });
	mailHome.keep({ selection, threads });
}
