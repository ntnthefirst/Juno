import { useEffect, type ReactNode } from "react";
import type { CalendarItem } from "@shared/types";
import { Button } from "../../components/Button";
import { IconButton } from "../../components/IconButton";
import { SidePanel } from "../../components/SidePanel";
import { addDays, dateOf, formatDate, formatDateLong, formatTime, localDateOfInstant, machineTimeZone, timeOf } from "./dates";
import { KIND_LABELS, itemTitle } from "./format";
import { GuestList } from "./GuestList";
import { MeetingJoin } from "./MeetingJoin";
import { MarkdownNotes } from "../../components/MarkdownNotes";
import { RecordLink } from "../../components/RecordLink";
import { CALENDAR_TONES } from "../../lib/calendar-colours";
import { requestOpenClient } from "../../lib/open-client";
import { requestOpen } from "../../lib/open-entity";

type EventDetailProps = {
	item: CalendarItem;
	onEdit: () => void;
	onDelete: () => void;
	/** Only a reminder is completed or snoozed. */
	onComplete: () => void;
	onSnooze: () => void;
	onClose: () => void;
};

function Row({ label, children }: { label: string; children: ReactNode }) {
	return (
		<div className="flex gap-4 py-1.5 text-dense">
			<span className="w-24 shrink-0 text-[var(--ink-muted)]">{label}</span>
			<span className="min-w-0 flex-1">{children}</span>
		</div>
	);
}

/** The client and the project an item belongs to, each opening its own record. */
function belongsTo(item: { clientId: string | null; clientName: string | null; projectId: string | null; projectName: string | null }): ReactNode {
	const { clientId, clientName, projectId, projectName } = item;
	return (
		<>
			{clientId && clientName ? (
				<RecordLink onOpen={() => requestOpenClient(clientId, clientName)}>{clientName}</RecordLink>
			) : (
				clientName
			)}
			{clientName && projectName ? " / " : null}
			{projectId && projectName ? (
				<RecordLink onOpen={() => requestOpen({ kind: "project", id: projectId, name: projectName })}>{projectName}</RecordLink>
			) : (
				projectName
			)}
		</>
	);
}

/** When the event's zone is not the machine's, both readings are worth showing. */
function whenOf(item: Extract<CalendarItem, { kind: "event" | "subscription" }>): { line: string; own: string | null } {
	if (item.allDay) {
		const last = addDays(dateOf(item.endLocal), -1);
		const first = dateOf(item.startLocal);
		return { line: first === last ? formatDateLong(first) : `${formatDate(first)} to ${formatDate(last)}`, own: null };
	}
	const startDate = localDateOfInstant(item.startUtc);
	const endDate = localDateOfInstant(item.endUtc);
	const line =
		startDate === endDate
			? `${formatDateLong(startDate)}, ${formatTime(item.startUtc)} to ${formatTime(item.endUtc)}`
			: `${formatDate(startDate)} ${formatTime(item.startUtc)} to ${formatDate(endDate)} ${formatTime(item.endUtc)}`;
	const own =
		item.timezone === machineTimeZone()
			? null
			: `${formatDate(dateOf(item.startLocal))} ${timeOf(item.startLocal)} to ${timeOf(item.endLocal)} in ${item.timezone}`;
	return { line, own };
}

export function EventDetail({ item, onEdit, onDelete, onComplete, onSnooze, onClose }: EventDetailProps) {
	const title = itemTitle(item);
	const readOnly = item.kind === "subscription" || (item.kind === "event" && item.readOnly);
	// A line about an edit the server did not keep is said once: seen, it is cleared.
	const noticed = item.kind === "event" && item.remoteNotice ? item.eventId : null;
	useEffect(() => {
		if (noticed) void window.juno.calendar.accounts.seenNotice(noticed);
	}, [noticed]);

	return (
		<SidePanel
			title={title}
			subtitle={KIND_LABELS[item.kind]}
			onClose={onClose}
			tools={
				readOnly ? null : (
					<>
						<IconButton icon="edit" label={item.kind === "deadline" ? "Edit project" : "Edit"} onClick={onEdit} />
						<IconButton
							icon="remove"
							label={item.kind === "deadline" ? "Clear deadline" : "Delete"}
							danger
							onClick={onDelete}
						/>
					</>
				)
			}
			actions={
				item.kind === "reminder" ? (
					<>
						<IconButton icon="reminders" label="Snooze" onClick={onSnooze} />
						<Button variant="primary" onClick={onComplete}>
							Complete
						</Button>
					</>
				) : null
			}
		>
			<div>
				{item.kind === "event" ? (
					<>
						{item.remoteNotice ? (
							<p role="status" className="mb-2 rounded-[var(--radius-sm)] bg-[var(--warn-soft)] px-3 py-2 text-sm text-[var(--warn)]">
								{item.remoteNotice}
							</p>
						) : null}
						<Row label="When">
							<span className="tabular">{whenOf(item).line}</span>
							{whenOf(item).own ? (
								<span className="tabular mt-0.5 block text-[var(--ink-muted)]">{whenOf(item).own}</span>
							) : null}
						</Row>
						{item.meetingUrl ? <MeetingJoin url={item.meetingUrl} /> : null}
						{item.calendarName && item.calendarColour ? (
							<Row label="Calendar">
								<span className="inline-flex items-center gap-2">
									<span aria-hidden className={`h-2.5 w-2.5 rounded-[var(--radius-full)] ${CALENDAR_TONES[item.calendarColour].dot}`} />
									{item.calendarName}
								</span>
							</Row>
						) : null}
						{item.isRecurring ? (
							<Row label="Repeats">
								{item.recurrenceLabel}
								{item.isException ? <span className="text-[var(--ink-muted)]"> (this one was changed)</span> : null}
							</Row>
						) : null}
						{item.location ? (
							<Row label="Where">
								<span className="block">{item.location}</span>
								<a
									href={`https://www.openstreetmap.org/search?query=${encodeURIComponent(item.location)}`}
									target="_blank"
									rel="noopener noreferrer"
									className="mt-0.5 inline-block text-sm text-[var(--accent)] transition-colors duration-[var(--duration-fast)] ease-[var(--ease)] hover:text-[var(--accent-hover)]"
								>
									Open in Maps
								</a>
							</Row>
						) : null}
						{item.clientName || item.projectName ? (
							<Row label={item.clientName ? "Client" : "Project"}>{belongsTo(item)}</Row>
						) : null}
						<GuestList eventId={item.eventId} />
						{item.notes ? (
							<Row label="Notes">
								{item.readOnly ? (
									// Someone else's text, shown as text.
									<span data-selectable className="block whitespace-pre-wrap break-words">
										{item.notes}
									</span>
								) : (
									<MarkdownNotes text={item.notes} />
								)}
							</Row>
						) : null}
						{item.readOnly ? (
							<p className="mt-3 text-sm text-[var(--ink-muted)]">
								It holds something Juno cannot keep, so it is read only here: change it in the calendar it comes from.
							</p>
						) : null}
					</>
				) : item.kind === "subscription" ? (
					<>
						<Row label="When">
							<span className="tabular">{whenOf(item).line}</span>
							{whenOf(item).own ? (
								<span className="tabular mt-0.5 block text-[var(--ink-muted)]">{whenOf(item).own}</span>
							) : null}
						</Row>
						{item.meetingUrl ? <MeetingJoin url={item.meetingUrl} /> : null}
						{item.isRecurring ? <Row label="Repeats">{item.recurrenceLabel}</Row> : null}
						{item.location ? (
							<Row label="Where">
								<span className="block">{item.location}</span>
								<a
									href={`https://www.openstreetmap.org/search?query=${encodeURIComponent(item.location)}`}
									target="_blank"
									rel="noopener noreferrer"
									className="mt-0.5 inline-block text-sm text-[var(--accent)] transition-colors duration-[var(--duration-fast)] ease-[var(--ease)] hover:text-[var(--accent-hover)]"
								>
									Open in Maps
								</a>
							</Row>
						) : null}
						<Row label="Calendar">
							<span className="inline-flex items-center gap-2">
								<span aria-hidden className={`h-2.5 w-2.5 rounded-[var(--radius-full)] ${CALENDAR_TONES[item.colour].dot}`} />
								{item.subscriptionName}
							</span>
						</Row>
						{item.notes ? (
							// Written by whoever keeps that calendar, so it is shown as text and never as Markdown or links.
							<Row label="Notes">
								<span data-selectable className="block whitespace-pre-wrap break-words">
									{item.notes}
								</span>
							</Row>
						) : null}
						<p className="mt-3 text-sm text-[var(--ink-muted)]">
							From the {item.subscriptionName} subscription. It is read only here: change it in the calendar it comes from.
						</p>
					</>
				) : item.kind === "reminder" ? (
					<>
						<Row label="Due">
							<span className="tabular">{formatDateLong(item.dueOn)}</span>
						</Row>
						{item.recurrenceLabel && item.recurrenceLabel !== "Once" ? (
							<Row label="Repeats">{item.recurrenceLabel}</Row>
						) : null}
						{item.clientName || item.projectName ? (
							<Row label={item.clientName ? "Client" : "Project"}>{belongsTo(item)}</Row>
						) : null}
						{item.notes ? (
							<Row label="Notes">
								<MarkdownNotes text={item.notes} />
							</Row>
						) : null}
					</>
				) : (
					<>
						<Row label="Due">
							<span className="tabular">{formatDateLong(item.dueOn)}</span>
						</Row>
						<Row label="Project">
							<RecordLink onOpen={() => requestOpen({ kind: "project", id: item.projectId, name: item.projectName })}>
								{item.projectName}
							</RecordLink>
						</Row>
						{item.clientId && item.clientName ? (
							<Row label="Client">{belongsTo({ ...item, projectId: null, projectName: null })}</Row>
						) : null}
						<p className="mt-3 text-sm text-[var(--ink-muted)]">
							This is the project's own due date. Clearing it keeps the project.
						</p>
					</>
				)}
			</div>

		</SidePanel>
	);
}
