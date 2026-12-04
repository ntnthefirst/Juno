import type { ClientSummary } from "@shared/types";
import { CheckList } from "./ColumnFilters";
import { NO_CITY, NO_STATUS, citiesOf, statusesOf, type ClientView } from "./client-view";

type ClientFiltersProps = {
	rows: ClientSummary[];
	view: ClientView;
	onView: (view: ClientView) => void;
};

/**
 * The funnel's popover over the clients list: status and city, the same
 * lists the column headings filter by, in one place.
 */
export function ClientFilters({ rows, view, onView }: ClientFiltersProps) {
	const statusOptions = [...statusesOf(rows).map((status) => ({ value: status.id, label: status.label })), { value: NO_STATUS, label: "No status" }];
	const cityOptions = [...citiesOf(rows).map((city) => ({ value: city, label: city })), { value: NO_CITY, label: "No city" }];
	return (
		<div className="flex flex-col gap-3">
			<section>
				<p className="pb-1 text-overline uppercase text-[var(--ink-muted)]">Status</p>
				<CheckList
					options={statusOptions}
					selected={view.statuses}
					onChange={(statuses) => onView({ ...view, statuses })}
					emptyText="No statuses yet."
				/>
			</section>
			<section>
				<p className="pb-1 text-overline uppercase text-[var(--ink-muted)]">City</p>
				<CheckList
					options={cityOptions}
					selected={view.cities}
					onChange={(cities) => onView({ ...view, cities })}
					emptyText="No cities yet."
				/>
			</section>
		</div>
	);
}
