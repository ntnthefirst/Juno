import type { ScreenId } from "../app/screens";

/**
 * The part of a keyboard event this file reads, so it can be tested without a
 * browser to make one.
 */
/** Read when it is needed, not at import, so a test can import this with no window. */
function detectMac(): boolean {
	return typeof navigator !== "undefined" && navigator.userAgent.includes("Macintosh");
}

export type KeyLike = Pick<KeyboardEvent, "key" | "code" | "ctrlKey" | "metaKey" | "altKey" | "shiftKey">;

type Parsed = { mod: boolean; shift: boolean; alt: boolean; key: string };

/**
 * `mod+shift+l`, `alt+arrowleft`, `mod+,`, `?`. `mod` is Command on a Mac and
 * Control everywhere else, so one string is the shortcut on both.
 */
function parse(combo: string): Parsed {
	const parts = combo.toLowerCase().split("+");
	const key = parts[parts.length - 1] ?? "";
	return { mod: parts.includes("mod"), shift: parts.includes("shift"), alt: parts.includes("alt"), key };
}

/**
 * Whether an event is that shortcut.
 *
 * Three decisions here come from the keyboards people actually have:
 *
 * - A digit is read from the physical key (`Digit3`), not from what it types.
 *   On a Belgian AZERTY layout the unshifted number row types `&`, `é`, `"`, so
 *   a shortcut written against `event.key` would never fire.
 * - Shift is ignored for punctuation. `?` is Shift and a key on every layout, in
 *   a different place on each, and `/` is the same key shifted on AZERTY.
 * - Letters and named keys must match Shift exactly, so Ctrl+L and Ctrl+Shift+L
 *   are two different shortcuts.
 */
export function matchesCombo(event: KeyLike, combo: string, mac: boolean = detectMac()): boolean {
	const wanted = parse(combo);
	const modDown = mac ? event.metaKey : event.ctrlKey;
	const strayMod = mac ? event.ctrlKey : event.metaKey;
	if (wanted.mod !== modDown || strayMod) return false;
	if (wanted.alt !== event.altKey) return false;

	const isDigit = /^[0-9]$/.test(wanted.key);
	const isLetter = /^[a-z]$/.test(wanted.key);
	const punctuation = !isDigit && !isLetter && wanted.key.length === 1;
	if (!punctuation && wanted.shift !== event.shiftKey) return false;

	if (isDigit) return event.code === `Digit${wanted.key}` || event.code === `Numpad${wanted.key}`;
	return event.key.toLowerCase() === wanted.key;
}

const NAMED: Record<string, string> = {
	arrowleft: "←",
	arrowright: "→",
	arrowup: "↑",
	arrowdown: "↓",
	escape: "Esc",
	enter: "Enter",
	delete: "Del",
	space: "Space",
	backspace: "Backspace",
	// The zoom keys: the key that types = is drawn as the plus it is with Shift.
	"=": "+",
};

/** The keys of a shortcut as they are drawn on this machine: ["Ctrl", "K"] or ["⌘", "K"]. */
export function formatCombo(combo: string, mac: boolean = detectMac()): string[] {
	const parsed = parse(combo);
	const keys: string[] = [];
	if (parsed.mod) keys.push(mac ? "⌘" : "Ctrl");
	if (parsed.alt) keys.push(mac ? "⌥" : "Alt");
	if (parsed.shift) keys.push(mac ? "⇧" : "Shift");
	keys.push(NAMED[parsed.key] ?? parsed.key.toUpperCase());
	return keys;
}

/** The shortcut for each place the sidebar goes. The digits follow the sidebar from the top. */
export const SCREEN_COMBOS: Partial<Record<ScreenId, string>> = {
	overview: "mod+1",
	calendar: "mod+2",
	clients: "mod+3",
	projects: "mod+4",
	mail: "mod+5",
	notes: "mod+6",
	files: "mod+7",
	agent: "mod+8",
};

export const COMBOS = {
	palette: "mod+k",
	/** The palette as well, on the keys a list's own search sits beside. */
	searchEverywhere: "mod+shift+f",
	recent: "mod+e",
	reminders: "mod+shift+r",
	newItem: "mod+n",
	settings: "mod+,",
	back: "alt+arrowleft",
	lock: "mod+shift+l",
	help: "mod+/",
	find: "mod+f",
	openFolder: "mod+o",
	deleteRecord: "delete",
	/** What a toast offers to undo, such as a delete. A field keeps its own Ctrl Z. */
	undo: "mod+z",
} as const;

/**
 * The keys of a file list while it has focus: a client's or a project's
 * Documents tab. They are the list's own, listened for on the list and not on
 * the window, so a field anywhere else keeps its Ctrl C and Ctrl V.
 */
export const LIST_COMBOS = {
	preview: "space",
	open: "enter",
	rename: "f2",
	remove: "delete",
	selectAll: "mod+a",
	duplicate: "mod+d",
	copy: "mod+c",
	cut: "mod+x",
	paste: "mod+v",
} as const;

export type ShortcutRow = { combos: string[]; label: string };
export type ShortcutGroup = { title: string; rows: ShortcutRow[] };

/**
 * What the cheat sheet says. The general and navigation rows are the ones
 * `useShortcuts` listens for, and the mail rows are the keys the thread list
 * already handles, so the sheet and the code are about the same set.
 */
export const SHORTCUT_GROUPS: ShortcutGroup[] = [
	{
		title: "General",
		rows: [
			{ combos: [COMBOS.palette, COMBOS.searchEverywhere], label: "Search and commands" },
			{ combos: [COMBOS.find], label: "Search this list" },
			{ combos: [COMBOS.recent], label: "Recent records" },
			{ combos: [COMBOS.reminders], label: "Reminders" },
			{ combos: [COMBOS.newItem], label: "New, on this screen" },
			{ combos: [COMBOS.back], label: "Back, out of a record" },
			{ combos: [COMBOS.undo], label: "Undo, while a message offers it" },
			{ combos: [COMBOS.settings], label: "Settings" },
			{ combos: [COMBOS.lock], label: "Lock Juno" },
			{ combos: [COMBOS.help], label: "This list" },
		],
	},
	{
		title: "Go to",
		rows: [
			{ combos: ["mod+1"], label: "Overview" },
			{ combos: ["mod+2"], label: "Calendar" },
			{ combos: ["mod+3"], label: "Clients" },
			{ combos: ["mod+4"], label: "Projects" },
			{ combos: ["mod+5"], label: "Mail" },
			{ combos: ["mod+6"], label: "Notes" },
			{ combos: ["mod+7"], label: "Files" },
			{ combos: ["mod+8"], label: "Agent" },
		],
	},
	{
		title: "Reading a message",
		rows: [{ combos: [COMBOS.find], label: "Find in the open message or page" }],
	},
	{
		title: "In a project",
		rows: [
			{ combos: [COMBOS.openFolder], label: "Open the project folder" },
			{ combos: [COMBOS.deleteRecord], label: "Delete the project" },
		],
	},
	{
		title: "In any list",
		rows: [
			{ combos: ["arrowup", "arrowdown"], label: "Move through the rows, and with Shift select as you go" },
			{ combos: ["enter"], label: "Open what is selected" },
			{ combos: [LIST_COMBOS.selectAll], label: "Select all" },
			{ combos: [LIST_COMBOS.remove], label: "Delete what is selected, with Undo in the message that follows" },
			{ combos: ["escape"], label: "Let the selection go" },
		],
	},
	{
		title: "In the documents list",
		rows: [
			{ combos: [LIST_COMBOS.preview], label: "Preview" },
			{ combos: [LIST_COMBOS.open], label: "Open in its app" },
			{ combos: [LIST_COMBOS.rename], label: "Rename" },
			{ combos: [LIST_COMBOS.remove], label: "Delete" },
			{ combos: [LIST_COMBOS.selectAll], label: "Select all" },
			{ combos: [LIST_COMBOS.duplicate], label: "Duplicate" },
			{ combos: [LIST_COMBOS.copy], label: "Copy" },
			{ combos: [LIST_COMBOS.cut], label: "Cut, to move with the next paste" },
			{ combos: [LIST_COMBOS.paste], label: "Paste here: documents, or files, a picture or text copied elsewhere" },
		],
	},
	{
		title: "In a file's preview",
		rows: [
			{ combos: ["arrowleft", "arrowright"], label: "Previous and next file" },
			{ combos: ["mod+=", "mod+-"], label: "Zoom in and out, or turn the wheel with Ctrl held" },
			{ combos: ["mod+0"], label: "Fit the file to the window again" },
			{ combos: [COMBOS.find], label: "Find in a PDF or a text file" },
			{ combos: ["mod+c"], label: "Copy what is selected, or the picture" },
			{ combos: ["escape"], label: "Clear the selection, then close the preview" },
		],
	},
	{
		title: "On a mail attachment",
		rows: [
			{ combos: [LIST_COMBOS.preview], label: "Preview" },
			{ combos: [LIST_COMBOS.open], label: "Open in its app, from a trusted sender" },
		],
	},
	{
		title: "In the mail list",
		rows: [
			{ combos: ["j", "k"], label: "Next and previous conversation" },
			{ combos: ["e"], label: "Archive" },
			{ combos: ["s"], label: "Flag" },
			{ combos: ["u"], label: "Mark read or unread" },
			{ combos: ["m", "mod+shift+m"], label: "Move to a folder, or file under a client or project" },
			{ combos: ["delete"], label: "Move to trash, or delete a message not sent yet" },
		],
	},
];
