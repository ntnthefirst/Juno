import {
	useEffect,
	useLayoutEffect,
	useRef,
	type MouseEvent as ReactMouseEvent,
} from "react";
import { EmptyState } from "../../components/EmptyState";
import type { CalendarItem, CalendarReminderItem } from "@shared/types";
import { formatDateAgenda, formatMinutes } from "./dates";
import { dotTone, openItemMenu as openChipMenu, itemTitle, KIND_LABELS, type Placed } from "./format";
import { useWheelPaging } from "./use-wheel-paging";

type AgendaViewProps = {
	/** The dates covered, in order. Days with nothing on them are left out. */
	dates: string[];
	today: string;
	placed: Map<string, Placed[]>;
	onOpen: (item: CalendarItem) => void;
	onEdit: (item: CalendarItem) => void;
	onDelete: (item: CalendarItem) => void;
	onComplete: (item: CalendarReminderItem) => void;
	onSnooze: (item: CalendarReminderItem) => void;
	onChanged: () => void;
	/** The empty range's one button. */
	onNewEvent: () => void;
	/** A wheel gesture past the top or bottom of the list: page the range. */
	onStep: (direction: -1 | 1) => void;
	/**
	 * Which way the range last moved. It comes from the screen rather than
	 * being worked out here, because only the screen can tell a step forward
	 * from a jump to today, and because a value derived on every render would
	 * flip back the next time anything else re-rendered this view.
	 */
	direction: -1 | 1;
};

/** The grey line under a title: what it is and who it is for, joined with a middle dot as the design has it. */
function subtitle(item: CalendarItem): string {
	switch (item.kind) {
		case "event":
			return [item.allDay ? "All day" : null, item.clientName, item.projectName, item.location]
				.filter(Boolean)
				.join(" \u00b7 ");
		case "reminder":
			return [item.clientName, KIND_LABELS.reminder].filter(Boolean).join(" \u00b7 ");
		case "deadline":
			return [item.clientName, KIND_LABELS.deadline].filter(Boolean).join(" \u00b7 ");
		case "subscription":
			return [item.allDay ? "All day" : null, item.subscriptionName, item.location].filter(Boolean).join(" \u00b7 ");
	}
}

/** A list, one hairline per row, for reading a stretch of days rather than placing them. */
export function AgendaView({
	dates,
	today,
	placed,
	onOpen,
	onEdit,
	onDelete,
	onComplete,
	onSnooze,
	onChanged,
	onNewEvent,
	onStep,
	direction,
}: AgendaViewProps) {
	const scroller = useRef<HTMLDivElement>(null);
	const page = useWheelPaging(onStep);
	const days = dates.filter((date) => (placed.get(date) ?? []).length > 0);
	const range = dates[0] ?? "";

	// Where the new range starts, once it has laid out. Forward lands at its
	// top; back lands at its bottom, so scrolling up out of one range continues
	// where the eye already was rather than jumping to a page break.
	useLayoutEffect(() => {
		const node = scroller.current;
		if (!node) return;
		node.scrollTop = direction === 1 ? 0 : node.scrollHeight;
	}, [range, direction]);

	// The list scrolls on its own first. Only once a wheel would go past its
	// top or bottom does it page the range, the same rule the week view's hour
	// scroller uses. No preventDefault is called, so this stays passive.
	useEffect(() => {
		const node = scroller.current;
		if (!node) return;
		function onWheel(event: WheelEvent) {
			const current = scroller.current;
			if (!current) return;
			const atTop = current.scrollTop <= 0;
			const atBottom = current.scrollTop + current.clientHeight >= current.scrollHeight - 1;
			if ((event.deltaY < 0 && atTop) || (event.deltaY > 0 && atBottom)) page(event.deltaY);
		}
		node.addEventListener("wheel", onWheel, { passive: true });
		return () => node.removeEventListener("wheel", onWheel);
	}, [page]);

	function openItemMenu(event: ReactMouseEvent<HTMLElement>, item: CalendarItem) {
		openChipMenu(event, item, { onOpen, onEdit, onDelete, onComplete, onSnooze, onChanged });
	}

	return (
		<div ref={scroller} className="h-full overflow-y-auto overscroll-contain">
			{days.length === 0 ? (
				<EmptyState
					icon="calendar"
					title="Nothing scheduled"
					description={`Add an event to see it listed in these ${dates.length} days.`}
					action={{ label: "New event", icon: "add", onClick: onNewEvent }}
				/>
			) : (
				<div
					// Keyed on the range so the entrance replays on every page. A
					// class on its own would not: an animation restarts only when the
					// element is new or the animation name itself changes.
					key={range}
					className={`w-full px-8 pb-4 pt-6 ${
						direction === 1 ? "animate-page-forward" : "animate-page-back"
					}`}
				>
						{days.map((date) => (
							<section key={date} className="mb-5 border-b border-[var(--line)] pb-5">
								<h2 className="mb-3 text-base font-[var(--weight-semibold)] text-[var(--ink)]">
									{formatDateAgenda(date)}
									{date === today ? " \u00b7 Today" : ""}
								</h2>
								<div className="flex flex-col gap-5">
									{(placed.get(date) ?? []).map((p) => (
										<button
											key={p.key}
											type="button"
											data-opens-panel
											onClick={() => onOpen(p.item)}
											onContextMenu={(event) => openItemMenu(event, p.item)}
											className="flex w-full items-stretch gap-3 rounded-[var(--radius-sm)] text-left transition-colors duration-[var(--duration-fast)] ease-[var(--ease)] hover:bg-[var(--hover)]"
										>
											<span className={`w-[3px] shrink-0 rounded-[var(--radius-full)] ${dotTone(p.item)}`} aria-hidden />
											<span className="min-w-0 flex-1">
												<span className="block truncate text-base">{itemTitle(p.item)}</span>
												<span className="block truncate text-sm text-[var(--ink-muted)]">{subtitle(p.item)}</span>
											</span>
											{p.dated ? null : (
												<span className="tabular shrink-0 self-center text-base">
													{/* A later day of something that runs past midnight starts at 00:00 only on paper. */}
													{!p.continued
														? formatMinutes(p.startMinute)
														: p.continues
															? "All day"
															: `Until ${formatMinutes(p.endMinute)}`}
												</span>
											)}
										</button>
									))}
								</div>
							</section>
						))}
				</div>
			)}

		</div>
	);
}
