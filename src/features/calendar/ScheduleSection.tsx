import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Button } from "../../components/Button";
import { IconButton } from "../../components/IconButton";
import { ContextMenu } from "../../components/Menu";
import { RecordLink } from "../../components/RecordLink";
import { Toast } from "../../components/Toast";
import { messageOf } from "../../lib/errors";
import { openNewRecord, useRecordsChanged } from "../../lib/new-record";
import { requestOpen } from "../../lib/open-entity";
import { addDays, formatDate, formatTime, todayIso } from "./dates";
import { scheduleRows, type ScheduleRow } from "./schedule-rows";
import type { ScheduleForm } from "./schedule-form";
import { RowsSkeleton } from "../../components/RowsSkeleton";

type ScheduleSectionProps = {
	/** One of these. A project's list is its own; a client's list is everything under it. */
	clientId?: string;
	projectId?: string;
	/** Shown beside each row on a client, where the project is the useful part. */
	showProject?: boolean;
	/** Hands a form up to the screen, which draws it as a page. */
	onOpenForm: (form: ScheduleForm) => void;
};

type Load =
	| { status: "loading" }
	| { status: "ready"; rows: ScheduleRow[] }
	| { status: "error"; message: string };

type Undo = { message: string; run: () => Promise<unknown> };

const SHOWN = 8;
/** Far enough back to catch a reminder that is overdue, short of the 400 days a range allows. */
const LOOK_BACK_DAYS = 60;
const LOOK_AHEAD_DAYS = 330;

/**
 * The dates and reminders that belong to a client or a project, with the
 * actions the calendar has: add, edit, mark done and delete. It is the same
 * data the calendar shows, filtered by the id, so something made here appears
 * there and the other way round.
 */
export function ScheduleSection({ clientId, projectId, showProject = false, onOpenForm }: ScheduleSectionProps) {
	const [load, setLoad] = useState<Load>({ status: "loading" });
	const [version, setVersion] = useState(0);
	const [all, setAll] = useState(false);
	const [undo, setUndo] = useState<Undo | null>(null);
	const [notice, setNotice] = useState<string | null>(null);
	const addButton = useRef<HTMLButtonElement>(null);
	const [addAt, setAddAt] = useState<{ x: number; y: number } | null>(null);

	const refresh = useCallback(() => setVersion((v) => v + 1), []);

	useEffect(() => {
		let cancelled = false;
		const today = todayIso();
		window.juno.calendar
			.list({
				from: addDays(today, -LOOK_BACK_DAYS),
				to: addDays(today, LOOK_AHEAD_DAYS),
				includeReminders: true,
				...(projectId ? { projectId } : clientId ? { clientId } : {}),
			})
			.then((items) => {
				if (!cancelled) setLoad({ status: "ready", rows: scheduleRows(items, today) });
			})
			.catch((cause: unknown) => {
				if (!cancelled) setLoad({ status: "error", message: messageOf(cause) });
			});
		return () => {
			cancelled = true;
		};
	}, [clientId, projectId, version]);

	useRecordsChanged(refresh);

	async function run(work: () => Promise<unknown>, done?: string) {
		try {
			await work();
			if (done) setNotice(done);
			refresh();
		} catch (cause: unknown) {
			setNotice(messageOf(cause));
		}
	}

	function owner() {
		return { ...(clientId ? { clientId } : {}), ...(projectId ? { projectId } : {}) };
	}

	function addEvent() {
		openNewRecord("event", owner());
	}

	function addReminder() {
		openNewRecord("reminder", owner());
	}

	async function edit(row: ScheduleRow) {
		try {
			if (row.kind === "event") {
				const event = await window.juno.calendar.get(row.item.eventId);
				if (!event) throw new Error("That event no longer exists.");
				onOpenForm({ kind: "event", event });
			} else {
				const reminder = await window.juno.reminders.get(row.item.reminderId);
				if (!reminder) throw new Error("That reminder no longer exists.");
				onOpenForm({ kind: "reminder", reminder });
			}
		} catch (cause: unknown) {
			setNotice(messageOf(cause));
			refresh();
		}
	}

	function remove(row: ScheduleRow) {
		void run(async () => {
			if (row.kind === "event") {
				const removed = await window.juno.calendar.remove(row.item.eventId, { scope: "all" });
				setUndo({ message: `${row.item.title} deleted.`, run: () => window.juno.calendar.restore(removed.id) });
			} else {
				await window.juno.reminders.remove(row.item.reminderId);
				setUndo({
					message: `${row.item.title} deleted.`,
					run: () => window.juno.reminders.restore(row.item.reminderId),
				});
			}
		});
	}

	function complete(row: ScheduleRow) {
		if (row.kind !== "reminder") return;
		void run(async () => {
			const done = await window.juno.reminders.complete(row.item.reminderId, null, row.item.dueOn);
			setNotice(
				done.completedAt
					? `${row.item.title} done.`
					: `${row.item.title} done. Next one is due ${formatDate(done.dueOn)}.`,
			);
		});
	}

	async function restore() {
		if (!undo) return;
		const { run: undoIt } = undo;
		setUndo(null);
		await run(undoIt);
	}

	const dismissUndo = useCallback(() => setUndo(null), []);
	const dismissNotice = useCallback(() => setNotice(null), []);

	const rows = useMemo(() => (load.status === "ready" ? load.rows : []), [load]);
	const shown = useMemo(() => (all ? rows : rows.slice(0, SHOWN)), [all, rows]);

	function openAddMenu() {
		const box = addButton.current?.getBoundingClientRect();
		// Hung from its right edge, since the link sits at the right of a narrow column.
		if (box) setAddAt({ x: box.right, y: box.bottom + 4 });
	}

	return (
		<section>
			<div className="mb-2 flex items-center justify-between gap-4">
				<h2 className="text-h3 whitespace-nowrap">Dates and reminders</h2>
				{/* One Add, as the client frame (170:12408) draws it, so the heading
				    keeps its line in the 420px column. The menu says which. */}
				<button
					ref={addButton}
					type="button"
					aria-haspopup="menu"
					aria-expanded={addAt !== null}
					onClick={openAddMenu}
					className="rounded-[var(--radius-sm)] text-base text-[var(--accent)] transition-colors duration-[var(--duration-fast)] ease-[var(--ease)] hover:text-[var(--accent-hover)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus"
				>
					Add
				</button>
			</div>
			{addAt ? (
				<ContextMenu
					at={addAt}
					ariaLabel="Add"
					anchor="top-right"
					onClose={() => setAddAt(null)}
					items={[
						{ id: "date", label: "Add date", icon: "calendar", onSelect: addEvent },
						{ id: "reminder", label: "Add reminder", icon: "reminders", onSelect: addReminder },
					]}
				/>
			) : null}

			{load.status === "error" ? (
				<p className="border-l-2 border-[var(--risk)] pl-3 text-sm text-[var(--risk)]">
					{load.message}
				</p>
			) : load.status === "loading" ? (
				<RowsSkeleton rows={3} />
			) : rows.length === 0 ? (
				<p className="text-sm text-[var(--ink-muted)]">
					Nothing planned. Add a date for a meeting or a delivery, or a reminder for something to do.
				</p>
			) : (
				<ul className="flex flex-col">
					{shown.map((row) => (
						<ScheduleRowItem
							key={row.key}
							row={row}
							showProject={showProject}
							onEdit={() => void edit(row)}
							onRemove={() => remove(row)}
							onComplete={() => complete(row)}
						/>
					))}
				</ul>
			)}

			{rows.length > SHOWN ? (
				<div className="mt-2">
					<Button size="dense" onClick={() => setAll((v) => !v)}>
						{all ? "Show fewer" : `Show all ${rows.length}`}
					</Button>
				</div>
			) : null}

			{undo ? (
				<Toast message={undo.message} actionLabel="Undo" onAction={() => void restore()} onDismiss={dismissUndo} />
			) : null}
			{undo === null && notice ? <Toast message={notice} onDismiss={dismissNotice} /> : null}
		</section>
	);
}

type ScheduleRowItemProps = {
	row: ScheduleRow;
	showProject: boolean;
	onEdit: () => void;
	onRemove: () => void;
	onComplete: () => void;
};

function repeatLabel(row: ScheduleRow): string | null {
	if (row.kind === "event") return row.item.isRecurring ? row.item.recurrenceLabel : null;
	return row.item.recurrenceLabel !== "Once" ? row.item.recurrenceLabel : null;
}

function ScheduleRowItem({ row, showProject, onEdit, onRemove, onComplete }: ScheduleRowItemProps) {
	const { item } = row;
	const overdue = row.kind === "reminder" && row.item.bucket === "overdue";
	const when =
		row.kind === "event" && !row.item.allDay
			? `${formatDate(row.date)} ${formatTime(row.item.startUtc)}`
			: formatDate(row.date);
	const project = showProject && item.projectId && item.projectName ? { id: item.projectId, name: item.projectName } : null;
	const detail = [repeatLabel(row), row.kind === "event" ? row.item.location : null].filter(Boolean).join(" / ");

	return (
		<li
			className="group relative flex items-center gap-3 border-b border-[var(--line)] px-2 transition-colors duration-[var(--duration-fast)] ease-[var(--ease)] hover:bg-[var(--accent-soft)] focus-within:bg-[var(--accent-soft)]"
			style={{ height: "var(--row-height)" }}
		>
			<span
				aria-hidden
				className={`h-2 w-2 flex-none rounded-[var(--radius-full)] ${
					row.kind === "event" ? "bg-[var(--accent)]" : overdue ? "bg-[var(--risk)]" : "bg-[var(--warn)]"
				}`}
			/>
			<span className="flex min-w-0 flex-1 items-baseline gap-2 text-dense">
				{/* The title opens the same form page as the pencil. */}
				<button
					type="button"
					onClick={onEdit}
					className="max-w-full shrink-0 truncate rounded-[var(--radius-sm)] text-left focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus"
				>
					{item.title}
				</button>
				{project ? (
					<RecordLink
						tone="quiet"
						className="min-w-0 shrink text-sm text-[var(--ink-muted)]"
						onOpen={() => requestOpen({ kind: "project", ...project })}
					>
						{project.name}
					</RecordLink>
				) : null}
				{/* The title keeps its room; what is said after it gives way first. */}
				{detail ? (
					<span title={detail} className="min-w-0 flex-1 truncate text-sm text-[var(--ink-muted)]">
						{detail}
					</span>
				) : null}
			</span>
			<span
				className={`tabular flex-none text-sm ${overdue ? "text-[var(--risk)]" : "text-[var(--ink-muted)]"}`}
			>
				{overdue ? `Overdue, ${when}` : when}
			</span>
			{/* Laid over the right of the row rather than beside it, so while they
			    are hidden the repeat line has the whole width, and showing them
			    on hover or focus moves nothing. The tint matches the row's own. */}
			<span className="pointer-events-none absolute inset-y-0 right-0 flex items-center bg-[var(--accent-soft)] pl-2 pr-1 opacity-0 transition-opacity duration-[var(--duration-fast)] ease-[var(--ease)] focus-within:pointer-events-auto focus-within:opacity-100 group-hover:pointer-events-auto group-hover:opacity-100">
				{row.kind === "reminder" ? (
					<IconButton label={`Mark ${item.title} done`} icon="check" onClick={onComplete} />
				) : null}
				<IconButton label={`Edit ${item.title}`} icon="edit" onClick={onEdit} />
				<IconButton label={`Delete ${item.title}`} icon="remove" onClick={onRemove} />
			</span>
		</li>
	);
}
