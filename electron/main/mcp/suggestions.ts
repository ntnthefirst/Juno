import * as suggestions from "../services/suggestions";
import type { ToolDescriptor } from "./types";

export const suggestionTools: ToolDescriptor[] = [
	{
		name: "suggestions.list",
		title: "List suggestions for a message",
		description:
			"What Juno would offer under this message, each with a headline and question: a calendar event from its day and time, or a project named in it. Listing changes nothing; act with calendar.create_event or mail.threads.link_project. Empty when none, dismissed or the source is off.",
		readOnly: true,
		requiresConfirmation: false,
		inputSchema: {
			type: "object",
			properties: { message_id: { type: "string", description: "A message id, from mail.threads.get." } },
			required: ["message_id"],
			additionalProperties: false,
		},
		handler: async (args) => suggestions.forMessage(String(args.message_id)),
	},
];
