import { useEffect, useId, useMemo, useRef, useState } from "react";
import type {
	CalendarEventInput,
	MailAddress,
	NewRecordPrefill,
	RecurrencePattern,
	ReminderInput,
} from "@shared/types";
import { Combobox, type ComboboxOption } from "../../components/Combobox";
import { Icon } from "../../components/Icon";
import { MarkdownEditor } from "../../components/MarkdownEditor";
import { Segmented } from "../../components/Segmented";
import { messageOf } from "../../lib/errors";
import {
	addDays,
	addLocalMinutes,
	dateOf,
	daysBetween,
	joinLocal,
	localMinutesBetween,
	machineTimeZone,
	timeOf,
	todayIso,
} from "../calendar/dates";
import { RecipientField } from "../mail/RecipientField";
import { LocationField } from "../calendar/LocationField";
import { DEFAULT_STATE, type Frequency } from "../calendar/recurrence";
import { RecurrenceEditor, type RecurrenceValue } from "../calendar/RecurrenceEditor";
import { DateField } from "./DateField";
import { ruleOf, saveEventEdit, type EditedEvent } from "./event-edit";
import { LabelledRow } from "./LabelledRow";
import { MeetingLinkField } from "./MeetingLinkField";
import { RecordWindow } from "./RecordWindow";
import { RepeatSelect } from "./RepeatSelect";
import { TimeField } from "./TimeField";
import { usePickLists } from "./use-pick-lists";
import { CalendarSelect } from "./CalendarSelect";

type Kind = "event" | "reminder";

type NewEventWindowProps = {
	/** Which side of the switch it opens on: `#/new/event` or `#/new/reminder`. */
	kind: Kind;
	prefill: NewRecordPrefill;
	/** Set when an event is being edited, which hides the switch to a reminder. */
	edited?: EditedEvent;
};

type EventRepeat = "" | Frequency | "custom";

const EVENT_REPEATS: { value: EventRepeat; label: string }[] = [
	{ value: "", label: "Does not repeat" },
	{ value: "DAILY", label: "Every day" },
	{ value: "WEEKLY", label: "Every week" },
	{ value: "MONTHLY", label: "Every month" },
	{ value: "YEARLY", label: "Every year" },
];

/** A rule an event already has may be one the list above does not say. */
const EDIT_REPEATS: { value: EventRepeat; label: string }[] = [...EVENT_REPEATS, { value: "custom", label: "Custom rule" }];

/** Counted in ones. A longer interval is a reason to edit the reminder afterwards. */
const REMINDER_REPEATS: { value: RecurrencePattern; label: string }[] = [
	{ value: "once", label: "Does not repeat" },
	{ value: "days", label: "Every day" },
	{ value: "weeks", label: "Every week" },
	{ value: "months", label: "Every month" },
	{ value: "years", label: "Every year" },
	{ value: "quarter_end", label: "End of every quarter" },
];

const KINDS = [
	{ id: "event" as const, label: "Event" },
	{ id: "reminder" as const, label: "Reminder" },
];

type Times = { startDate: string; startTime: string; endDate: string; endTime: string; allDay: boolean };

/**
 * Where the form starts. A click on the grid brings a start and an end, and an
 * all-day click brings a date with an exclusive end, which the form shows as
 * the last day itself. With nothing, it is nine o'clock today for an hour.
 */
function initialTimes(prefill: NewRecordPrefill): Times {
	const allDay = prefill.allDay === true;
	const startLocal = prefill.startLocal ?? joinLocal(prefill.date ?? todayIso(), "09:00");
	const startDate = dateOf(startLocal);
	if (allDay) {
		const endDate = prefill.endLocal ? addDays(dateOf(prefill.endLocal), -1) : startDate;
		return { startDate, startTime: "09:00", endDate: endDate < startDate ? startDate : endDate, endTime: "10:00", allDay };
	}
	const start = timeOf(startLocal) || "09:00";
	const endLocal = prefill.endLocal ?? addLocalMinutes(joinLocal(startDate, start), 60);
	return { startDate, startTime: start, endDate: dateOf(endLocal), endTime: timeOf(endLocal) || "10:00", allDay };
}

/** "Peeters' projects", "Jansen's projects". */
function possessive(name: string): string {
	return /s$/i.test(name) ? `${name}'` : `${name}'s`;
}

const FIELD =
	"rounded-[var(--radius-sm)] border border-[var(--line-strong)] bg-[var(--surface)] text-[var(--ink)] placeholder:text-[var(--ink-faint)] focus:border-[var(--focus)] focus:shadow-[inset_0_0_0_1px_var(--focus)]";

/**
 * New event and new reminder, one window with a switch between the two
 * (design frames 175:12676, 184:44, 184:142, 184:270, 184:399 and 184:515).
 * Switching keeps the title, the client, the project, the notes and the date;
 * what only one of them has (a location, an end, a due time) is kept too, for
 * when the switch goes back.
 *
 * A new event is always in the computer's time zone. Its times are wall-clock
 * strings here and the service stores the instants in UTC.
 *
 * Editing an event is this window too (decision 109), filled from the stored
 * event, with the whole repeat rule under the select.
 */
export function NewEventWindow({ kind: initialKind, prefill, edited }: NewEventWindowProps) {
	const lists = usePickLists();
	const titleRef = useRef<HTMLInputElement>(null);
	const clientInputId = useId();
	const notesId = useId();
	const guestsId = useId();
	const [kind, setKind] = useState<Kind>(initialKind);
	const [initial] = useState<Times>(() => edited?.values ?? initialTimes(prefill));
	const [title, setTitle] = useState(edited?.values.title ?? "");
	const [location, setLocation] = useState(edited?.values.location ?? "");
	const [meetingUrl, setMeetingUrl] = useState(edited?.values.meetingUrl ?? "");
	const [guests, setGuests] = useState<MailAddress[]>(
		() => edited?.guests?.map((guest) => ({ name: guest.name, address: guest.email })) ?? [],
	);
	// Null until the accounts are read, so the field is not switched off for a moment.
	const [hasAccount, setHasAccount] = useState<boolean | null>(null);
	// The events that are saved and whose invitation did not go, so a second press only mails.
	const [unsent, setUnsent] = useState<string[] | null>(null);
	const [times, setTimes] = useState<Times>(initial);
	const [dueTime, setDueTime] = useState("");
	const [recurrence, setRecurrence] = useState<RecurrenceValue>(edited?.values.recurrence ?? { mode: "none" });
	const [reminderRepeat, setReminderRepeat] = useState<RecurrencePattern>("once");
	// Undefined until a person picks: until then the client is the one the
	// window was opened from, or the client of the project it was opened from.
	const [clientChoice, setClientChoice] = useState<string | null | undefined>(edited ? edited.values.clientId : undefined);
	const [projectId, setProjectId] = useState<string | null>(edited ? edited.values.projectId : (prefill.projectId ?? null));
	const [madeClients, setMadeClients] = useState<ComboboxOption[]>([]);
	const [madeProjects, setMadeProjects] = useState<(ComboboxOption & { clientId: string })[]>([]);
	// While the client list is open the client field takes the whole row, as
	// frame 184:142 draws it, and the project field comes back after.
	const [choosingClient, setChoosingClient] = useState(false);
	const [notes, setNotes] = useState(edited?.values.notes ?? "");
	const [remoteCalendarId, setRemoteCalendarId] = useState<string | null>(edited?.values.remoteCalendarId ?? null);
	const [titleError, setTitleError] = useState<string | null>(null);
	const [timeError, setTimeError] = useState<string | null>(null);
	const [error, setError] = useState<string | null>(null);
	const [busy, setBusy] = useState(false);

	useEffect(() => {
		titleRef.current?.focus();
	}, []);

	useEffect(() => {
		let cancelled = false;
		window.juno.mail.accounts
			.list()
			.then((accounts) => {
				if (!cancelled) setHasAccount(accounts.length > 0);
			})
			.catch(() => undefined);
		return () => {
			cancelled = true;
		};
	}, []);

	const prefillClientId =
		prefill.clientId ?? lists.projects.find((project) => project.id === prefill.projectId)?.clientId ?? null;
	const clientId = clientChoice !== undefined ? clientChoice : prefillClientId;

	// One occurrence keeps the series' repeat, all day, client and project.
	const singleOccurrence = edited?.scope === "this" && edited.event.rrule !== null;

	const clientOptions = useMemo<ComboboxOption[]>(() => {
		const listed = [...lists.clients.map((client) => ({ id: client.id, label: client.name, meta: client.city })), ...madeClients];
		// An event may belong to a client the list no longer offers.
		const own = edited?.event;
		if (own?.clientId && own.clientName && !listed.some((option) => option.id === own.clientId)) {
			listed.push({ id: own.clientId, label: own.clientName, meta: null });
		}
		return listed;
	}, [lists.clients, madeClients, edited]);
	const clientName = clientOptions.find((option) => option.id === clientId)?.label ?? null;

	const projectOptions = useMemo<ComboboxOption[]>(() => {
		if (!clientId) return [];
		const listed = [
			...lists.projects
				.filter((project) => project.clientId === clientId)
				.map((project) => ({ id: project.id, label: project.name, meta: project.status?.label ?? null })),
			...madeProjects.filter((project) => project.clientId === clientId),
		];
		const own = edited?.event;
		if (own?.projectId && own.projectName && own.clientId === clientId && !listed.some((option) => option.id === own.projectId)) {
			listed.push({ id: own.projectId, label: own.projectName, meta: null });
		}
		return listed;
	}, [clientId, lists.projects, madeProjects, edited]);

	function chooseClient(next: string | null) {
		setClientChoice(next);
		// A project belongs to its client, so it cannot outlive a change of client.
		if (next !== clientId) setProjectId(null);
	}

	async function makeClient(name: string) {
		setError(null);
		try {
			const client = await window.juno.clients.create({ name });
			setMadeClients((current) => [...current, { id: client.id, label: client.name, meta: null }]);
			chooseClient(client.id);
		} catch (cause: unknown) {
			setError(`Could not make the client ${name}. ${messageOf(cause)}`);
		}
	}

	async function makeProject(name: string) {
		if (!clientId) return;
		setError(null);
		try {
			const project = await window.juno.projects.create({ name, clientId });
			setMadeProjects((current) => [...current, { id: project.id, label: project.name, meta: null, clientId }]);
			setProjectId(project.id);
		} catch (cause: unknown) {
			setError(`Could not make the project ${name}. ${messageOf(cause)}`);
		}
	}

	/** Moving the start drags the end along, keeping the length. */
	function moveStart(patch: { startDate?: string; startTime?: string }) {
		setTimes((current) => {
			const next = { ...current, ...patch };
			if (current.allDay || !current.startTime || !current.endTime) {
				const days = Math.max(0, daysBetween(current.startDate, current.endDate));
				return { ...next, endDate: addDays(next.startDate, days) };
			}
			const length = localMinutesBetween(
				joinLocal(current.startDate, current.startTime),
				joinLocal(current.endDate, current.endTime),
			);
			const end = addLocalMinutes(joinLocal(next.startDate, next.startTime || "00:00"), Math.max(0, length));
			return { ...next, endDate: dateOf(end), endTime: timeOf(end) };
		});
	}

	/** Whether what guests are told about differs from the event as it was read. */
	function toldChanged(): boolean {
		if (!edited) return true;
		const before = edited.values;
		const rule = (values: RecurrenceValue) => ruleOf(values, `${times.startDate}T${times.startTime}`, times.allDay);
		return (
			// A split always makes a new series, which nobody has been sent.
			(edited.scope === "following" && edited.event.rrule !== null) ||
			// Saving moves it into this computer's zone.
			(!singleOccurrence && !times.allDay && edited.event.timezone !== machineTimeZone()) ||
			title.trim() !== before.title ||
			location.trim() !== before.location ||
			meetingUrl.trim() !== before.meetingUrl ||
			times.allDay !== before.allDay ||
			times.startDate !== before.startDate ||
			times.endDate !== before.endDate ||
			(!times.allDay && (times.startTime !== before.startTime || times.endTime !== before.endTime)) ||
			rule(recurrence) !== rule(before.recurrence)
		);
	}

	/** True when a guest has not been sent the version that saving would leave. */
	const needsInvite =
		hasAccount === true &&
		guests.length > 0 &&
		(toldChanged() ||
			guests.some(
				(guest) =>
					!edited?.guests?.some(
						(known) =>
							known.email === guest.address &&
							known.invitedSequence !== null &&
							known.invitedSequence >= edited.event.sequence,
					),
			));

	/** Sets the guests of the first event, then mails every one of them that has somebody behind. */
	async function sendInvitations(ids: string[]) {
		try {
			await storeGuests(ids[0]!);
			for (const id of ids) {
				const stored = await window.juno.calendar.get(id);
				const list = await window.juno.calendar.attendees.list(id);
				const behind = list.some(
					(guest) => guest.invitedSequence === null || guest.invitedSequence < (stored?.sequence ?? 0),
				);
				if (behind) await window.juno.calendar.invite(id);
			}
			await window.juno.window.closeNewRecord(true);
		} catch (cause: unknown) {
			setUnsent(ids);
			setError(`The event is saved, but the invitation did not go. ${messageOf(cause)}`);
			setBusy(false);
		}
	}

	async function storeGuests(eventId: string) {
		if (singleOccurrence) return;
		await window.juno.calendar.attendees.set(
			eventId,
			guests.map((guest) => ({ email: guest.address, name: guest.name })),
		);
	}

	async function saveEvent(trimmed: string) {
		const { startDate, startTime, endDate, endTime, allDay } = times;
		if (!allDay && (startTime.length === 0 || endTime.length === 0)) {
			setTimeError("Choose when it starts and ends.");
			return;
		}
		const startLocal = allDay ? startDate : joinLocal(startDate, startTime);
		// An all-day end is exclusive in storage and inclusive on the form.
		const endLocal = allDay ? addDays(endDate, 1) : joinLocal(endDate, endTime);
		if (localMinutesBetween(startLocal, endLocal) < (allDay ? 1 : 0)) {
			setTimeError("The end is before the start.");
			return;
		}
		setTimeError(null);
		setBusy(true);
		if (edited) {
			const values = { ...times, title: trimmed, recurrence, location, meetingUrl, notes, clientId, projectId, remoteCalendarId };
			try {
				const saved = await saveEventEdit(edited, values, startLocal, endLocal);
				if (needsInvite) {
					// A split leaves the old series shorter, which its guests are told too.
					await sendInvitations(saved.id === edited.event.id ? [saved.id] : [saved.id, edited.event.id]);
					return;
				}
				await storeGuests(saved.id);
				await window.juno.window.closeNewRecord(true);
			} catch (cause: unknown) {
				setError(`Could not save this event. ${messageOf(cause)}`);
				setBusy(false);
			}
			return;
		}
		const input: CalendarEventInput = {
			title: trimmed,
			allDay,
			startLocal,
			endLocal,
			timezone: machineTimeZone(),
			rrule: ruleOf(recurrence, startLocal, allDay),
			location: location.trim() || null,
			meetingUrl: meetingUrl.trim() || null,
			notes: notes.trim() || null,
			clientId,
			projectId,
			remoteCalendarId,
		};
		try {
			const saved = await window.juno.calendar.create(input);
			if (needsInvite) {
				await sendInvitations([saved.id]);
				return;
			}
			await window.juno.window.closeNewRecord(true);
		} catch (cause: unknown) {
			setError(`Could not save this event. ${messageOf(cause)}`);
			setBusy(false);
		}
	}

	async function saveReminder(trimmed: string) {
		setTimeError(null);
		setBusy(true);
		// dueOn stays a YYYY-MM-DD string. A Date round trip would move it by a zone offset.
		const input: ReminderInput = {
			title: trimmed,
			dueOn: times.startDate,
			dueTime: dueTime || null,
			notes: notes.trim() || null,
			pattern: reminderRepeat,
			interval: 1,
			leadDays: 0,
			clientId,
			projectId,
		};
		try {
			await window.juno.reminders.create(input);
			await window.juno.window.closeNewRecord(true);
		} catch (cause: unknown) {
			setError(`Could not save this reminder. ${messageOf(cause)}`);
			setBusy(false);
		}
	}

	async function save() {
		if (unsent) {
			setError(null);
			setBusy(true);
			await sendInvitations(unsent);
			return;
		}
		const trimmed = title.trim();
		if (trimmed.length === 0) {
			setTitleError(kind === "event" ? "Enter a title." : "Enter what to be reminded of.");
			titleRef.current?.focus();
			return;
		}
		setTitleError(null);
		setError(null);
		if (kind === "event") await saveEvent(trimmed);
		else await saveReminder(trimmed);
	}

	const event = kind === "event";

	const repeat: EventRepeat = recurrence.mode === "builder" ? recurrence.state.freq : recurrence.mode === "custom" ? "custom" : "";

	function chooseRepeat(next: EventRepeat) {
		if (next === "") setRecurrence({ mode: "none" });
		else if (next === "custom") setRecurrence({ mode: "custom", rrule: "" });
		else {
			const state = recurrence.mode === "builder" ? recurrence.state : DEFAULT_STATE;
			setRecurrence({ mode: "builder", state: { ...state, freq: next } });
		}
	}

	const editingTitle = !edited
		? null
		: singleOccurrence
			? "Edit this occurrence"
			: edited.scope === "following"
				? "Edit this and following occurrences"
				: edited.event.rrule
					? "Edit all occurrences"
					: "Edit event";

	return (
		<RecordWindow
			title={editingTitle ?? (event ? "New event" : "New reminder")}
			saveLabel={
				unsent
					? "Send invitation"
					: event && needsInvite
						? "Save and invite"
						: edited
							? "Save"
							: event
								? "Save event"
								: "Save reminder"
			}
			busy={busy}
			error={error ?? lists.error}
			madeAlongside={unsent !== null || madeClients.length > 0 || madeProjects.length > 0}
			onSubmit={() => void save()}
		>
			<div className="flex flex-col gap-6">
				<div className="flex flex-col gap-2">
					<div className="flex items-center gap-4">
						<input
							ref={titleRef}
							type="text"
							aria-label="Title"
							aria-invalid={titleError ? true : undefined}
							placeholder={event ? "Add a title" : "What to be reminded of"}
							value={title}
							onChange={(change) => setTitle(change.target.value)}
							className={`${FIELD} h-11 min-w-0 flex-1 pr-2.5 pl-3 text-lg${titleError ? " !border-[var(--risk)]" : ""}`}
						/>
						{edited ? null : <Segmented label="Kind" size="tall" options={KINDS} value={kind} onChange={setKind} />}
					</div>
					{titleError ? <p className="text-sm text-[var(--risk)]">{titleError}</p> : null}
					{event ? <LocationField value={location} onChange={setLocation} /> : null}
					{event ? (
						<MeetingLinkField value={meetingUrl} onChange={setMeetingUrl} disabled={singleOccurrence} />
					) : null}
				</div>

				<div className="flex flex-col gap-2">
					{event ? (
						<>
							<div className="flex justify-end">
								<button
									type="button"
									aria-pressed={times.allDay}
									disabled={singleOccurrence}
									onClick={() => setTimes((current) => ({ ...current, allDay: !current.allDay }))}
									className={[
										"flex h-9 w-40 items-center justify-center gap-2 rounded-[var(--radius-sm)] border text-base font-[var(--weight-medium)] transition-colors duration-[var(--duration-fast)] ease-[var(--ease)] disabled:opacity-50",
										times.allDay
											? "border-[var(--accent)] bg-[var(--accent)] text-[var(--accent-ink)] hover:bg-[var(--accent-hover)]"
											: "border-[var(--line-strong)] bg-[var(--surface)] text-[var(--ink)] hover:bg-[var(--hover)]",
									].join(" ")}
								>
									<Icon name="calendar" />
									All day
								</button>
							</div>
							<LabelledRow label="Starts">
								<DateField
									label="Starts on"
									value={times.startDate}
									onChange={(startDate) => moveStart({ startDate })}
									invalid={timeError !== null}
								/>
								{times.allDay ? null : (
									<TimeField
										label="Starts at"
										value={times.startTime}
										onChange={(startTime) => moveStart({ startTime })}
										invalid={timeError !== null}
									/>
								)}
							</LabelledRow>
							<LabelledRow label="Ends">
								<DateField
									label="Ends on"
									value={times.endDate}
									onChange={(endDate) => setTimes((current) => ({ ...current, endDate }))}
									invalid={timeError !== null}
								/>
								{times.allDay ? null : (
									<TimeField
										label="Ends at"
										value={times.endTime}
										onChange={(endTime) => setTimes((current) => ({ ...current, endTime }))}
										invalid={timeError !== null}
									/>
								)}
							</LabelledRow>
							<div className="flex justify-end">
								<RepeatSelect
									value={repeat}
									onChange={chooseRepeat}
									options={edited ? EDIT_REPEATS : EVENT_REPEATS}
									disabled={singleOccurrence}
								/>
							</div>
							{edited && recurrence.mode !== "none" ? (
								<LabelledRow>
									<div className="min-w-0 flex-1">
										<RecurrenceEditor
											value={recurrence}
											onChange={setRecurrence}
											startLocal={
												times.allDay
													? times.startDate
													: joinLocal(times.startDate, times.startTime || "00:00")
											}
											disabled={singleOccurrence}
										/>
									</div>
								</LabelledRow>
							) : null}
							{singleOccurrence ? (
								<p className="text-sm text-[var(--ink-muted)]">The repeat rule and client belong to the whole series.</p>
							) : null}
							<CalendarSelect value={remoteCalendarId} onChange={setRemoteCalendarId} disabled={singleOccurrence} />
						</>
					) : (
						<>
							<LabelledRow label="Due">
								<DateField
									label="Due on"
									value={times.startDate}
									onChange={(startDate) => moveStart({ startDate })}
								/>
								<TimeField label="Due at" value={dueTime} onChange={setDueTime} emptyLabel="No time" />
							</LabelledRow>
							<div className="flex justify-end">
								<RepeatSelect value={reminderRepeat} onChange={setReminderRepeat} options={REMINDER_REPEATS} />
							</div>
						</>
					)}
					{timeError ? <p className="text-sm text-[var(--risk)]">{timeError}</p> : null}
				</div>

				<LabelledRow label="Client" htmlFor={clientInputId}>
					<div className="min-w-0 flex-1">
						<Combobox
							id={clientInputId}
							label="Client"
							options={clientOptions}
							value={clientId}
							onChange={chooseClient}
							placeholder="No client"
							searchPlaceholder="Search clients"
							noneLabel="No client"
							createLabel={(typed) => `New client "${typed}"`}
							onCreate={makeClient}
							onOpenChange={setChoosingClient}
							disabled={singleOccurrence}
							avatars
						/>
					</div>
					{clientId && clientName && !choosingClient ? (
						<div className="min-w-0 flex-1">
							<Combobox
								label="Project"
								options={projectOptions}
								value={projectId}
								onChange={setProjectId}
								placeholder="No project"
								searchPlaceholder={`Search ${possessive(clientName)} projects`}
								noneLabel="No project"
								createLabel={() => `New project for ${clientName}`}
								onCreate={makeProject}
								disabled={singleOccurrence}
								avatars
							/>
						</div>
					) : null}
				</LabelledRow>

				<LabelledRow label="Notes" htmlFor={notesId}>
					<MarkdownEditor id={notesId} value={notes} onChange={setNotes} rows={3} toolbar />
				</LabelledRow>

				{event ? (
					<LabelledRow label="Guests" htmlFor={guestsId}>
						<div className="min-w-0 flex-1">
							<RecipientField
								id={guestsId}
								label="Guests"
								hideLabel
								value={guests}
								onChange={setGuests}
								disabled={singleOccurrence || hasAccount === false}
								help={
									hasAccount === false
										? "Add a mail account to invite guests."
										: singleOccurrence
											? "Guests belong to the whole series."
											: "They get an invitation by mail when you save, with the notes in it."
								}
							/>
						</div>
					</LabelledRow>
				) : null}
			</div>
		</RecordWindow>
	);
}
