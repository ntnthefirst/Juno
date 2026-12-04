import type { ClientSummary } from "@shared/types";
import { Segmented } from "../../components/Segmented";
import { statusesOf, type ClientView } from "./client-view";

type StatusSwitchProps = {
	rows: ClientSummary[];
	view: ClientView;
	onView: (view: ClientView) => void;
};

/** Past this many statuses in use, the rest are reached from the funnel. */
const MOST = 4;

/**
 * All, then each status a client has, as a segmented control over the list
 * (decision 92). It sets the same status filter the column heading does, so
 * the two never disagree; a filter of several statuses shows no segment lit.
 */
export function StatusSwitch({ rows, view, onView }: StatusSwitchProps) {
	const statuses = statusesOf(rows).slice(0, MOST);
	if (statuses.length === 0) return null;
	const value = view.statuses.length === 0 ? "all" : view.statuses.length === 1 ? view.statuses[0]! : "";
	return (
		<Segmented
			label="Show clients"
			size="compact"
			value={value}
			onChange={(id) => onView({ ...view, statuses: id === "all" ? [] : [id] })}
			options={[{ id: "all", label: "All" }, ...statuses.map((status) => ({ id: status.id, label: status.label }))]}
		/>
	);
}
