/**
 * What one yes may cover (decision 96), as plain data and plain words.
 *
 * Shared, with no import from the main process, so the service that enforces a
 * grant and the window that words it read the same rules. Nothing here makes
 * a grant: that is `services/agent-grants.ts`, which only a person reaches.
 */
import type { AgentGrantLimit, AgentPermissionKind } from "./types";

export const DEFAULT_GRANT_CEILING = 20;
export const MAX_GRANT_CEILING = 100;
export const DEFAULT_GRANT_MINUTES = 30;
export const MAX_GRANT_MINUTES = 240;

/** What the Agent tab says under a live grant. The three things it ends on that are not a count or a clock. */
export const GRANT_ENDS_IF = "Ends if Juno locks or quits, or the agent disconnects";

/**
 * Why a kind of request is always approved one at a time. A kind is refused by
 * its tool's name or its row, so a tool added later under the same name stem is
 * covered without being listed here.
 */
export const NEVER_GRANTED = {
	sign: "A signature is always approved one at a time.",
	delete: "A delete is always approved one at a time.",
	rules: "A mailbox rule is always approved one at a time.",
	subscriptions: "A calendar subscription is always approved one at a time.",
	automation: "Anything an automation runs is always approved one at a time.",
	unsupported: "Only sending and filing mail can be approved for more than one.",
} as const;

export type GrantRefusal = keyof typeof NEVER_GRANTED;

/**
 * Whether a tool may ever be covered by a grant, and the reason when it may
 * not. Order matters: the specific reasons come before the general one, so a
 * signature says it is a signature and not just "unsupported".
 *
 * Only the send row is grantable at all, and inside it only what sends or
 * files mail. Every tool in the delete row is out, which is what keeps a
 * permanent delete, an emptied folder and a removed account one at a time.
 */
export function grantRefusal(toolName: string, row: AgentPermissionKind): GrantRefusal | null {
	if (/(^|[._])sign(ature)?([._]|$)/.test(toolName)) return "sign";
	if (toolName.startsWith("mail.rules.")) return "rules";
	if (toolName.startsWith("calendar.subscriptions.")) return "subscriptions";
	if (row === "delete") return "delete";
	if (row !== "send") return "unsupported";
	if (toolName === "mail.send" || toolName.startsWith("mail.file.")) return null;
	return "unsupported";
}

/** "sends" for a tool that sends, "filings" for one that files. */
export function unitOf(toolName: string): { one: string; many: string; verb: string } {
	return toolName === "mail.send"
		? { one: "send", many: "sends", verb: "sends" }
		: { one: "filing", many: "filings", verb: "files" };
}

function listed(names: string[], noun: string): string {
	if (names.length <= 1) return names[0] ?? noun;
	if (names.length === 2) return `${names[0]} and ${names[1]}`;
	return `${names[0]}, ${names[1]} and ${names.length - 2} more`;
}

/** The subject of a grant as a phrase: "to clients of Noir koffiebar", "in hello@noir.be". */
export function limitPhrase(limit: AgentGrantLimit, toolName: string | null): string {
	if (limit.kind === "clients") return `to clients of ${listed(limit.names, "this client")}`;
	if (limit.kind === "recipients") return `to ${listed(limit.addresses, "these addresses")}`;
	return `${toolName === "mail.send" ? "from" : "in"} ${listed(limit.names, "this mailbox")}`;
}

/** "30 minutes", "1 hour", "1 hour 30 minutes". */
export function minutesPhrase(minutes: number): string {
	if (minutes < 60) return `${minutes} ${minutes === 1 ? "minute" : "minutes"}`;
	const hours = Math.floor(minutes / 60);
	const rest = minutes % 60;
	const h = `${hours} ${hours === 1 ? "hour" : "hours"}`;
	return rest === 0 ? h : `${h} ${rest} ${rest === 1 ? "minute" : "minutes"}`;
}
