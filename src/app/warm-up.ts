import { readCalendarMonth } from "../features/calendar/calendar-start";
import { readClientRows } from "../features/clients/client-rows";
import { readRecordDocuments } from "../features/documents/use-record-documents";
import { readMailHome } from "../features/mail/mail-start";
import { readProjectRows, readProjectsView } from "../features/projects/project-rows";
import { MODES, type ModeId, type ScreenId } from "./screens";

/** What each mode opens on, read the way the mode itself reads it. */
const READS: Record<ModeId, () => Promise<unknown>> = {
	mail: readMailHome,
	calendar: () => readCalendarMonth(),
	clients: () => readClientRows(),
	projects: () => Promise.all([readProjectRows(), readProjectsView()]),
	files: () => readRecordDocuments({ files: true }),
};

/**
 * Reads what every mode but the one on show opens on, one mode after another,
 * so each has its rows before it is built behind the screen. Nothing here is
 * shown: a mode still reads for itself when it opens, and that read is the
 * one that reports a failure.
 */
export async function warmUp(shown: ScreenId): Promise<void> {
	for (const mode of MODES) {
		if (mode.id === shown) continue;
		try {
			await READS[mode.id]();
		} catch {
			// The mode says what went wrong when it reads for itself.
		}
	}
}
