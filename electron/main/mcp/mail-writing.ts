import * as writing from "../services/mail-writing";
import type { MailWritingSettings } from "../../shared/types";
import type { ToolDescriptor } from "./types";

/**
 * How the owner lays out and checks a mail as it is typed. Reading it tells an
 * agent how to space the paragraphs of a draft so it looks like the owner
 * wrote it.
 */
export const mailWritingTools: ToolDescriptor[] = [
	{
		name: "mail.writing.get",
		title: "How mail is laid out",
		description:
			"The owner's composer settings. line_spacing spaced: an empty line between paragraphs; " +
			"close: one line after the other. Lay out a draft the same way. Also whether spelling is checked, " +
			"in which languages (nl, en) and whether each message is checked in the one it is written in.",
		readOnly: true,
		requiresConfirmation: false,
		inputSchema: { type: "object", properties: {}, additionalProperties: false },
		handler: async () => writing.get(),
	},
	{
		name: "mail.writing.update",
		title: "Change how mail is laid out",
		description:
			"Changes the composer settings given and keeps the rest. Messages already written keep their layout.",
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
				spell_check: { type: "boolean", description: "Underline words the dictionaries do not know." },
				spell_languages: {
					type: "array",
					items: { type: "string", enum: ["nl", "en"] },
					minItems: 1,
					description: "The languages a message may be in. At least one.",
				},
				detect_language: {
					type: "boolean",
					description: "Check each message in the language it is written in, not in all at once.",
				},
			},
			additionalProperties: false,
		},
		handler: async (args) => {
			const patch: Partial<MailWritingSettings> = {};
			if (args.line_spacing !== undefined) patch.lineSpacing = args.line_spacing as MailWritingSettings["lineSpacing"];
			if (args.spell_check !== undefined) patch.spellCheck = args.spell_check as boolean;
			if (args.spell_languages !== undefined) {
				patch.spellLanguages = args.spell_languages as MailWritingSettings["spellLanguages"];
			}
			if (args.detect_language !== undefined) patch.detectLanguage = args.detect_language as boolean;
			return writing.update(patch);
		},
	},
	{
		name: "mail.writing.words",
		title: "Words added to the dictionary",
		description: "The words the owner taught the spell checker, so they are not underlined.",
		readOnly: true,
		requiresConfirmation: false,
		inputSchema: { type: "object", properties: {}, additionalProperties: false },
		handler: async () => writing.words(),
	},
	{
		name: "mail.writing.add_word",
		title: "Add a word to the dictionary",
		description: "Teaches the spell checker one word, such as a client's name. Returns every added word.",
		readOnly: false,
		requiresConfirmation: true,
		inputSchema: {
			type: "object",
			properties: { word: { type: "string", description: "One word, no spaces, up to 64 characters." } },
			required: ["word"],
			additionalProperties: false,
		},
		handler: async (args) => writing.addWord(args.word as string),
	},
	{
		name: "mail.writing.remove_word",
		title: "Remove a word from the dictionary",
		description: "Takes back a word the owner added, so it is underlined again. Returns every added word.",
		readOnly: false,
		requiresConfirmation: true,
		inputSchema: {
			type: "object",
			properties: { word: { type: "string", description: "A word from mail.writing.words." } },
			required: ["word"],
			additionalProperties: false,
		},
		handler: async (args) => writing.removeWord(args.word as string),
	},
];

export default mailWritingTools;
