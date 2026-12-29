import { TitleBarSlot } from "../../app/TitleBarSlot";
import { Segmented } from "../../components/Segmented";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type {
	CalendarEvent,
	CalendarItem,
	CalendarOccurrence,
	CalendarReminderItem,
	CalendarScope,
	CalendarSubscription,
	NewRecordPrefill,
	Project,
	Reminder,
} from "@shared/types";
import { Button } from "../../components/Button";
import { Dialog } from "../../components/Dialog";
import { IconButton } from "../../components/IconButton";
import { MenuButton, type MenuItem } from "../../components/Menu";
import { Toast } from "../../components/Toast";
import { messageOf } from "../../lib/errors";
import { openNewRecord, useRecordsChanged } from "../../lib/new-record";
import { clearPending, peekPending } from "../../lib/open-entity";
import { useLiveScreenAction, useScreenAction, type ScreenAction } from "../../lib/screen-actions";
import { ProjectForm } from "../projects/ProjectForm";
import { editReminder } from "../reminders/reminder-editor";
import { SnoozeDialog } from "../reminders/SnoozeDialog";
import { AgendaView } from "./AgendaView";
import {
	addDays,
	addLocalDays,
	addLocalMinutes,
	addMonths,
	formatDate,
	formatDayShort,
	formatMinutes,
	joinLocal,
	localMinutesBetween,
	monthGrid,
	monthLabel,
	todayIso,
	weekDays,
	weekLabel,
	type ViewKind,
} from "./dates";
import { EventDetail } from "./EventDetail";
import { EventForm } from "./EventForm";
import { placeItems } from "./format";
import { MonthView } from "./MonthView";
import { PageSlide } from "./PageSlide";
import { ScopeDialog } from "./ScopeDialog";
import { calendarMonth } from "./calendar-start";
import { WeekView } from "./WeekView";
import { keepSame } from "../../lib/keep-same";

type Load =
	| { status: "loading" }
	// The range the items were read for travels with them, so the grid never
	// draws new dates over old items, or old dates while the new ones load.
	| { status: "ready"; items: CalendarItem[]; view: ViewKind; anchor: string; dates: string[] }
	| { status: "error"; message: string };

type FormState = {
	event: CalendarEvent;
	occurrence: CalendarOccurrence | null;
	scope: CalendarScope;
};

/** What the Undo toast does. Deleting an event, a reminder or a deadline each undo differently. */
type Undo = { message: string; run: () => Promise<unknown> };

type ScopeQuestion = {
	verb: string;
	title: string;
	then: (scope: CalendarScope) => void;
};

const AGENDA_DAYS = 30;

const VIEW_OPTIONS: { kind: ViewKind; label: string }[] = [
	{ kind: "month", label: "Month" },
	{ kind: "week", label: "Week" },
	{ kind: "agenda", label: "Agenda" },
];

/** The current minute, for the week view's line. Impure, so read in an effect. */
function minuteNow(): number {
	const d = new Date();
	return d.getHours() * 60 + d.getMinutes();
}

export function CalendarScreen() {
	// Read once as the screen is built, so it has a month to draw before its
	// first effect, and kept current by the minute below.
	const [today, setToday] = useState<string | null>(() => todayIso());
	const [nowMinute, setNowMinute] = useState<number | null>(null);
	const [view, setView] = useState<ViewKind>("month");
	// An event pressed somewhere else (the overview, a client's timeline, an
	// agent's request) arrives as a request, read once as this screen mounts.
	// The calendar opens on its day and shows it in the panel once it has read
	// that range.
	const [requested] = useState(() => peekPending("event"));
	// Taken once it is read: left waiting, it opened again when the screen
	// was brought up afresh from the rail.
	useEffect(() => {
		clearPending();
		return clearPending;
	}, []);
	const focus = useRef<{ id: string; date: string | null } | null>(
		requested ? { id: requested.id, date: requested.date ?? null } : null,
	);
	const [anchor, setAnchor] = useState<string | null>(() => requested?.date ?? (requested ? null : todayIso()));
	const [showReminders, setShowReminders] = useState(true);
	const [showDeadlines, setShowDeadlines] = useState(true);
	// The calendars Juno subscribes to, for the layers in the "..." menu.
	const [subscriptions, setSubscriptions] = useState<CalendarSubscription[]>([]);
	// The month last drawn is there on the first frame when the calendar opens
	// on it again, and the read below replaces it.
	const [load, setLoad] = useState<Load>(() => {
		const last = calendarMonth.read();
		return anchor && last && last.anchor.slice(0, 7) === anchor.slice(0, 7)
			? { status: "ready", items: last.items, view: "month", anchor, dates: last.dates }
			: { status: "loading" };
	});
	const [version, setVersion] = useState(0);
	const [form, setForm] = useState<FormState | null>(null);
	const [detail, setDetail] = useState<CalendarItem | null>(null);
	const [question, setQuestion] = useState<ScopeQuestion | null>(null);
	const [undo, setUndo] = useState<Undo | null>(null);
	const [projectForm, setProjectForm] = useState<Project | null>(null);
	const [snoozing, setSnoozing] = useState<Reminder | null>(null);
	const [warnings, setWarnings] = useState<string[] | null>(null);
	const [notice, setNotice] = useState<string | null>(null);
	// Which way the range last moved, for the agenda's entrance. Held here
	// because nothing below can tell a step forward from a jump to today.
	const [direction, setDirection] = useState<-1 | 1>(1);
	// Which way the view last changed, so the views slide the way the pill
	// in the switch moves: Week comes in from the right of Month.
	const [viewDirection, setViewDirection] = useState<-1 | 1>(1);
	function showView(next: ViewKind) {
		const order = (kind: ViewKind) => VIEW_OPTIONS.findIndex((option) => option.kind === kind);
		if (next !== view) setViewDirection(order(next) > order(view) ? 1 : -1);
		setView(next);
	}
	// Import a calendar file, from the New menu: where the calendar is, or once it
	// has mounted when it was asked for from elsewhere. The other items in that
	// menu need nothing from this screen (lib/screen-actions.ts).
	function runNew(action: ScreenAction): boolean {
		if (action !== "import-calendar") return false;
		void importIcs();
		return true;
	}
	useScreenAction("calendar", (action) => void runNew(action));
	useLiveScreenAction("calendar", runNew);

	// The clock is impure, so it is read here and kept current by the minute.
	useEffect(() => {
		const tick = () => {
			const date = todayIso();
			setToday(date);
			setNowMinute(minuteNow());
			// The first tick also opens the calendar on today.
			setAnchor((current) => current ?? date);
		};
		const first = window.setTimeout(tick, 0);
		const interval = window.setInterval(tick, 60_000);
		return () => {
			window.clearTimeout(first);
			window.clearInterval(interval);
		};
	}, []);

	const dates = useMemo(() => {
		if (!anchor) return [];
		if (view === "month") return monthGrid(anchor);
		if (view === "week") return weekDays(anchor);
		return Array.from({ length: AGENDA_DAYS }, (_, i) => addDays(anchor, i));
	}, [anchor, view]);

	const from = dates[0];
	const to = dates[dates.length - 1];

	const fetchItems = useCallback(() => {
		if (!from || !to) return Promise.resolve<CalendarItem[]>([]);
		return window.juno.calendar.list({
			from,
			to,
			includeReminders: showReminders,
			includeDeadlines: showDeadlines,
			includeSubscriptions: true,
		});
	}, [from, to, showReminders, showDeadlines]);

	useEffect(() => {
		if (!from || !anchor) return;
		let cancelled = false;
		fetchItems()
			.then((items) => {
				if (cancelled) return;
				setLoad((before) => keepSame<Load>(before, { status: "ready", items, view, anchor, dates }));
				if (view === "month" && showReminders && showDeadlines) calendarMonth.keep({ anchor, dates, items });
				// The event asked for, once a range that holds its day has been read.
				const wanted = focus.current;
				if (wanted?.date && dates.includes(wanted.date)) {
					focus.current = null;
					const matches = items.filter(
						(item): item is CalendarOccurrence => item.kind === "event" && item.eventId === wanted.id,
					);
					const hit = matches.find((item) => item.startLocal.slice(0, 10) === wanted.date) ?? matches[0];
					if (hit) setDetail(hit);
				}
			})
			.catch((cause: unknown) => {
				if (!cancelled) setLoad({ status: "error", message: messageOf(cause) });
			});
		return () => {
			cancelled = true;
		};
	}, [fetchItems, from, version, view, anchor, dates, showReminders, showDeadlines]);

	// A request that named the event without its day: the day is the event's own start.
	// Answered once: the effect runs again each time the calendar is shown, and
	// would take the month in view back to the event's.
	const answered = useRef(false);
	useEffect(() => {
		if (!requested || requested.date || answered.current) return;
		let cancelled = false;
		window.juno.calendar
			.get(requested.id)
			.then((event) => {
				if (cancelled) return;
				answered.current = true;
				if (!event) {
					focus.current = null;
					setNotice("That event is no longer on the calendar.");
					return;
				}
				const date = event.startLocal.slice(0, 10);
				focus.current = { id: event.id, date };
				setAnchor(date);
				// Read again even when the calendar already shows that day, since
				// the first read finished before the day was known.
				setVersion((v) => v + 1);
			})
			.catch((cause: unknown) => {
				if (!cancelled) setNotice(messageOf(cause));
			});
		return () => {
			cancelled = true;
		};
	}, [requested]);

	const refresh = useCallback(() => setVersion((v) => v + 1), []);
	// A new-record window saved something, so the grid reads again.
	useRecordsChanged(refresh);
	// Settings closing may have added, changed or removed a subscription.
	useEffect(() => window.juno.window.onChildClosed(() => refresh()), [refresh]);

	useEffect(() => {
		let cancelled = false;
		window.juno.calendar.subscriptions
			.list()
			.then((rows) => {
				if (!cancelled) setSubscriptions(rows);
			})
			.catch(() => undefined);
		return () => {
			cancelled = true;
		};
	}, [version]);

	/** Shows or hides one subscription on the calendar. It keeps being fetched either way. */
	function toggleSubscription(subscription: CalendarSubscription) {
		void run(() => window.juno.calendar.subscriptions.update(subscription.id, { shown: !subscription.shown }));
	}

	const placed = useMemo(
		() =>
			load.status === "ready" && load.dates.length > 0
				? placeItems(load.items, load.dates[0], load.dates[load.dates.length - 1])
				: new Map(),
		[load],
	);

	function step(towards: -1 | 1) {
		if (!anchor) return;
		setDirection(towards);
		if (view === "month") setAnchor(addMonths(anchor, towards));
		else if (view === "week") setAnchor(addDays(anchor, 7 * towards));
		else setAnchor(addDays(anchor, AGENDA_DAYS * towards));
	}

	async function run(work: () => Promise<unknown>, done?: string) {
		try {
			await work();
			refresh();
			if (done) setNotice(done);
		} catch (cause: unknown) {
			setNotice(messageOf(cause));
		}
	}

	/** Asks the recurrence question for a series, or answers "all" for a single event. */
	function withScope(item: CalendarOccurrence, verb: string, then: (scope: CalendarScope) => void) {
		if (!item.isRecurring) {
			then("all");
			return;
		}
		setQuestion({ verb, title: item.title, then });
	}

	function createAt(date: string, minute: number | null) {
		const prefill: NewRecordPrefill =
			minute === null
				? { startLocal: date, endLocal: addDays(date, 1), allDay: true }
				: {
						startLocal: joinLocal(date, formatMinutes(minute)),
						endLocal: addLocalMinutes(joinLocal(date, formatMinutes(minute)), 60),
					};
		openNewRecord("event", prefill);
	}

	async function editEvent(item: CalendarOccurrence) {
		setDetail(null);
		let event: CalendarEvent | null;
		try {
			event = await window.juno.calendar.get(item.eventId);
		} catch (cause: unknown) {
			setNotice(messageOf(cause));
			return;
		}
		if (!event) {
			setNotice("That event no longer exists.");
			refresh();
			return;
		}
		withScope(item, "edit", (scope) => {
			setQuestion(null);
			setForm({ event, occurrence: item, scope });
		});
	}

	function removeEvent(item: CalendarOccurrence) {
		setDetail(null);
		withScope(item, "delete", (scope) => {
			setQuestion(null);
			void run(async () => {
				const result = await window.juno.calendar.remove(item.eventId, {
					scope,
					occurrenceStartLocal: item.occurrenceStartLocal,
				});
				// Only a whole removal can be undone; the other two edit the series.
				if (result.deletedAt) {
					setUndo({
						message: `${result.title} deleted.`,
						run: () => window.juno.calendar.restore(result.id),
					});
				}
			});
		});
	}

	/** Edit whatever kind of item this is: an event, a reminder, or the project a deadline belongs to. */
	async function edit(item: CalendarItem) {
		if (item.kind === "event") return editEvent(item);
		// A subscription's event is read only. Nothing offers this, and nothing would happen.
		if (item.kind === "subscription") return;
		setDetail(null);
		try {
			if (item.kind === "reminder") {
				const reminder = await window.juno.reminders.get(item.reminderId);
				if (!reminder) throw new Error("That reminder no longer exists.");
				editReminder(reminder, refresh);
			} else {
				const project = await window.juno.projects.get(item.projectId);
				if (!project) throw new Error("That project no longer exists.");
				setProjectForm(project);
			}
		} catch (cause: unknown) {
			setNotice(messageOf(cause));
			refresh();
		}
	}

	/**
	 * Delete whatever kind of item this is. A deadline is the project's own
	 * date, so deleting it clears the date and leaves the project alone.
	 */
	function remove(item: CalendarItem) {
		if (item.kind === "event") return removeEvent(item);
		if (item.kind === "subscription") return;
		setDetail(null);
		if (item.kind === "reminder") {
			void run(async () => {
				await window.juno.reminders.remove(item.reminderId);
				setUndo({
					message: `${item.title} deleted.`,
					run: () => window.juno.reminders.restore(item.reminderId),
				});
			});
			return;
		}
		const previous = item.dueOn;
		void run(async () => {
			await window.juno.projects.update(item.projectId, { dueOn: null });
			setUndo({
				message: `Deadline of ${item.projectName} cleared.`,
				run: () => window.juno.projects.update(item.projectId, { dueOn: previous }),
			});
		});
	}

	function complete(item: CalendarReminderItem) {
		setDetail(null);
		void run(async () => {
			const done = await window.juno.reminders.complete(item.reminderId, null, item.dueOn);
			setNotice(
				done.completedAt ? `${item.title} done.` : `${item.title} done. Next one is due ${formatDate(done.dueOn)}.`,
			);
		});
	}

	async function snooze(item: CalendarReminderItem) {
		setDetail(null);
		try {
			const reminder = await window.juno.reminders.get(item.reminderId);
			if (!reminder) throw new Error("That reminder no longer exists.");
			setSnoozing(reminder);
		} catch (cause: unknown) {
			setNotice(messageOf(cause));
			refresh();
		}
	}

	async function restore() {
		if (!undo) return;
		const { run: undoIt } = undo;
		setUndo(null);
		await run(undoIt);
	}

	function createReminderAt(date: string) {
		openNewRecord("reminder", { date });
	}

	/** A drag, turned into a wall-clock edit on the event's own zone. */
	function moveEvent(item: CalendarOccurrence, dayDelta: number, minuteDelta: number) {
		const shift = (local: string) =>
			item.allDay ? addLocalDays(local, dayDelta) : addLocalMinutes(local, dayDelta * 1440 + minuteDelta);
		withScope(item, "move", (scope) => {
			setQuestion(null);
			void run(async () => {
				if (scope === "all") {
					// The whole series shifts by the same amount, so the master moves
					// by the delta rather than to where this occurrence was dropped.
					const event = await window.juno.calendar.get(item.eventId);
					if (!event) throw new Error("That event no longer exists.");
					await window.juno.calendar.update(event.id, { startLocal: shift(event.startLocal) }, { scope: "all" });
					return;
				}
				await window.juno.calendar.update(
					item.eventId,
					{ startLocal: shift(item.startLocal) },
					{ scope, occurrenceStartLocal: item.occurrenceStartLocal },
				);
			});
		});
	}

	/** A drag onto another day. Reminders and deadlines are dates, so only whole days apply. */
	function move(item: CalendarItem, dayDelta: number, minuteDelta: number) {
		if (item.kind === "event") return moveEvent(item, dayDelta, minuteDelta);
		if (item.kind === "subscription") return;
		const dueOn = addDays(item.dueOn, dayDelta);
		void run(async () => {
			if (item.kind === "reminder") await window.juno.reminders.update(item.reminderId, { dueOn });
			else await window.juno.projects.update(item.projectId, { dueOn });
		}, item.kind === "reminder" ? `${item.title} moved to ${formatDate(dueOn)}.` : `Deadline of ${item.projectName} moved to ${formatDate(dueOn)}.`);
	}

	function resize(item: CalendarOccurrence, minuteDelta: number) {
		if (item.allDay) return;
		const endLocal = addLocalMinutes(item.endLocal, minuteDelta);
		if (localMinutesBetween(item.startLocal, endLocal) < 15) return;
		withScope(item, "resize", (scope) => {
			setQuestion(null);
			void run(async () => {
				if (scope === "all") {
					const event = await window.juno.calendar.get(item.eventId);
					if (!event) throw new Error("That event no longer exists.");
					await window.juno.calendar.update(
						event.id,
						{ endLocal: addLocalMinutes(event.endLocal, minuteDelta) },
						{ scope: "all" },
					);
					return;
				}
				await window.juno.calendar.update(
					item.eventId,
					{ endLocal },
					{ scope, occurrenceStartLocal: item.occurrenceStartLocal },
				);
			});
		});
	}

	async function importIcs() {
		try {
			const result = await window.juno.calendar.importIcs();
			if (!result) return;
			refresh();
			const parts = [
				result.created ? `${result.created} added` : null,
				result.updated ? `${result.updated} updated` : null,
				result.skipped ? `${result.skipped} skipped` : null,
			].filter(Boolean);
			setNotice(parts.length > 0 ? `Imported: ${parts.join(", ")}.` : "Nothing to import.");
			if (result.warnings.length > 0) setWarnings(result.warnings);
		} catch (cause: unknown) {
			setNotice(messageOf(cause));
		}
	}

	async function exportIcs() {
		if (!from || !to) return;
		try {
			const path = await window.juno.calendar.exportIcs({ from, to });
			if (path) setNotice(`Saved ${path}.`);
		} catch (cause: unknown) {
			setNotice(messageOf(cause));
		}
	}

	const dismissNotice = useCallback(() => setNotice(null), []);
	const dismissUndo = useCallback(() => setUndo(null), []);

	const heading =
		!anchor || !from || !to
			? ""
			: view === "month"
				? monthLabel(anchor)
				: view === "week"
					? weekLabel(anchor)
					: `${formatDayShort(from)} to ${formatDayShort(to)} ${to.slice(0, 4)}`;

	if (projectForm) {
		return (
			<ProjectForm
				project={projectForm}
				backLabel="Calendar"
				onClose={() => setProjectForm(null)}
				onSaved={() => {
					setProjectForm(null);
					refresh();
				}}
			/>
		);
	}

	// The form replaces the calendar rather than covering it. There is nothing
	// behind it worth reading while filling it in, and a month grid seen through
	// a dimmed overlay is just a month grid you cannot click.
	if (form) {
		return (
			<EventForm
				event={form.event}
				occurrence={form.occurrence}
				scope={form.scope}
				onClose={() => setForm(null)}
				onSaved={() => {
					setForm(null);
					refresh();
				}}
			/>
		);
	}

	const overflowItems: MenuItem[] = [
		...VIEW_OPTIONS.map((option) => ({
			id: `view-${option.kind}`,
			label: `${option.label} view`,
			disabled: option.kind === view,
			onSelect: () => showView(option.kind),
		})),
		{ id: "import", label: "Import", icon: "import", onSelect: () => void importIcs() },
		{
			id: "export",
			label: "Export",
			icon: "export",
			disabled: load.status !== "ready",
			onSelect: () => void exportIcs(),
		},
		{
			id: "reminders",
			label: "Reminders",
			icon: "reminders",
			hint: showReminders ? "Shown" : "Hidden",
			separatorBefore: true,
			onSelect: () => setShowReminders((v) => !v),
		},
		{
			id: "deadlines",
			label: "Deadlines",
			icon: "flag",
			hint: showDeadlines ? "Shown" : "Hidden",
			onSelect: () => setShowDeadlines((v) => !v),
		},
		...subscriptions.map(
			(subscription, index): MenuItem => ({
				id: `subscription-${subscription.id}`,
				label: subscription.name,
				icon: "calendar",
				hint: subscription.shown ? "Shown" : "Hidden",
				separatorBefore: index === 0,
				onSelect: () => toggleSubscription(subscription),
			}),
		),
	];

	return (
		<div className="flex h-full min-h-0 flex-col">
			<TitleBarSlot side="left">
				<span aria-hidden className="mx-1 h-4 w-px flex-none bg-[var(--line)]" />
				<h1 className="mx-2 min-w-0 truncate whitespace-nowrap text-dense font-[var(--weight-semibold)] text-[var(--ink)]">
					{heading}
				</h1>
				<IconButton icon="chevron-left" label="Previous" onClick={() => step(-1)} />
				<button
					type="button"
					onClick={() => {
						if (!today) return;
						if (anchor) setDirection(today >= anchor ? 1 : -1);
						setAnchor(today);
					}}
					className="inline-flex h-7 items-center rounded-[var(--radius-md)] px-2.5 text-dense font-[var(--weight-medium)] text-[var(--ink)] transition-[background-color,transform] duration-[var(--duration-fast)] ease-[var(--ease)] hover:bg-[var(--hover)] active:scale-[0.97]"
				>
					Today
				</button>
				<IconButton icon="chevron-right" label="Next" onClick={() => step(1)} />
				{/* Below this width the bar has no room for the switch beside the
				    modes, search and New, and it lay over them. The three views
				    are in the "..." menu at every width. */}
				<span className="ml-2 hidden items-center min-[1040px]:flex">
					<Segmented
						size="compact"
						label="View"
						value={view}
						onChange={showView}
						options={VIEW_OPTIONS.map((option) => ({ id: option.kind, label: option.label, name: option.label }))}
					/>
				</span>
			</TitleBarSlot>
			<TitleBarSlot side="overflow">
				<MenuButton items={overflowItems} ariaLabel="More" icon="more" />
			</TitleBarSlot>

			<div className="relative flex min-h-0 flex-1">
				<div className="min-w-0 flex-1 overflow-hidden">
				{load.status === "error" ? (
					<div className="m-8 border-l-2 border-[var(--risk)] pl-4">
						<p className="font-[var(--weight-medium)] text-[var(--risk)]">Could not load the calendar.</p>
						<p data-selectable className="mt-1 text-sm text-[var(--ink-muted)]">
							{load.message}
						</p>
					</div>
				) : load.status !== "ready" || !today ? null : (
				// A change of view slides too, sideways, as a week does.
				<PageSlide pageKey={load.view} axis="x" direction={viewDirection} className="h-full">
				<div key={load.view} className="h-full">
				{load.view === "month" ? (
					<MonthView
						dates={load.dates}
						month={load.anchor.slice(0, 7)}
						today={today}
						placed={placed}
						onOpen={setDetail}
						onCreateAt={(date) => createAt(date, 9 * 60)}
						onCreateReminderAt={createReminderAt}
						onOpenDay={(date) => {
							setAnchor(date);
							showView("week");
						}}
						onMove={(item, dayDelta) => move(item, dayDelta, 0)}
						onEdit={(item) => void edit(item)}
						onDelete={(item) => remove(item)}
						onComplete={complete}
						onSnooze={(item) => void snooze(item)}
						onChanged={refresh}
						onStep={step}
						direction={direction}
					/>
				) : load.view === "week" ? (
					<WeekView
						dates={load.dates}
						today={today}
						placed={placed}
						nowMinute={load.dates.includes(today) ? nowMinute : null}
						onOpen={setDetail}
						onCreateAt={createAt}
						onMove={move}
						onResize={resize}
						onEdit={(item) => void edit(item)}
						onDelete={(item) => remove(item)}
						onComplete={complete}
						onSnooze={(item) => void snooze(item)}
						onChanged={refresh}
						onStep={step}
						direction={direction}
					/>
				) : (
					<AgendaView
						direction={direction}
						dates={load.dates}
						today={today}
						placed={placed}
						onOpen={setDetail}
						onEdit={(item) => void edit(item)}
						onDelete={(item) => remove(item)}
						onComplete={complete}
						onSnooze={(item) => void snooze(item)}
						onChanged={refresh}
						onStep={step}
					/>
				)}
				</div>
				</PageSlide>
				)}
				</div>

				{detail ? (
					<EventDetail
						item={detail}
						onClose={() => setDetail(null)}
						onEdit={() => void edit(detail)}
						onDelete={() => remove(detail)}
						onComplete={() => {
							if (detail.kind === "reminder") complete(detail);
						}}
						onSnooze={() => {
							if (detail.kind === "reminder") void snooze(detail);
						}}
					/>
				) : null}
			</div>

			{question ? (
				<ScopeDialog verb={question.verb} title={question.title} onChoose={question.then} onClose={() => setQuestion(null)} />
			) : null}

			{warnings ? (
				<Dialog title="Imported with warnings" onClose={() => setWarnings(null)}>
					<ul className="mt-4 flex flex-col gap-2 text-dense">
						{warnings.map((warning, index) => (
							<li key={index} className="border-l-2 border-[var(--warn)] pl-3">
								{warning}
							</li>
						))}
					</ul>
					<div className="mt-6 flex justify-end">
						<Button variant="primary" onClick={() => setWarnings(null)}>
							Close
						</Button>
					</div>
				</Dialog>
			) : null}

			{snoozing ? (
				<SnoozeDialog
					reminder={snoozing}
					onClose={() => setSnoozing(null)}
					onSnoozed={() => {
						setSnoozing(null);
						setNotice("Reminder snoozed.");
						refresh();
					}}
				/>
			) : null}

			{undo ? (
				<Toast message={undo.message} actionLabel="Undo" onAction={() => void restore()} onDismiss={dismissUndo} />
			) : null}

			{undo === null && notice ? <Toast message={notice} onDismiss={dismissNotice} /> : null}
		</div>
	);
}
