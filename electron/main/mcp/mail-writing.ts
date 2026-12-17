import * as writing from "../services/mail-writing";
import type { MailLineSpacing } from "../../shared/types";
import type { ToolDescriptor } from "./types";

/**
 * How the owner lays out a mail as it is typed. Reading it tells an agent how
 * to space the paragraphs of a draft so it looks like the owner wrote it.
 */
export const mailWritingTools: ToolDescriptor[] = [
	{
		name: "mail.writing.get",
		title: "How mail is laid out",
		description:
			"The owner's line spacing in the composer. spaced: an empty line between paragraphs. " +
			"close: one line after the other with no gap. Lay out a draft the same way.",
		readOnly: true,
		requiresConfirmation: false,
		inputSchema: { type: "object", properties: {}, additionalProperties: false },
		handler: async () => writing.get(),
	},
	{
		name: "mail.writing.update",
		title: "Change how mail is laid out",
		description: "Sets what Enter does in the composer. Messages already written keep their layout.",
		readOnly: false,
		requiresConfirmation: true,
		inputSchema: {
			type: "object",
			properties: {
				line_spacing: {
					type: "string",
					enum: ["spaced", "close"],
					description: "spaced leaves an empty line between paragraphs, close goes to the next line.",
				},
			},
			required: ["line_spacing"],
			additionalProperties: false,
		},
		handler: async (args) => writing.update({ lineSpacing: args.line_spacing as MailLineSpacing }),
	},
];

export default mailWritingTools;
