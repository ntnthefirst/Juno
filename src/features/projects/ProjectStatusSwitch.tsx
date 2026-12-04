import type { ProjectSummary, ReferenceItem } from "@shared/types";
import { Segmented } from "../../components/Segmented";

type ProjectStatusSwitchProps = {
	projects: ProjectSummary[];
	/** The status id the list is narrowed to, or "" for all. */
	value: string;
	onChange: (statusId: string) => void;
};

/** Past this many statuses in use, the rest are reached from the funnel. */
const MOST = 4;

/**
 * All, then each status a project has, as a segmented control over the list
 * (decision 92). It sets the same filter as the Status field behind the funnel,
 * so the two never disagree; a status chosen there that is not a segment
 * lights none of them.
 */
export function ProjectStatusSwitch({ projects, value, onChange }: ProjectStatusSwitchProps) {
	const seen = new Map<string, ReferenceItem>();
	for (const project of projects) {
		if (project.status && !seen.has(project.status.id)) seen.set(project.status.id, project.status);
	}
	const statuses = [...seen.values()].sort((a, b) => a.sortOrder - b.sortOrder).slice(0, MOST);
	if (statuses.length === 0) return null;
	return (
		<Segmented
			label="Show projects"
			size="compact"
			value={value === "" ? "all" : value}
			onChange={(id) => onChange(id === "all" ? "" : id)}
			options={[{ id: "all", label: "All" }, ...statuses.map((status) => ({ id: status.id, label: status.label }))]}
		/>
	);
}
