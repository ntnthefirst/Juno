import { useEffect, useState } from "react";
import type { AttendeeStatus, EventAttendee } from "@shared/types";

type GuestListProps = {
	eventId: string;
};

const ANSWERS: Record<AttendeeStatus, { label: string; tone: string }> = {
	accepted: { label: "Accepted", tone: "border-transparent bg-[var(--ok-soft)] text-[var(--ok)]" },
	declined: { label: "Declined", tone: "border-transparent bg-[var(--risk-soft)] text-[var(--risk)]" },
	tentative: { label: "Maybe", tone: "border-transparent bg-[var(--warn-soft)] text-[var(--warn)]" },
	"needs-action": { label: "No answer yet", tone: "border-[var(--line)] text-[var(--ink-muted)]" },
};

/** The guests of an event with what each answered. Nothing is drawn for an event without any. */
export function GuestList({ eventId }: GuestListProps) {
	const [read, setRead] = useState<{ eventId: string; guests: EventAttendee[] } | null>(null);

	useEffect(() => {
		let cancelled = false;
		window.juno.calendar.attendees
			.list(eventId)
			.then((guests) => {
				if (!cancelled) setRead({ eventId, guests });
			})
			.catch(() => undefined);
		return () => {
			cancelled = true;
		};
	}, [eventId]);

	if (read?.eventId !== eventId || read.guests.length === 0) return null;

	return (
		<div className="flex gap-4 py-1.5 text-dense">
			<span className="w-24 shrink-0 text-[var(--ink-muted)]">Guests</span>
			<ul className="flex min-w-0 flex-1 flex-col gap-1.5">
				{read.guests.map((guest) => (
					<li key={guest.id} className="flex items-center justify-between gap-2">
						<span className="min-w-0 truncate" title={guest.email}>
							{guest.name ?? guest.email}
						</span>
						<span
							className={`shrink-0 rounded-[var(--radius-sm)] border px-1.5 text-micro whitespace-nowrap ${ANSWERS[guest.status].tone}`}
						>
							{ANSWERS[guest.status].label}
						</span>
					</li>
				))}
			</ul>
		</div>
	);
}
