/**
 * Guests and invitations for an agent (decision 112).
 *
 * `calendar.invite` and `calendar.cancel_invitation` send mail, so they park
 * like `mail.send` does, with the recipients and the text as the preview. They
 * queue through the outbox; there is no second sender.
 */
import type { EventAttendeeInput } from "../../shared/types";
import * as invitations from "../services/calendar-invitations";
import type { ToolDescriptor } from "./types";

const EVENT_ID = { type: "string" };

const SEND_PROPERTIES = {
	event_id: EVENT_ID,
	account_id: { type: "string", description: "Sender. Default: the first account." },
};

const accountOf = (args: Record<string, unknown>) => (args.account_id ? String(args.account_id) : undefined);

export const calendarInvitationTools: ToolDescriptor[] = [
	{
		name: "calendar.attendees.list",
		title: "List the guests of an event",
		description: "Guests and their answers. invitedSequence below the event's sequence means behind.",
		readOnly: true,
		requiresConfirmation: false,
		inputSchema: {
			type: "object",
			properties: { event_id: EVENT_ID },
			required: ["event_id"],
			additionalProperties: false,
		},
		handler: async (args) => invitations.listAttendees(String(args.event_id)),
	},
	{
		name: "calendar.attendees.set",
		title: "Set the guests of an event",
		description: "Replaces the whole guest list of an event or series. Sends nothing.",
		readOnly: false,
		requiresConfirmation: true,
		inputSchema: {
			type: "object",
			properties: {
				event_id: EVENT_ID,
				guests: {
					type: "array",
					items: {
						type: "object",
						properties: { email: { type: "string" }, name: { type: ["string", "null"] } },
						required: ["email"],
						additionalProperties: false,
					},
				},
			},
			required: ["event_id", "guests"],
			additionalProperties: false,
		},
		handler: async (args) =>
			invitations.setAttendees(String(args.event_id), args.guests as EventAttendeeInput[]),
	},
	{
		name: "calendar.invite",
		title: "Ask to invite the guests",
		description: "Asks to mail the Dutch invitation, with the event's notes, to guests who are behind.",
		readOnly: false,
		requiresConfirmation: true,
		inputSchema: {
			type: "object",
			properties: SEND_PROPERTIES,
			required: ["event_id"],
			additionalProperties: false,
		},
		prepare: (args) => invitations.review("REQUEST", String(args.event_id), accountOf(args)),
		verify: (args, seal) => invitations.verify("REQUEST", String(args.event_id), accountOf(args), seal),
		handler: (args) => invitations.invite(String(args.event_id), accountOf(args)),
	},
	{
		name: "calendar.cancel_invitation",
		title: "Ask to tell the guests it is off",
		description: "Asks to mail invited guests that the event is off. Removes nothing.",
		readOnly: false,
		requiresConfirmation: true,
		inputSchema: {
			type: "object",
			properties: SEND_PROPERTIES,
			required: ["event_id"],
			additionalProperties: false,
		},
		prepare: (args) => invitations.review("CANCEL", String(args.event_id), accountOf(args)),
		verify: (args, seal) => invitations.verify("CANCEL", String(args.event_id), accountOf(args), seal),
		handler: (args) => invitations.cancel(String(args.event_id), accountOf(args)),
	},
];
