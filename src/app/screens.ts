import type { IconName } from "../components/Icon";
import type { ScreenAction } from "../lib/screen-actions";

export type ScreenId =
	| "calendar"
	| "mail"
	| "notes"
	| "files"
	| "clients"
	| "projects"
	| "reminders"
	| "agent";

export type ScreenItem = { id: ScreenId; label: string; icon: IconName };

/** The five places the work happens, switched at the left of the title bar. */
export type ModeId = "mail" | "calendar" | "clients" | "projects" | "files";

/**
 * The modes, in the order the title bar draws them and Ctrl 1 to 5 follows.
 * There is no sidebar: the active mode is a pill at the top left, the others
 * open over the title bar under the pointer. Reminders is the bell, the agent
 * is in the status bar and Settings is a window, so none of them is a mode.
 */
export const MODES: { id: ModeId; label: string; icon: IconName }[] = [
	{ id: "mail", label: "Mail", icon: "mail" },
	{ id: "calendar", label: "Calendar", icon: "calendar" },
	{ id: "clients", label: "Clients", icon: "clients" },
	{ id: "projects", label: "Projects", icon: "projects" },
	{ id: "files", label: "Files", icon: "file" },
];

export function isMode(id: string): id is ModeId {
	return MODES.some((mode) => mode.id === id);
}

export const SCREEN_LABELS: Record<ScreenId, string> = {
	calendar: "Calendar",
	mail: "Mail",
	notes: "Notes",
	files: "Files",
	clients: "Clients",
	projects: "Projects",
	reminders: "Reminders",
	agent: "Agent",
};

const LAST_MODE_KEY = "juno.mode";

/** The mode Juno opens in: the one used last on this machine, Mail the first time. */
export function lastMode(): ModeId {
	try {
		const stored = window.localStorage.getItem(LAST_MODE_KEY);
		if (stored && isMode(stored)) return stored;
	} catch {
		// Storage refused: open in Mail.
	}
	return "mail";
}

export function rememberMode(mode: ModeId): void {
	try {
		window.localStorage.setItem(LAST_MODE_KEY, mode);
	} catch {
		// Not remembered; the next launch opens in Mail.
	}
}

/**
 * What "new" means on each screen: the screen that holds the record being made,
 * and what the command is called. A screen with no entry has nothing to start,
 * and the shortcut does nothing there rather than guessing.
 */
export const NEW_ON: Partial<Record<ScreenId, { screen: ScreenId; label: string }>> = {
	reminders: { screen: "reminders", label: "New reminder" },
	calendar: { screen: "calendar", label: "New event" },
	clients: { screen: "clients", label: "New client" },
	projects: { screen: "projects", label: "New project" },
	mail: { screen: "mail", label: "New message" },
	notes: { screen: "notes", label: "New note" },
	files: { screen: "files", label: "New page" },
};

/** One entry of a New menu. */
export type NewMenuEntry = {
	screen: ScreenId;
	action?: ScreenAction;
	label: string;
	icon: IconName;
	/** A second line under the label, where the choice needs saying. */
	description?: string;
	separatorBefore?: boolean;
};

/**
 * What the New menu offers on a screen that is not a mode (the agent): every
 * record a person starts. Each item does what the same entry in `NEW_ON`
 * does: it asks the screen that owns the record to open its form.
 */
export const NEW_MENU: NewMenuEntry[] = [
	{ screen: "notes", label: "New note", icon: "note" },
	{ screen: "calendar", label: "New event", icon: "calendar" },
	{ screen: "clients", label: "New client", icon: "clients" },
	{ screen: "projects", label: "New project", icon: "projects" },
];

/**
 * A screen that starts more than one kind of thing has a New menu of its own,
 * with only what belongs there. Mail's New message asks which kind first: a
 * plain message, or a styled one laid out on the canvas from a copy. What a
 * mail screen also makes (a folder, a rule, an intro) follows under a rule.
 */
const MAIL_NEW: NewMenuEntry[] = [
	{ screen: "mail", label: "Message", description: "Plain, like a reply", icon: "mail" },
	{ screen: "mail", action: "styled-mail", label: "Styled mail", description: "Laid out on the canvas, from a copy", icon: "styled-mail" },
	{ screen: "mail", action: "new-folder", label: "New folder", icon: "projects", separatorBefore: true },
	{ screen: "mail", action: "new-rule", label: "New mailbox rule", icon: "filter" },
	{ screen: "mail", action: "new-block", label: "New intro or outro", icon: "note" },
];

export const NEW_MENUS: Partial<Record<ScreenId, NewMenuEntry[]>> = {
	mail: MAIL_NEW,
	calendar: [
		{ screen: "calendar", label: "New event", icon: "calendar" },
		{ screen: "calendar", action: "new-reminder", label: "New reminder", icon: "reminders" },
		{ screen: "calendar", action: "subscribe", label: "Subscribe to a calendar", icon: "sync", separatorBefore: true },
		{ screen: "calendar", action: "import-calendar", label: "Import a calendar file", icon: "import" },
	],
};

/** The glyph of the entry a screen adds to the New menu when the whole list has none for it. */
export const NEW_OWN_ICON: Record<string, IconName> = {
	"New reminder": "reminders",
	"New message": "mail",
	"New page": "documents",
};

/**
 * Screens where New, the button at the right of the title bar, makes the
 * screen's own record at once, because it is the one thing they start. A
 * screen with its own list in `NEW_MENUS` opens that, and any other screen
 * opens the whole New menu.
 */
export const NEW_AT_RIGHT: ScreenId[] = ["notes", "files", "clients", "projects", "reminders"];
