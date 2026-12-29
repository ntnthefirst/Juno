import { useState, type ReactNode } from "react";
import type { CalendarEvent } from "@shared/types";
import { TellGuestsDialog } from "./TellGuestsDialog";

type Question = { title: string; answer: (tell: boolean | null) => void };

/**
 * The guests' side of deleting an event. `ask` gives false at once when nobody
 * was invited, the person's answer when somebody was, and null when they close
 * the question, which keeps the event. `tell` mails what the deletion did: a
 * cancellation when the event is gone, an update when part of a series stays.
 */
export function useTellGuests(): {
	ask: (eventId: string, title: string) => Promise<boolean | null>;
	tell: (removed: CalendarEvent) => Promise<void>;
	dialog: ReactNode;
} {
	const [question, setQuestion] = useState<Question | null>(null);

	async function ask(eventId: string, title: string): Promise<boolean | null> {
		const guests = await window.juno.calendar.attendees.list(eventId);
		if (!guests.some((guest) => guest.invitedSequence !== null)) return false;
		return new Promise((resolve) => {
			setQuestion({
				title,
				answer: (tell) => {
					setQuestion(null);
					resolve(tell);
				},
			});
		});
	}

	async function tell(removed: CalendarEvent): Promise<void> {
		if (removed.deletedAt) await window.juno.calendar.cancelInvitation(removed.id);
		else await window.juno.calendar.invite(removed.id);
	}

	const dialog = question ? (
		<TellGuestsDialog title={question.title} onAnswer={question.answer} onClose={() => question.answer(null)} />
	) : null;

	return { ask, tell, dialog };
}
