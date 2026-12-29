/**
 * What each right-click menu offers.
 *
 * One registry for every kind, in the main process, built from the record the
 * menu was opened on. The renderer names a kind and an id and nothing else, so
 * a page cannot invent an item, and the rule "an item that does not apply is
 * left out, not greyed" is decided here once: a finished reminder offers
 * Reopen where an open one offers Complete.
 *
 * This file only decides what is on the menu. Choosing an item either hands
 * a named action back to the screen, or is done by `menu-actions.ts`.
 *
 * Accelerators are listed only where the key really does that thing today.
 * A shortcut printed on a menu that does nothing is worse than none.
 */
import { and, eq, isNull } from "drizzle-orm";
import type { BlankArea, MenuEntry, MenuRequest } from "../../shared/menu";
import { BLANK_AREAS, BLOCK_KINDS } from "../../shared/menu";
import { isOpenableAttachment } from "../../shared/attachment-kind";
import { snoozeChoices } from "../../shared/mail-times";
import { extensionOf } from "../../shared/mime";
import { getDb, type Db } from "../db";
import { referenceItems } from "../db/schema";
import * as calendar from "./calendar";
import * as calendarSubscriptions from "./calendar-subscriptions";
import * as clientEmails from "./client-emails";
import * as clients from "./clients";
import * as clipboard from "./clipboard";
import * as documents from "./documents";
import * as mailDocuments from "./document-mail";
import * as outbox from "./mail-outbox";
import * as mailTemplates from "./mail-templates";
import * as threads from "./mail-threads";
import * as commands from "./project-commands";
import * as runner from "./project-runner";
import * as projects from "./projects";
import * as reminders from "./reminders";

/** What a blank area offers first, because it is what that screen is for. */
const OWN_NEW: Record<BlankArea, MenuEntry | null> = {
	overview: null,
	reminders: { id: "new-reminder", label: "New reminder", icon: "reminders" },
	calendar: { id: "new-event", label: "New event", icon: "calendar" },
	clients: { id: "new-client", label: "New client", icon: "clients" },
	projects: { id: "new-project", label: "New project", icon: "projects" },
	mail: { id: "new-message", label: "New message", icon: "mail" },
	documents: { id: "new-page", label: "New page", icon: "documents" },
};

const EVERYWHERE: MenuEntry[] = [
	{ id: "new-event", label: "New event", icon: "calendar" },
	{ id: "new-reminder", label: "New reminder", icon: "reminders" },
	{ id: "new-client", label: "New client", icon: "clients" },
	{ id: "new-project", label: "New project", icon: "projects" },
];

/** Snooze with its times, or the way back for a conversation that is away. */
function snoozeEntries(snoozedUntil: string | null, at: Date = new Date()): MenuEntry[] {
	if (snoozedUntil) return [{ id: "wake-conversation", label: "Wake now", icon: "undo" }];
	const ids = {
		"later-today": "snooze-later-today",
		tomorrow: "snooze-tomorrow-morning",
		"next-week": "snooze-next-week",
	} as const;
	return [
		{
			id: "snooze-menu",
			label: "Snooze",
			icon: "calendar",
			submenu: [
				...snoozeChoices(at).map((choice) => ({ id: ids[choice.id as keyof typeof ids], label: choice.label })),
				{ id: "snooze-pick", label: "Pick a date...", separatorBefore: true },
			],
		},
	];
}

function blank(area: string, context: MenuRequest["context"]): MenuEntry[] {
	if (!(BLANK_AREAS as readonly string[]).includes(area)) return [];
	// The mail list has things to do to a list that no other screen has.
	if (area === "mail") {
		return [
			{ id: "new-message", label: "New message", icon: "mail" },
			{ id: "sync", label: "Sync now", icon: "sync" },
			{ id: "select-all", label: "Select all", icon: "check", separatorBefore: true },
			...(context === "unread" ? [{ id: "mark-all-read", label: "Mark all read", icon: "read" } as const] : []),
			{ id: "toggle-styled-mail", label: "Styled mail", icon: "templates", separatorBefore: true },
		];
	}
	// A Documents tab's empty space, and Files', fills the place it is in.
	if (area === "documents") {
		const paste = clipboard.canPaste();
		return [
			...(paste ? [{ id: "paste", label: "Paste", icon: "import", accelerator: "CommandOrControl+V" } as const] : []),
			{ id: "new-page", label: "New page", icon: "add", separatorBefore: paste },
			{ id: "add-files", label: "Add files", icon: "import" },
		];
	}
	const own = OWN_NEW[area as BlankArea];
	const rest = EVERYWHERE.filter((entry) => entry.id !== own?.id);
	return own ? [own, ...rest] : rest;
}

function isArchivedStatus(statusId: string | null, db: Db): boolean {
	if (!statusId) return false;
	const row = db
		.select({ key: referenceItems.key })
		.from(referenceItems)
		.where(and(eq(referenceItems.id, statusId), isNull(referenceItems.deletedAt)))
		.get();
	return row?.key === "archived";
}

/** Signing needs a PDF; anything else is converted first (decision 77). */
function isPdfName(fileName: string | null, mediaType: string): boolean {
	return mediaType === "application/pdf" || extensionOf(fileName ?? "") === "pdf";
}

const REMOVE: MenuEntry = { id: "delete", label: "Delete", icon: "remove", danger: true, separatorBefore: true };

/**
 * An attachment in the reader. Docs a company sends go to the job they are
 * about in one click: "Save to" the conversation's project, or its client,
 * with the full place picker one step away. One that is already a document
 * opens that document instead of being offered again. Opening in its own app
 * is left out for a sender who is not trusted, and for a type the main
 * process will not hand to the operating system.
 */
async function attachmentEntries(id: string, context: MenuRequest["context"], db: Db): Promise<MenuEntry[]> {
	const threadId = mailDocuments.threadOfAttachment(id, db);
	if (!threadId) return [];
	const { place, attachments } = await mailDocuments.forThread(threadId, db);
	const self = attachments.find((entry) => entry.attachmentId === id);
	if (!self) return [];
	const canOpen = context !== "untrusted" && isOpenableAttachment(self.fileName);
	const entries: MenuEntry[] = [
		{ id: "preview", label: "Open preview", icon: "visible" },
		...(canOpen ? [{ id: "open", label: "Open", icon: "external" } as const] : []),
		{ id: "save-as", label: "Save as", icon: "export" },
	];
	if (self.document) {
		entries.push({ id: "open-document", label: "Open in documents", icon: "documents", separatorBefore: true });
	} else {
		if (place?.linked) entries.push({ id: "save-to-place", label: `Save to ${place.name}`, icon: "documents", separatorBefore: true });
		entries.push({ id: "save-to", label: "Save to...", icon: "import", separatorBefore: !place?.linked });
	}
	const unsaved = attachments.filter((entry) => entry.messageId === self.messageId && !entry.document);
	if (place?.linked && unsaved.length > 1) {
		entries.push({ id: "save-all-to-place", label: `Save all to ${place.name}`, icon: "documents" });
	}
	if (place?.linked && place.projectId) {
		entries.push({ id: "add-to-project-files", label: `Add to ${place.name} files`, icon: "projects", separatorBefore: true });
	}
	entries.push({ id: "send-accountant", label: "Send to accountant", icon: "forward", separatorBefore: true });
	return entries;
}

/** The items for one menu, in order. Empty when the record is gone or the kind has nothing to say. */
export async function entriesFor(request: MenuRequest, db: Db = getDb()): Promise<MenuEntry[]> {
	const { kind, id, context, messageId } = request;

	switch (kind) {
		case "reminder": {
			const reminder = await reminders.get(id, db);
			if (!reminder) return [];
			const done = reminder.bucket === "done";
			const entries: MenuEntry[] = [
				done ? { id: "reopen", label: "Reopen", icon: "undo" } : { id: "complete", label: "Complete", icon: "check" },
			];
			if (!done) {
				entries.push(
					{ id: "snooze-tomorrow", label: "Snooze until tomorrow", icon: "reminders" },
					{ id: "snooze", label: "Snooze until a date", icon: "calendar" },
				);
			}
			if (reminder.actionUrl && reminder.actionLabel) entries.push({ id: "open-link", label: reminder.actionLabel, icon: "external" });
			entries.push({ id: "edit", label: "Edit", icon: "edit" });
			if (reminder.clientId === null) entries.push({ id: "move-to-client", label: "Move to a client", icon: "clients" });
			entries.push(REMOVE);
			return entries;
		}

		case "event": {
			// A deadline chip is a project's date, so it is edited as the project and
			// clearing it leaves the project alone. Its id is the project's.
			if (context === "deadline") {
				if (!(await projects.get(id, db))) return [];
				return [
					{ id: "open", label: "Open", icon: "external" },
					{ id: "edit", label: "Edit project", icon: "edit" },
					{ id: "delete", label: "Clear deadline", icon: "remove", danger: true, separatorBefore: true },
				];
			}
			// A subscription's event is someone else's calendar, read only: it opens and nothing else.
			if (context === "subscription") {
				if (!(await calendarSubscriptions.getEvent(id, db))) return [];
				return [{ id: "open", label: "Open", icon: "external" }];
			}
			if (!(await calendar.get(id, db))) return [];
			return [
				{ id: "open", label: "Open", icon: "external" },
				{ id: "edit", label: "Edit", icon: "edit" },
				{ id: "duplicate-event", label: "Duplicate", icon: "copy" },
				REMOVE,
			];
		}

		case "client": {
			const client = await clients.get(id, db);
			if (!client) return [];
			// Several selected: only what applies to all of them at once.
			if (context === "several") {
				return [
					{ id: "send-mail", label: "Send a mail", icon: "mail" },
					{ id: "archive", label: "Archive", icon: "archive", separatorBefore: true },
					{ ...REMOVE, accelerator: "Delete" },
				];
			}
			const primary = (await clientEmails.listForClient(id, db)).find((row) => row.isPrimary) ?? null;
			// A record's own page is already open on it, so its menu leaves Open out.
			return [
				...(context === "detail" ? [] : [{ id: "open", label: "Open", icon: "external" } as const]),
				{ id: "edit", label: "Edit", icon: "edit" },
				{ id: "new-project", label: "New project", icon: "projects" },
				{ id: "new-note", label: "New note", icon: "note" },
				...(primary ? [{ id: "send-mail", label: "Send a mail", icon: "mail" } as const] : []),
				...(isArchivedStatus(client.statusId, db)
					? []
					: [{ id: "archive-client", label: "Archive", icon: "archive", separatorBefore: true } as const]),
				REMOVE,
			];
		}

		case "file": {
			const file = await documents.get(id, db);
			if (!file) return [];
			const page = file.sourceKind === "page";
			const latest = file.latestVersion;
			// A file explorer's menu (decision 82): open, the clipboard, then what Juno adds.
			const clip: MenuEntry[] = [
				{ id: "copy", label: "Copy", icon: "copy", accelerator: "CommandOrControl+C", separatorBefore: true },
				...(clipboard.canPaste() ? [{ id: "paste", label: "Paste", icon: "import", accelerator: "CommandOrControl+V" } as const] : []),
				...(page || latest ? [{ id: "duplicate", label: "Duplicate", icon: "templates", accelerator: "CommandOrControl+D" } as const] : []),
			];
			// Several selected: only what applies to all of them at once.
			if (context === "several") {
				return [
					...clip,
					{ id: "copy-to", label: "Copy to", icon: "copy", separatorBefore: true },
					{ id: "move-to", label: "Move to", icon: "move-right" },
					{ id: "send-accountant", label: "Send to accountant", icon: "forward", separatorBefore: true },
					{ ...REMOVE, accelerator: "Delete" },
				];
			}
			const entries: MenuEntry[] = page
				? [{ id: "open", label: "Open", icon: "external", accelerator: "Enter" }]
				: [
						...(latest ? [{ id: "open-in-default-app", label: "Open", icon: "external", accelerator: "Enter" } as const] : []),
						{ id: "preview", label: "Preview", icon: "panel", accelerator: "Space" },
					];
			entries.push(...clip, { id: "rename", label: "Rename", icon: "edit", accelerator: "F2" });
			entries.push(
				{ id: "copy-to", label: "Copy to", icon: "copy", separatorBefore: true },
				{ id: "move-to", label: "Move to", icon: "move-right" },
			);
			if (latest && !page) {
				const pdf = isPdfName(latest.fileName, latest.mediaType);
				if (!pdf) entries.push({ id: "convert-pdf", label: "Convert to PDF", icon: "sync", separatorBefore: true });
				// A specimen is never signed, so it is not offered.
				if (!file.isSpecimen) entries.push({ id: "sign", label: pdf ? "Sign" : "Convert and sign", icon: "sign", separatorBefore: pdf });
				entries.push(
					{ id: "download-file", label: "Download", icon: "export", separatorBefore: true },
					{ id: "send-file", label: "Send by mail", icon: "mail" },
					{ id: "send-accountant", label: "Send to accountant", icon: "forward" },
				);
			}
			entries.push({ ...REMOVE, accelerator: "Delete" });
			return entries;
		}

		case "attachment":
			return attachmentEntries(id, context, db);

		case "mail": {
			const thread = await threads.getThread(id, db);
			if (!thread) return [];
			const { summary } = thread;
			if (context === "several" || context === "several-trash") {
				return [
					{ id: "mark-read", label: "Mark as read", icon: "check" },
					{ id: "mark-unread", label: "Mark as unread", icon: "mail" },
					{ id: "flag", label: "Flag", icon: "flag" },
					{ id: "archive", label: "Archive", icon: "archive", accelerator: "E", separatorBefore: true },
					{ id: "move", label: "Move to", icon: "archive", accelerator: "CommandOrControl+Shift+M" },
					{ id: "junk", label: "Junk", icon: "junk" },
					context === "several-trash"
						? { id: "delete-forever", label: "Delete forever", icon: "remove", danger: true, separatorBefore: true }
						: { id: "delete", label: "Move to trash", icon: "remove", accelerator: "Delete", danger: true, separatorBefore: true },
				];
			}
			// One message is kept, never a whole conversation, so the item needs one
			// that is really in it. A reply still on its way to Sent is not, yet.
			// The three periods say a question follows: where, for one filed under nothing.
			const keep: MenuEntry[] = thread.messages.some((message) => message.id === messageId)
				? [
						{
							id: "keep-document",
							label: summary.projectId || summary.clientId ? "Keep as document" : "Keep as document...",
							icon: "documents",
						},
					]
				: [];
			// The reader's own "..." acts on the message in view, so it leaves out what the list row does to a whole row.
			if (context === "reader") {
				return [
					...snoozeEntries(summary.snoozedUntil),
					{ id: "archive", label: "Archive", icon: "archive" },
					{ id: "mark-unread", label: "Mark unread", icon: "mail" },
					{ id: "move", label: "Move to a folder", icon: "archive" },
					{ id: "junk", label: "Junk", icon: "junk" },
					{ id: "link", label: summary.clientName ? "Change client" : "Link to a client", icon: "link", separatorBefore: true },
					...(summary.clientId ? [{ id: "unlink-client", label: "Unlink client", icon: "link" } as const] : []),
					{ id: "file-project", label: summary.projectId ? "Change project" : "File under a project", icon: "projects" },
					...(summary.projectId ? [{ id: "unfile-project", label: "Take off the project", icon: "projects" } as const] : []),
					...keep,
					{ id: "copy-address", label: "Copy sender address", icon: "copy", separatorBefore: true },
				];
			}
			return [
				{ id: "open", label: "Open", icon: "external" },
				{ id: "reply", label: "Reply", icon: "reply", separatorBefore: true },
				{ id: "forward", label: "Forward", icon: "forward" },
				summary.unreadCount > 0
					? { id: "mark-read", label: "Mark as read", icon: "check", accelerator: "U", separatorBefore: true }
					: { id: "mark-unread", label: "Mark as unread", icon: "mail", accelerator: "U", separatorBefore: true },
				summary.isFlagged
					? { id: "unflag", label: "Clear flag", icon: "flag", accelerator: "S" }
					: { id: "flag", label: "Flag", icon: "flag", accelerator: "S" },
				...(context === "trash" ? [] : snoozeEntries(summary.snoozedUntil)),
				{ id: "archive", label: "Archive", icon: "archive", accelerator: "E", separatorBefore: true },
				{ id: "move", label: "Move to a folder", icon: "archive", accelerator: "M" },
				{ id: "junk", label: "Junk", icon: "junk" },
				{ id: "link", label: summary.clientId ? "Change client link" : "Link to a client", icon: "link", separatorBefore: true },
				...keep,
				context === "trash"
					? { id: "delete-forever", label: "Delete forever", icon: "remove", danger: true, separatorBefore: true }
					: { id: "delete", label: "Move to trash", icon: "remove", accelerator: "Delete", danger: true, separatorBefore: true },
			];
		}

		case "blank":
			return blank(id, context);

		case "project": {
			const project = await projects.get(id, db);
			if (!project) return [];
			if (context === "several") {
				return [
					{ id: "archive", label: "Archive", icon: "archive" },
					{ ...REMOVE, accelerator: "Delete" },
				];
			}
			// Ctrl O and Delete are handled by the project's own page, so they are
			// printed on its menu and nowhere else.
			if (context !== "detail") {
				return [
					{ id: "open", label: "Open", icon: "external" },
					{ id: "open-folder", label: "Open folder", icon: "projects" },
					REMOVE,
				];
			}
			const entries: MenuEntry[] = [
				{ id: "open-folder", label: "Open folder", icon: "projects", accelerator: "CommandOrControl+O" },
				{ id: "copy-path", label: "Copy folder path", icon: "copy" },
				{ id: "change-folder", label: "Change folder", icon: "edit" },
			];
			const [first] = await commands.listForProject(id, db);
			if (first) {
				entries.push(
					runner.isRunning(first.id)
						? { id: "stop-start", label: "Stop start command", icon: "stop" }
						: { id: "run-start", label: "Run start command", icon: "play" },
				);
			}
			if (!isArchivedStatus(project.statusId, db)) {
				entries.push({ id: "archive", label: "Archive", icon: "archive", separatorBefore: true });
			}
			entries.push({ ...REMOVE, accelerator: "Delete", separatorBefore: !entries.some((entry) => entry.separatorBefore) });
			return entries;
		}

		case "add": {
			if (!(await projects.get(id, db))) return [];
			return [
				{ id: "add-mail", label: "Link a mail", icon: "mail" },
				{ id: "add-time", label: "Add time entry", icon: "play" },
				{ id: "add-event", label: "Add calendar event", icon: "calendar" },
				{ id: "add-file", label: "Add file", icon: "attachment" },
			];
		}

		case "outbox": {
			const message = await outbox.get(id, db);
			if (!message) return [];
			// Several unsent messages have one thing in common: they can be deleted.
			if (context === "several") return [{ ...REMOVE, accelerator: "Delete" }];
			// Anything that has not gone out is edited or deleted (decision 78).
			const open = message.state === "sending" || message.state === "sent";
			return [
				open
					? { id: "open", label: "Open", icon: "mail" }
					: { id: "edit", label: "Edit", icon: "edit" },
				...(message.state === "failed" ? [{ id: "retry", label: "Try again", icon: "sync", separatorBefore: true } as const] : []),
				// Delete works on the row in Drafts, so the menu says so.
				...(open ? [] : [{ ...REMOVE, accelerator: "Delete" }]),
			];
		}

		case "styled": {
			// A card of the Start from list: a styled mail, or failing that a saved
			// design. Only a design can be taken out of the list; a mail leaves it
			// when it is deleted where it lives, in Drafts.
			const mail = await outbox.get(id, db);
			const design = mail ? null : await mailTemplates.get(id, db);
			if (!mail?.styled && !design) return [];
			return [
				{ id: "use-copy", label: "Use a copy", icon: "mail" },
				{ id: "show-wide", label: context === "detail" ? "Show narrow" : "Show wide", icon: "templates" },
				...(design
					? [{ id: "remove-from-list", label: "Remove from this list", icon: "remove", separatorBefore: true } as const]
					: []),
			];
		}

		case "block": {
			if (!(BLOCK_KINDS as readonly string[]).includes(id)) return [];
			return [
				{ id: "edit-block", label: `Edit this ${id}`, icon: "edit" },
				{ id: "new-block", label: `New ${id}`, icon: "add" },
				{ id: "manage-blocks", label: "Manage intros and outros", icon: "documents", separatorBefore: true },
			];
		}
	}
}
