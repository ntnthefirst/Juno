import { useCallback, useEffect, useMemo, useState } from "react";
import type { DocumentRecord, Project, ProjectSummary, ProjectsView, TimeEntry } from "@shared/types";
import { usePublishBreadcrumb } from "../../app/breadcrumb-context";
import { blankMenuFor } from "../../lib/blank-menu";
import { openNewRecord, useRecordsChanged } from "../../lib/new-record";
import { BulkBar } from "../../components/BulkBar";
import { EmptyState } from "../../components/EmptyState";
import { ListSearchBar } from "../../components/ListSearchBar";
import { ProjectStatusSwitch } from "./ProjectStatusSwitch";
import { Select } from "../../components/Select";
import { Toast } from "../../components/Toast";
import { useListSelection } from "../../lib/use-list-selection";
import { clearPending, peekPending } from "../../lib/open-entity";
import { messageOf } from "../../lib/errors";
import { useRecentTouch } from "../../lib/use-recent-touch";
import { ScheduleFormPage } from "../calendar/ScheduleFormPage";
import { scheduleFormLabel, type ScheduleForm } from "../calendar/schedule-form";
import { editReminder } from "../reminders/reminder-editor";
import { DocumentTakeover } from "../documents/DocumentTakeover";
import { takeoverLabel, type DocumentTakeoverRequest } from "../documents/takeover";
import { ProjectDetail, type ProjectTab } from "./ProjectDetail";
import { ProjectForm } from "./ProjectForm";
import { ProjectGrid } from "./ProjectGrid";
import { ProjectTable } from "./ProjectTable";
import { TimeEntryFormPage } from "./TimeEntryFormPage";
import { ViewControls } from "./ViewControls";
import { RowsSkeleton } from "../../components/RowsSkeleton";
import { projectRows, projectsView, readProjectRows, readProjectsView, type ProjectRows } from "./project-rows";
import { findShown } from "../../lib/shown";
import { keepSame } from "../../lib/keep-same";

type Load =
	| { status: "loading" }
	| { status: "ready"; rows: ProjectRows }
	| { status: "error"; message: string };

/** Sorting is a view concern, so it happens here rather than in the service. */
function sortRows(rows: ProjectSummary[], sort: ProjectsView["sort"]): ProjectSummary[] {
	const copy = [...rows];
	const byName = (a: ProjectSummary, b: ProjectSummary) =>
		a.name.localeCompare(b.name, "nl-BE", { sensitivity: "base" });

	switch (sort) {
		case "name":
			return copy.sort(byName);
		case "client":
			return copy.sort((a, b) => {
				// Projects with no client collect at the end rather than under an
				// empty heading at the top.
				const left = a.clientName ?? "￿";
				const right = b.clientName ?? "￿";
				return left.localeCompare(right, "nl-BE", { sensitivity: "base" }) || byName(a, b);
			});
		case "recent":
			// Newest first. `updatedAt` is a UTC ISO-8601 string, so it compares
			// as text without being parsed into a Date.
			return copy.sort((a, b) => (a.updatedAt < b.updatedAt ? 1 : a.updatedAt > b.updatedAt ? -1 : 0));
		default:
			// The service already orders by due date and then name, which is what
			// the deadline sort wants, so the common case does no work here.
			return copy;
	}
}

function matches(row: ProjectSummary, needle: string): boolean {
	if (!needle) return true;
	const haystack = [row.name, row.clientName ?? "", row.description ?? "", row.localPath ?? ""]
		.join(" ")
		.toLowerCase();
	return haystack.includes(needle);
}

export function ProjectsScreen() {
	// What the list last read is there on the first frame, and the read below replaces it.
	const [load, setLoad] = useState<Load>(() => {
		const rows = projectRows.read();
		return rows ? { status: "ready", rows } : { status: "loading" };
	});
	const [view, setView] = useState<ProjectsView | null>(() => projectsView.read() ?? null);
	const [term, setTerm] = useState("");
	const [statusFilter, setStatusFilter] = useState<string>("");
	const [selectedId, setSelectedId] = useState<string | null>(() => peekPending("project")?.id ?? null);
	// Seeded from the clicked row so the trail never flashes empty, then kept
	// current by ProjectDetail once the real record has loaded.
	const [selectedName, setSelectedName] = useState<string | null>(() => peekPending("project")?.name ?? null);
	// Taken once it is read: left waiting, it opened again when the screen
	// was brought up afresh from the rail.
	useEffect(() => {
		clearPending();
		return clearPending;
	}, []);
	useRecentTouch("project", selectedId);
	const [detailVersion, setDetailVersion] = useState(0);
	const [editing, setEditing] = useState<Project | null>(null);
	const [scheduleForm, setScheduleForm] = useState<Extract<ScheduleForm, { kind: "event" }> | null>(null);
	// A time entry is a form too: null is closed, an entry of null is a new one.
	const [timeForm, setTimeForm] = useState<{ entry: TimeEntry | null } | null>(null);
	// A request from elsewhere may name the Documents tab and a document to preview there.
	const [tab, setTab] = useState<ProjectTab>(() => (peekPending("project")?.tab === "documents" ? "documents" : "activity"));
	const [openDocumentId, setOpenDocumentId] = useState<string | null>(() => peekPending("project")?.documentId ?? null);
	// Signing, sending or writing a page takes the screen, the same as on a client.
	const [documentPage, setDocumentPage] = useState<DocumentTakeoverRequest | null>(null);
	// A page deleted from its own view, offered back from here.
	const [deletedDocument, setDeletedDocument] = useState<DocumentRecord | null>(null);
	const [deleted, setDeleted] = useState<ProjectSummary | null>(null);
	const [notice, setNotice] = useState<string | null>(null);

	const fetchRows = readProjectRows;

	useEffect(() => {
		let cancelled = false;
		Promise.all([fetchRows(), readProjectsView()])
			.then(([rows, stored]) => {
				if (cancelled) return;
				setView((before) => keepSame(before, stored));
				setLoad((before) => keepSame<Load>(before, { status: "ready", rows }));
			})
			.catch((cause: unknown) => {
				if (!cancelled) setLoad({ status: "error", message: messageOf(cause) });
			});
		return () => {
			cancelled = true;
		};
	}, [fetchRows]);

	const refreshList = useCallback(() => {
		fetchRows()
			.then((rows) => setLoad((before) => keepSame<Load>(before, { status: "ready", rows })))
			.catch((cause: unknown) => setLoad({ status: "error", message: messageOf(cause) }));
	}, [fetchRows]);

	// A new-record window saved something: the list and the open project read again.
	useRecordsChanged(() => {
		refreshList();
		setDetailVersion((version) => version + 1);
	});

	const clearSelection = useCallback(() => {
		setSelectedId(null);
		setSelectedName(null);
		setTab("activity");
	}, []);

	// The view is written through so it survives a restart, and applied
	// optimistically so the layout does not wait on a file write to change.
	function changeView(patch: Partial<ProjectsView>) {
		setView((current) => (current ? { ...current, ...patch } : current));
		void window.juno.settings
			.setProjectsView(patch)
			.then((stored) => {
				projectsView.keep(stored);
				setView(stored);
			})
			.catch((cause: unknown) => setNotice(messageOf(cause)));
	}

	function open(project: ProjectSummary) {
		setTab("activity");
		setSelectedId(project.id);
		setSelectedName(project.name);
		// Coming back to the list finds the row it left from selected.
		list.select(project.id);
	}

	async function remove(project: ProjectSummary) {
		try {
			await window.juno.projects.remove(project.id);
			clearSelection();
			setDeleted(project);
			refreshList();
		} catch (cause: unknown) {
			setNotice(messageOf(cause));
		}
	}

	async function restore() {
		if (!deleted) return;
		const project = deleted;
		setDeleted(null);
		try {
			await window.juno.projects.restore(project.id);
			refreshList();
		} catch (cause: unknown) {
			setLoad({ status: "error", message: messageOf(cause) });
		}
	}

	function saved(project: Project) {
		setEditing(null);
		setSelectedId(project.id);
		setSelectedName(project.name);
		setDetailVersion((version) => version + 1);
		refreshList();
	}

	// Escape backs out of the open record, same as a FormPage, but only when
	// nothing floats above it: a dialog on top handles Escape itself, and
	// without this guard both would fire.
	useEffect(() => {
		if (selectedId === null || editing !== null || scheduleForm !== null || timeForm !== null || documentPage) return;
		function onKey(event: KeyboardEvent) {
			if (event.key !== "Escape" || event.defaultPrevented) return;
			// A side panel or a file preview inside the record closes first. Their
			// own listeners are added after this one, so they cannot stop it.
			if (findShown("[role='dialog'], [data-side-panel], [data-full-preview]")) return;
			clearSelection();
		}
		window.addEventListener("keydown", onKey);
		return () => window.removeEventListener("keydown", onKey);
	}, [selectedId, editing, scheduleForm, timeForm, documentPage, clearSelection]);

	const rows = load.status === "ready" ? load.rows : null;
	const needle = term.trim().toLowerCase();
	const shown = useMemo(() => {
		if (!rows || !view) return [];
		return sortRows(
			rows.projects.filter(
				(row) => matches(row, needle) && (!statusFilter || row.status?.id === statusFilter),
			),
			view.sort,
		);
	}, [rows, view, needle, statusFilter]);
	const shownIds = useMemo(() => shown.map((row) => row.id), [shown]);
	const namesById = useMemo(() => new Map(shown.map((row) => [row.id, row.name])), [shown]);
	// How many cards the grid has across, which is what the up and down arrows go by.
	const [gridColumns, setGridColumns] = useState(1);
	const list = useListSelection({
		ordered: shownIds,
		columns: view?.layout === "grid" ? gridColumns : 1,
		onOpen: (id) => {
			const row = shown.find((other) => other.id === id);
			if (row) open(row);
		},
		onDelete: (ids) => void deleteSelected(ids),
		labelOf: (id) => namesById.get(id) ?? "",
	});
	// A delete is not asked about: it is undone from the toast, or with Ctrl Z.
	const [deletedMany, setDeletedMany] = useState<Project[] | null>(null);

	async function archiveSelected(ids: string[]) {
		try {
			const archived = await window.juno.projects.archiveMany(ids);
			setNotice(archived.length === 1 ? `${archived[0]!.name} archived.` : `${archived.length} projects archived.`);
			list.clear();
			refreshList();
		} catch (cause: unknown) {
			setNotice(messageOf(cause));
		}
	}

	async function deleteSelected(ids: string[]) {
		try {
			const removed = await window.juno.projects.removeMany(ids);
			list.clear();
			setDeleted(null);
			setDeletedMany(removed);
			refreshList();
		} catch (cause: unknown) {
			setNotice(messageOf(cause));
		}
	}

	async function restoreMany() {
		if (!deletedMany) return;
		const ids = deletedMany.map((project) => project.id);
		setDeletedMany(null);
		try {
			await window.juno.projects.restoreMany(ids);
			refreshList();
		} catch (cause: unknown) {
			setNotice(messageOf(cause));
		}
	}

	usePublishBreadcrumb(
		editing !== null
			? [
					{ label: "Projects", onSelect: () => setEditing(null) },
					{ label: "Edit project" },
				]
			: selectedId !== null && documentPage !== null
				? [
						{ label: "Projects", onSelect: clearSelection },
						{ label: selectedName ?? "Project", onSelect: () => setDocumentPage(null) },
						{ label: takeoverLabel(documentPage) },
					]
				: selectedId !== null && timeForm !== null
				? [
						{ label: "Projects", onSelect: clearSelection },
						{ label: selectedName ?? "Project", onSelect: () => setTimeForm(null) },
						{ label: timeForm.entry ? "Edit time entry" : "Add time entry" },
					]
				: selectedId !== null && scheduleForm !== null
				? [
						{ label: "Projects", onSelect: clearSelection },
						{ label: selectedName ?? "Project", onSelect: () => setScheduleForm(null) },
						{ label: scheduleFormLabel(scheduleForm) },
					]
				: selectedId !== null
					? [{ label: "Projects", onSelect: clearSelection }, { label: selectedName ?? "Project" }]
					: [],
	);

	if (editing !== null) {
		return (
			<ProjectForm
				project={editing}
				onClose={() => setEditing(null)}
				onSaved={saved}
			/>
		);
	}

	if (selectedId !== null && documentPage) {
		return (
			<DocumentTakeover
				request={documentPage}
				onTitleChange={(title) =>
					setDocumentPage((current) => (current && current.record.title !== title ? { ...current, record: { ...current.record, title } } : current))
				}
				onClose={(sentence, gone) => {
					setDocumentPage(null);
					setTab("documents");
					setDetailVersion((version) => version + 1);
					if (gone) setDeletedDocument(gone);
					else if (sentence) setNotice(sentence);
				}}
			/>
		);
	}

	if (selectedId !== null && timeForm !== null) {
		return (
			<TimeEntryFormPage
				projectId={selectedId}
				entry={timeForm.entry}
				backLabel="Project"
				onClose={() => setTimeForm(null)}
				onSaved={() => {
					setTimeForm(null);
					setTab("time");
					setDetailVersion((version) => version + 1);
				}}
			/>
		);
	}

	if (selectedId !== null && scheduleForm !== null) {
		return (
			<ScheduleFormPage
				form={scheduleForm}
				backLabel="Project"
				onClose={() => setScheduleForm(null)}
				onSaved={() => {
					setScheduleForm(null);
					setTab("calendar");
					setDetailVersion((version) => version + 1);
				}}
			/>
		);
	}

	if (selectedId !== null) {
		return (
			<>
				<ProjectDetail
					key={selectedId}
					version={detailVersion}
					projectId={selectedId}
					tab={tab}
					onTabChange={setTab}
					onBack={clearSelection}
					onChanged={refreshList}
					onEdit={(project) => setEditing(project)}
					onSchedule={(next) => {
						// A reminder is edited in its popup, over this record; a date takes the page.
						if (next.kind === "reminder") editReminder(next.reminder, () => setDetailVersion((version) => version + 1));
						else setScheduleForm(next);
					}}
					openDocumentId={openDocumentId}
					onOpenedDocument={() => setOpenDocumentId(null)}
					onDocumentTakeover={setDocumentPage}
					onTimeForm={(entry) => setTimeForm({ entry })}
					onNameChange={setSelectedName}
					onDeleted={(project) => {
						clearSelection();
						setDeleted(project);
						refreshList();
					}}
				/>
				{deletedDocument ? (
					<Toast
						message={`${deletedDocument.title} deleted.`}
						actionLabel="Undo"
						onAction={() => {
							const back = deletedDocument;
							setDeletedDocument(null);
							void window.juno.documents
								.restore(back.id)
								.then(() => setDetailVersion((version) => version + 1))
								.catch((cause: unknown) => setNotice(messageOf(cause)));
						}}
						onDismiss={() => setDeletedDocument(null)}
					/>
				) : notice ? (
					<Toast message={notice} onDismiss={() => setNotice(null)} />
				) : null}
			</>
		);
	}

	return (
		<div className="relative flex h-full flex-col">
			<ListSearchBar
				search={term}
				onSearch={setTerm}
				placeholder="Search projects"
				leading={rows ? <ProjectStatusSwitch projects={rows.projects} value={statusFilter} onChange={setStatusFilter} /> : undefined}
				filtersAriaLabel="Project filters"
				filterCount={statusFilter ? 1 : 0}
				onClearFilters={() => setStatusFilter("")}
				filters={
					rows && rows.projects.length > 0 ? (
						<Select
							label="Status"
							value={statusFilter}
							onChange={setStatusFilter}
							placeholder="Any status"
							options={rows.statuses
								.filter((item) => item.hiddenAt === null)
								.map((item) => ({ value: item.id, label: item.label }))}
						/>
					) : undefined
				}
			/>
			{/* Drawn in the title bar, so it takes no room on the page. */}
			{view ? <ViewControls view={view} onChange={changeView} /> : null}

			<div
				{...list.containerProps}
				className="min-h-0 w-full flex-1 overflow-y-auto px-4 pb-16"
				onContextMenu={blankMenuFor("projects")}
			>
				{load.status === "loading" || !view ? (
					<RowsSkeleton rows={8} label="Loading your projects" />
				) : load.status === "error" ? (
					<div className="border-l-2 border-[var(--risk)] pl-4">
						<p className="font-[var(--weight-medium)] text-[var(--risk)]">
							Could not load your projects.
						</p>
						<p data-selectable className="mt-1 text-sm text-[var(--ink-muted)]">
							{load.message}
						</p>
					</div>
				) : load.rows.projects.length === 0 ? (
					<EmptyState
						icon="projects"
						title="No projects yet"
						description="A piece of work with its files, its links, its notes and the command that starts it in one place."
						action={{
							label: "Add project",
							icon: "add",
							onClick: () => openNewRecord("project"),
						}}
					/>
				) : shown.length === 0 ? (
					<EmptyState
						title="Nothing matches that"
						description="Clear the search to see all of your projects."
						secondaryAction={{
							label: "Clear search",
							onClick: () => {
								setTerm("");
								setStatusFilter("");
							},
						}}
					/>
				) : view.layout === "grid" ? (
					<ProjectGrid
						rows={shown}
						size={view.size}
						previews={view.previews}
						list={list}
						onColumns={setGridColumns}
						onOpen={open}
						onRemove={(project) => void remove(project)}
						onArchiveMany={(ids) => void archiveSelected(ids)}
						onDeleteMany={(ids) => void deleteSelected(ids)}
						onFailed={setNotice}
					/>
				) : (
					<ProjectTable
						rows={shown}
						dense={view.layout === "list" || !view.previews}
						list={list}
						onOpen={open}
						onRemove={(project) => void remove(project)}
						onArchiveMany={(ids) => void archiveSelected(ids)}
						onDeleteMany={(ids) => void deleteSelected(ids)}
						onFailed={setNotice}
					/>
				)}
			</div>

			{deleted ? (
				<Toast
					message={`${deleted.name} deleted.`}
					actionLabel="Undo"
					onAction={() => void restore()}
					onDismiss={() => setDeleted(null)}
				/>
			) : null}

			{deletedMany ? (
				<Toast
					message={
						deletedMany.length === 1 ? `${deletedMany[0]!.name} deleted.` : `${deletedMany.length} projects deleted.`
					}
					actionLabel="Undo"
					onAction={() => void restoreMany()}
					onDismiss={() => setDeletedMany(null)}
				/>
			) : null}

			{deleted === null && deletedMany === null && notice ? (
				<Toast message={notice} onDismiss={() => setNotice(null)} />
			) : null}

			<BulkBar
				count={list.count >= 2 ? list.count : 0}
				total={shown.length}
				onClear={list.clear}
				actions={[
					{ id: "archive", icon: "archive", label: "Archive", onSelect: () => void archiveSelected(list.selectedIds) },
					{
						id: "delete",
						icon: "remove",
						label: "Delete",
						keys: "Delete",
						danger: true,
						onSelect: () => void deleteSelected(list.selectedIds),
					},
				]}
			/>
		</div>
	);
}
