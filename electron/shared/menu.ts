/**
 * The right-click menus, as the renderer and the main process agree on them.
 *
 * The renderer sends a kind and a record id. It never sends a list of items,
 * so a script running in the page cannot invent a menu: what is offered is
 * decided in the main process from the record itself. What comes back is
 * either nothing, a note that the main process did the work, or the name of
 * something the screen has to do because only the screen can (open a form,
 * go to a record, ask first).
 */

/** The kinds drawn in the design's Context Menu set. */
export const MENU_KINDS = [
	"reminder",
	"event",
	"client",
	"file",
	"mail",
	"blank",
	"project",
	"add",
	"block",
	"outbox",
	/** A card in the Start from list of styled mail: an earlier mail, or a saved design. */
	"styled",
	/** An attachment of a received mail, in the reader. */
	"attachment",
] as const;
export type MenuKind = (typeof MENU_KINDS)[number];

/** A blank area is named by the screen it is on, so the menu can start with what belongs there. */
export const BLANK_AREAS = ["overview", "reminders", "calendar", "clients", "projects", "mail", "documents"] as const;
export type BlankArea = (typeof BLANK_AREAS)[number];

/** The two block menus in the composer toolbar. */
export const BLOCK_KINDS = ["intro", "outro"] as const;

/**
 * A small fixed vocabulary that lets one kind show a variant. Anything else is
 * refused, so this is not a way to pass free text into the main process.
 *
 * - `deadline`: an event-kind chip that is really a project deadline.
 * - `trash`: a mail row that is already in the trash.
 * - `detail`: a project menu opened from the record's own page, or a styled mail card that is the one shown wide.
 * - `unread`: the mail list, with a folder open that has unread mail in it.
 * - `reader`: a conversation's own "..." button, which acts on the message in view.
 * - `subscription`: an event-kind chip from a calendar subscription, which is read only.
 * - `untrusted`: an attachment whose sender is not trusted, which is previewed and kept but not opened in its app.
 * - `several`: a row that is one of several selected, so the menu acts on all of them.
 * - `several-trash`: the same in the trash of a mailbox, where deleting is for good.
 */
export const MENU_CONTEXTS = ["deadline", "trash", "detail", "unread", "reader", "subscription", "untrusted", "several", "several-trash"] as const;
export type MenuContext = (typeof MENU_CONTEXTS)[number];

export type MenuRequest = {
	kind: MenuKind;
	/** The record id. For `blank` the area, for `block` intro or outro. */
	id: string;
	context?: MenuContext | null;
	/** For `mail`: the message in view, or the one the row stands for. The registry checks it is in the conversation. */
	messageId?: string | null;
	/** Where the menu opens, in the window's own coordinates. */
	x: number;
	y: number;
};

/** What the screen is asked to do. The main process performs the rest itself. */
export const MENU_ACTIONS = [
	"open",
	"edit",
	"delete",
	"delete-forever",
	"complete",
	"reopen",
	"snooze",
	"open-link",
	"move-to-client",
	"new-note",
	"mark-read",
	"mark-unread",
	"flag",
	"unflag",
	"archive",
	"move",
	"junk",
	"link",
	"change-folder",
	"run-start",
	"stop-start",
	"new-event",
	"new-reminder",
	"new-client",
	"new-project",
	"new-page",
	"new-message",
	"send-mail",
	"retry",
	"use-copy",
	"show-wide",
	"remove-from-list",
	"unlink-client",
	"file-project",
	"unfile-project",
	"copy-address",
	"keep-document",
	// Snoozing a conversation (decision 117). The first only opens its list.
	"snooze-menu",
	"snooze-later-today",
	"snooze-tomorrow-morning",
	"snooze-next-week",
	"snooze-pick",
	"wake-conversation",
	"send-file",
	"send-accountant",
	"reply",
	"forward",
	"sync",
	"select-all",
	"mark-all-read",
	"toggle-styled-mail",
	"add-mail",
	"add-time",
	"add-event",
	"add-file",
	"edit-block",
	"new-block",
	"manage-blocks",
	"preview",
	"copy-to",
	"move-to",
	"rename",
	"convert-pdf",
	"sign",
	"add-files",
	"save-as",
	"save-to-place",
	"save-all-to-place",
	"save-to",
	"add-to-project-files",
	"open-document",
	"copy",
	"paste",
	"duplicate",
] as const;
export type MenuAction = (typeof MENU_ACTIONS)[number];

/** What the main process does itself, through the same services the buttons use. */
export const MENU_MAIN_ACTIONS = ["snooze-tomorrow", "open-in-default-app", "open-folder", "copy-path", "duplicate-event", "archive-client", "download-file"] as const;
export type MenuMainAction = (typeof MENU_MAIN_ACTIONS)[number];

export type MenuOutcome =
	/** Dismissed, or the kind has nothing to offer. */
	| { type: "none" }
	/** The main process did it. The screen reloads and may show the note. */
	| { type: "done"; message?: string }
	/** The main process did it and nothing on screen changed. The screen shows the note and reads nothing again. */
	| { type: "notice"; message: string }
	/** It could not be done, in words worth showing. */
	| { type: "failed"; message: string }
	/** Only the screen can do this one. */
	| { type: "ui"; action: MenuAction };

/**
 * The glyphs a native menu can show beside a label. Each is also an `IconName`
 * in the renderer, which draws them to small pictures and hands them over
 * (`menu.setIcons`), because the platform menu takes a bitmap and the main
 * process has no icon set of its own.
 */
export const MENU_ICONS = [
	"add",
	"archive",
	"attachment",
	"calendar",
	"check",
	"clients",
	"copy",
	"documents",
	"edit",
	"export",
	"external",
	"flag",
	"folder-add",
	"folder-open",
	"forward",
	"import",
	"junk",
	"link",
	"mail",
	"move-right",
	"note",
	"panel",
	"play",
	"projects",
	"read",
	"reminders",
	"remove",
	"reply",
	"sign",
	"stop",
	"sync",
	"templates",
	"undo",
	"visible",
] as const;
export type MenuIcon = (typeof MENU_ICONS)[number];

/** Pictures as PNG data URLs, one per glyph, drawn in the colour of the menu text. */
export type MenuIconSet = Partial<Record<MenuIcon, string>>;

const ICON_LIMIT = 24_000;

/** Keeps what is a known glyph and a small PNG, and drops the rest. */
export function parseMenuIcons(raw: unknown): MenuIconSet {
	if (typeof raw !== "object" || raw === null) throw new Error("Those menu pictures were not understood.");
	const out: MenuIconSet = {};
	for (const name of MENU_ICONS) {
		const value = (raw as Record<string, unknown>)[name];
		if (typeof value === "string" && value.length <= ICON_LIMIT && value.startsWith("data:image/png;base64,")) {
			out[name] = value;
		}
	}
	return out;
}

/** One line of a menu, before it is drawn. */
export type MenuEntry = {
	id: MenuAction | MenuMainAction;
	label: string;
	icon?: MenuIcon;
	/** Shown beside the label only where the key really does the thing. */
	accelerator?: string;
	danger?: boolean;
	separatorBefore?: boolean;
	/** A list behind this item. Choosing from it is what counts; the item itself does nothing. */
	submenu?: MenuEntry[];
};

const ID_LIMIT = 200;

/**
 * Checks what arrived over the channel. The renderer is trusted to be Juno's
 * own page and still not to have sent anything well formed.
 */
export function parseMenuRequest(raw: unknown): MenuRequest {
	if (typeof raw !== "object" || raw === null) throw new Error("That menu request was not understood.");
	const { kind, id, context, messageId, x, y } = raw as Record<string, unknown>;
	if (typeof kind !== "string" || !(MENU_KINDS as readonly string[]).includes(kind)) {
		throw new Error("That kind of menu does not exist.");
	}
	if (typeof id !== "string" || id.length === 0 || id.length > ID_LIMIT) {
		throw new Error("That menu request has no record.");
	}
	if (context != null && (typeof context !== "string" || !(MENU_CONTEXTS as readonly string[]).includes(context))) {
		throw new Error("That menu context does not exist.");
	}
	if (messageId != null && (typeof messageId !== "string" || messageId.length === 0 || messageId.length > ID_LIMIT)) {
		throw new Error("That menu request names no message.");
	}
	if (typeof x !== "number" || typeof y !== "number" || !Number.isFinite(x) || !Number.isFinite(y)) {
		throw new Error("That menu request has no position.");
	}
	return {
		kind: kind as MenuKind,
		id,
		context: (context as MenuContext | null | undefined) ?? null,
		messageId: (messageId as string | null | undefined) ?? null,
		x: Math.round(x),
		y: Math.round(y),
	};
}
