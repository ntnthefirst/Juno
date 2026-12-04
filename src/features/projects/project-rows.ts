import type { ProjectSummary, ProjectsView, ReferenceItem } from "@shared/types";
import { warmSlot } from "../../lib/warm";

export type ProjectRows = { projects: ProjectSummary[]; statuses: ReferenceItem[] };

/** The projects and how the list is laid out, as last read: what the screen starts from. */
export const projectRows = warmSlot<ProjectRows>("projects");
export const projectsView = warmSlot<ProjectsView>("projects.view");

export async function readProjectRows(): Promise<ProjectRows> {
	const [projects, statusSet] = await Promise.all([
		window.juno.projects.list(),
		window.juno.reference.getSet("project_status"),
	]);
	const rows = { projects, statuses: statusSet ? statusSet.items : [] };
	projectRows.keep(rows);
	return rows;
}

export async function readProjectsView(): Promise<ProjectsView> {
	const view = await window.juno.settings.getProjectsView();
	projectsView.keep(view);
	return view;
}
