import type { SettingsSection, SettingsTarget } from "@shared/types";
import type { IconName } from "../../components/Icon";

/**
 * The shape of the settings window: six groups, and inside each of them the
 * pages that show one subject at a time.
 *
 * A page is what the window draws between the title and the end of the
 * content. It owns one or more sections, and a section is what a search result
 * points at (the `anchor` of `<Section>`). Putting the anchors here, once, is
 * what lets a result open the right page without every page being drawn to look
 * for it.
 *
 * `SettingsSection` stays the name of a group, because the main process and the
 * rest of the app ask for a group (`openSettings("mcp")`) and should not need to
 * know how it is split into pages.
 */
export type SettingsPageId =
	| "appearance"
	| "updates"
	| "release-notes"
	| "desktop"
	| "about"
	| "details"
	| "contact"
	| "accounting"
	| "accounts"
	| "writing"
	| "intros"
	| "statuses"
	| "signature"
	| "certificate"
	| "lock"
	| "backup"
	| "mcp-server"
	| "mcp-connect"
	| "mcp-tools"
	| "mcp-permissions"
	| "mcp-instructions";

export type SettingsPage = {
	id: SettingsPageId;
	group: SettingsSection;
	/** In the navigation, and the title of the page. */
	label: string;
	/** The `anchor` of every section this page draws. */
	anchors: string[];
	/**
	 * One section on the page. Its heading would only repeat the page's title,
	 * so it is drawn without one and keeps its description and its button.
	 */
	solo: boolean;
};

export type SettingsGroup = {
	id: SettingsSection;
	label: string;
	icon: IconName;
};

export const GROUPS: SettingsGroup[] = [
	{ id: "general", label: "General", icon: "settings" },
	{ id: "business", label: "Your business", icon: "client" },
	{ id: "mail", label: "Mail", icon: "mail" },
	{ id: "documents", label: "Documents", icon: "documents" },
	{ id: "security", label: "Security and data", icon: "lock" },
	{ id: "mcp", label: "MCP", icon: "agent" },
];

export const PAGES: SettingsPage[] = [
	{ id: "appearance", group: "general", label: "Appearance", anchors: ["appearance"], solo: true },
	{ id: "updates", group: "general", label: "Updates", anchors: ["updates"], solo: true },
	{ id: "release-notes", group: "general", label: "Release notes", anchors: ["release-notes"], solo: true },
	{ id: "desktop", group: "general", label: "Notifications and tray", anchors: ["desktop"], solo: true },
	{ id: "about", group: "general", label: "Help and about", anchors: ["onboarding", "about"], solo: false },

	{ id: "details", group: "business", label: "Your details", anchors: ["owner-details"], solo: true },
	{ id: "contact", group: "business", label: "Emails and phones", anchors: ["owner-emails", "owner-phones"], solo: false },
	{ id: "accounting", group: "business", label: "Accounting", anchors: ["accountant", "accounting", "vat-returns"], solo: false },

	{ id: "accounts", group: "mail", label: "Accounts", anchors: ["mail-accounts", "mail-sender", "calendar-accounts", "calendar-subscriptions", "mail-rules", "mail-rule-history", "mail-folders", "removed-accounts"], solo: false },
	{ id: "writing", group: "mail", label: "Writing", anchors: ["mail-writing", "mail-spelling", "mail-dictionary", "mail-logos"], solo: false },
	{ id: "intros", group: "mail", label: "Intros and outros", anchors: ["mail-blocks"], solo: true },

	{ id: "statuses", group: "documents", label: "Statuses and labels", anchors: ["reference"], solo: true },
	{ id: "signature", group: "documents", label: "Signature image", anchors: ["documents-folder", "signature"], solo: false },
	{ id: "certificate", group: "documents", label: "Digital signature", anchors: ["certificate"], solo: true },

	{ id: "lock", group: "security", label: "Lock", anchors: ["lock"], solo: true },
	{ id: "backup", group: "security", label: "Backup", anchors: ["backup", "agent-log", "recent"], solo: false },

	{ id: "mcp-server", group: "mcp", label: "Server", anchors: ["mcp-server", "mcp-clients"], solo: false },
	{ id: "mcp-connect", group: "mcp", label: "Connect a client", anchors: ["mcp-connect"], solo: true },
	{ id: "mcp-tools", group: "mcp", label: "What an agent can do", anchors: ["mcp-tools"], solo: true },
	{
		id: "mcp-permissions",
		group: "mcp",
		label: "Permissions",
		anchors: ["mcp-permissions", "mcp-suggestions"],
		solo: false,
	},
	{ id: "mcp-instructions", group: "mcp", label: "Instructions", anchors: ["mcp-instructions"], solo: true },
];

export function pageById(id: SettingsPageId): SettingsPage {
	const page = PAGES.find((candidate) => candidate.id === id);
	if (!page) throw new Error(`There is no settings page called "${id}".`);
	return page;
}

export function groupById(id: SettingsSection): SettingsGroup {
	const group = GROUPS.find((candidate) => candidate.id === id);
	if (!group) throw new Error(`There is no settings group called "${id}".`);
	return group;
}

export function pagesOf(group: SettingsSection): SettingsPage[] {
	return PAGES.filter((page) => page.group === group);
}

/** Where a group opens: its first page. */
export function firstPageOf(group: SettingsSection): SettingsPageId {
	const first = pagesOf(group)[0];
	if (!first) throw new Error(`The settings group "${group}" has no pages.`);
	return first.id;
}

/** The page that draws a section, or null for an anchor nothing draws. */
export function pageOfAnchor(anchor: string): SettingsPage | null {
	return PAGES.find((page) => page.anchors.includes(anchor)) ?? null;
}

/** Where a screen's request lands: the intros page for a block, the group's first page otherwise. */
export function pageForTarget(group: SettingsSection, target: SettingsTarget | null): SettingsPageId {
	if (target?.kind === "blocks" || target?.kind === "block" || target?.kind === "new-block") return "intros";
	return firstPageOf(group);
}
