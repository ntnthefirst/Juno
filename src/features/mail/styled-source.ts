import type { StyledSource } from "@shared/types";
import { displayName } from "./format";

/** The local calendar day of a moment, as a person would say it against today. */
function dayOf(iso: string, now: Date): string {
	const date = new Date(iso);
	if (Number.isNaN(date.getTime())) return "";
	const midnight = (value: Date) => new Date(value.getFullYear(), value.getMonth(), value.getDate()).getTime();
	const days = Math.round((midnight(now) - midnight(date)) / (24 * 60 * 60 * 1000));
	if (days <= 0) return "today";
	if (days === 1) return "yesterday";
	return date.toLocaleDateString("en-GB", {
		day: "numeric",
		month: "short",
		...(date.getFullYear() === now.getFullYear() ? {} : { year: "numeric" }),
	});
}

/**
 * The one line under a card's name in the Start from list: what it is, and
 * when. "Sent to Noir koffiebar, 28 Nov", "Draft, edited today", "Saved design".
 */
export function sourceLine(source: StyledSource, now = new Date()): string {
	if (source.kind === "design") return "Saved design";
	if (source.kind === "draft") return `Draft, edited ${dayOf(source.updatedAt, now)}`;
	const when = dayOf(source.sentAt ?? source.updatedAt, now);
	return source.firstRecipient ? `Sent to ${displayName(source.firstRecipient)}, ${when}` : `Sent ${when}`;
}
