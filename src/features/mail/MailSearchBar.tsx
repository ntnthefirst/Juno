import { Field } from "../../components/Field";
import { FilterToggle, ListSearchBar } from "../../components/ListSearchBar";
import { Segmented } from "../../components/Segmented";
import { activeFilterCount, NO_FILTERS, type MailFilters } from "./mail-filters";

type Show = "all" | "unread" | "flagged";

const SHOW_OPTIONS: { id: Show; label: string }[] = [
	{ id: "all", label: "All" },
	{ id: "unread", label: "Unread" },
	{ id: "flagged", label: "Flagged" },
];

type MailSearchBarProps = {
	search: string;
	onSearch: (value: string) => void;
	filters: MailFilters;
	onFilters: (next: MailFilters) => void;
};

/**
 * Mail's own filters, slotted into the shared search bar shape
 * (`ListSearchBar.tsx`). It used to draw the search box and the popover
 * itself; every list screen with a search and a funnel needed the same
 * plumbing, so that part moved out and this is what is left.
 *
 * All, Unread and Flagged sit in the bar as a switch, because they are what a
 * mailbox is narrowed by most. Attachment, the address and the dates are
 * behind the funnel, and its count is of those alone.
 */
export function MailSearchBar({ search, onSearch, filters, onFilters }: MailSearchBarProps) {
	const count = activeFilterCount({ ...filters, unreadOnly: false, flaggedOnly: false });
	const show: Show = filters.unreadOnly ? "unread" : filters.flaggedOnly ? "flagged" : "all";

	return (
		<ListSearchBar
			search={search}
			onSearch={onSearch}
			placeholder="Search mail"
			filtersAriaLabel="Mail filters"
			filterCount={count}
			onClearFilters={() => onFilters({ ...NO_FILTERS, unreadOnly: filters.unreadOnly, flaggedOnly: filters.flaggedOnly })}
			leading={
				<Segmented
					label="Show"
					size="compact"
					options={SHOW_OPTIONS}
					value={show}
					onChange={(next) => onFilters({ ...filters, unreadOnly: next === "unread", flaggedOnly: next === "flagged" })}
				/>
			}
			filters={
				<>
					<div className="flex flex-wrap gap-1">
						<FilterToggle
							label="Attachment"
							icon="attachment"
							on={filters.withAttachments}
							onClick={() => onFilters({ ...filters, withAttachments: !filters.withAttachments })}
						/>
					</div>
					<div className="mt-3">
						<Field
							label="Address"
							value={filters.fromAddress}
							onChange={(value) => onFilters({ ...filters, fromAddress: value })}
							type="email"
							placeholder="laura@obet.be"
							help="Anyone on the thread, sender or recipient."
						/>
					</div>
					<div className="mt-3 grid grid-cols-2 gap-2">
						<Field
							label="From date"
							type="date"
							tabular
							value={filters.since}
							onChange={(value) => onFilters({ ...filters, since: value })}
						/>
						<Field
							label="To date"
							type="date"
							tabular
							value={filters.until}
							onChange={(value) => onFilters({ ...filters, until: value })}
						/>
					</div>
				</>
			}
		/>
	);
}
