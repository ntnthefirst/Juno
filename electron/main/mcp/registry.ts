/**
 * Every tool, in one list.
 *
 * The per-domain files declare; this file collects. A name that appears twice
 * throws at startup rather than shadowing quietly, because two tools with one
 * name is a mistake nothing else would report.
 */
import type { ToolSummary } from "../../shared/types";
import { accountantTools } from "./accountant";
import { agentTools } from "./agent";
import { calendarTools } from "./calendar";
import { calendarInvitationTools } from "./calendar-invitations";
import { calendarAccountTools } from "./calendar-accounts";
import { calendarSubscriptionTools } from "./calendar-subscriptions";
import { clientAddressTools } from "./client-addresses";
import { clientEmailTools } from "./client-emails";
import { clientLinkTools } from "./client-links";
import { clientPhoneTools } from "./client-phones";
import { clientTimelineTools } from "./client-timeline";
import { clientTools } from "./clients";
import { contactTools } from "./contacts";
import { documentFileTools } from "./document-files";
import { documentTools } from "./documents";
import { geocodingTools } from "./geocoding";
import { mailActionTools } from "./mail-actions";
import { mailTools } from "./mail";
import { mailBlockTools } from "./mail-blocks";
import { mailOutboxTools } from "./mail-outbox";
import { mailRuleTools } from "./mail-rules";
import { mailWritingTools } from "./mail-writing";
import { pageTools } from "./pages";
import { projectTools } from "./projects";
import { referenceTools } from "./reference";
import { reminderTools } from "./reminders";
import { recentTools } from "./recent";
import { searchTools } from "./search";
import { settingsTools } from "./settings";
import { suggestionTools } from "./suggestions";
import { timeTools } from "./time";
import { desktopTools } from "./desktop";
import { updateTools } from "./updates";
import type { ToolDescriptor } from "./types";

const lists: ToolDescriptor[][] = [
	clientTools,
	clientTimelineTools,
	clientEmailTools,
	clientPhoneTools,
	clientLinkTools,
	clientAddressTools,
	contactTools,
	projectTools,
	timeTools,
	pageTools,
	searchTools,
	recentTools,
	referenceTools,
	settingsTools,
	updateTools,
	desktopTools,
	documentTools,
	documentFileTools,
	reminderTools,
	mailTools,
	mailBlockTools,
	mailWritingTools,
	mailRuleTools,
	mailActionTools,
	mailOutboxTools,
	suggestionTools,
	calendarTools,
	calendarInvitationTools,
	calendarAccountTools,
	calendarSubscriptionTools,
	geocodingTools,
	agentTools,
	accountantTools,
];

const byName = new Map<string, ToolDescriptor>();

for (const list of lists) {
	for (const tool of list) {
		if (byName.has(tool.name)) throw new Error(`Two tools are called "${tool.name}".`);
		byName.set(tool.name, tool);
	}
}

export function allTools(): ToolDescriptor[] {
	return [...byName.values()].sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
}

export function toolByName(name: string): ToolDescriptor | null {
	return byName.get(name) ?? null;
}

/** What the settings screen lists. No handlers cross the bridge. */
export function toolSummaries(): Omit<ToolSummary, "row" | "calls">[] {
	return allTools().map((tool) => ({
		name: tool.name,
		title: tool.title,
		description: tool.description,
		readOnly: tool.readOnly,
		requiresConfirmation: tool.requiresConfirmation,
	}));
}
