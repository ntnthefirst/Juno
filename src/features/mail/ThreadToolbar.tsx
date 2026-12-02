import type { MailFilters } from "./mail-filters";
import { MailSearchBar } from "./MailSearchBar";

type ThreadToolbarProps = {
	search: string;
	onSearch: (value: string) => void;
	filters: MailFilters;
	onFilters: (next: MailFilters) => void;
	/** A title in place of search, for a list where searching makes no sense. */
	heading?: string;
};

/**
 * What sits above the list. Search lives in the title bar (`MailSearchBar`
 * puts it there), so it keeps working while conversations are selected:
 * picking three, searching for a fourth and adding it is the normal way to
 * build a selection.
 *
 * Drafts and Outbox give a `heading` instead of search: their list also holds
 * messages that are not threads, and a search across the account would leave
 * the folder.
 */
export function ThreadToolbar({ search, onSearch, filters, onFilters, heading }: ThreadToolbarProps) {
	if (!heading) {
		return <MailSearchBar search={search} onSearch={onSearch} filters={filters} onFilters={onFilters} />;
	}
	return (
		<div className="px-4 pt-5 pb-2">
			<h2 className="min-w-0 text-h3 font-[var(--weight-medium)]">{heading}</h2>
		</div>
	);
}
