/**
 * An `.ics` file read for its preview: the events it holds, in the order they
 * happen, through the same reader Calendar imports with (`calendar-ics.ts`),
 * so what the preview lists is what an import would add.
 *
 * No Electron import, so every rule here is covered by a test.
 */
import { parseIcs, type IcsEvent } from "./calendar-ics";

export { MAX_EVENTS } from "./file-pages";

export interface CalendarRead {
	/** The first events, earliest first. */
	events: IcsEvent[];
	/** How many the file holds. */
	total: number;
}

/** The zone a time with none is read in: this machine's, as an import would. */
function machineZone(): string {
	return Intl.DateTimeFormat().resolvedOptions().timeZone || "Europe/Brussels";
}

export function parseIcsSafely(text: string, max: number): CalendarRead {
	const { events } = parseIcs(text, machineZone());
	const sorted = [...events].sort((a, b) => a.startLocal.localeCompare(b.startLocal) || a.title.localeCompare(b.title));
	return { events: sorted.slice(0, max), total: sorted.length };
}
