import { DRAG_TYPE, decodeDrag } from "../features/documents/drop-routing";
import { THREAD_DRAG_TYPE } from "../features/mail/drag";

/**
 * Dropping conversations or documents onto a client or a project from the
 * modes (decisions 90 and 92). The rules are kept here, apart from the pointer, so
 * they can be tested without a drag: what a drag carries, what a drop hands
 * over, and the sentence that says what happened.
 */

/** What is being dragged, as far as the modes care. */
export type Carried = "threads" | "documents";

/** The two modes that take a drop. */
export type DropPlace = "client" | "project";

export type DropPayload = { kind: Carried; ids: string[] };

/**
 * What a drag carries, from the types it shows while it is over the window.
 * Only the type is readable before the drop. A document of Juno's own that
 * left as a file (`own`) carries `Files`, like any file from the desktop,
 * and a file from the desktop is not taken here.
 */
export function carriedBy(types: readonly string[], own: boolean): Carried | null {
	if (types.includes(THREAD_DRAG_TYPE)) return "threads";
	if (types.includes(DRAG_TYPE)) return "documents";
	if (own && types.includes("Files")) return "documents";
	return null;
}

function threadIds(raw: string): string[] | null {
	try {
		const value: unknown = JSON.parse(raw);
		if (!Array.isArray(value)) return null;
		const ids = value.filter((id): id is string => typeof id === "string");
		return ids.length > 0 ? ids : null;
	} catch {
		return null;
	}
}

/**
 * What a drop hands over. `getData` reads the private types; `ownFiles` is
 * the documents a drop of files carries when it is Juno's own drag coming
 * back (`ownDrop`), or null when the files came from somewhere else.
 */
export function readDrop(getData: (type: string) => string, ownFiles: string[] | null): DropPayload | null {
	const threads = threadIds(getData(THREAD_DRAG_TYPE));
	if (threads) return { kind: "threads", ids: threads };
	const documents = decodeDrag(getData(DRAG_TYPE));
	if (documents && documents.ids.length > 0) return { kind: "documents", ids: documents.ids };
	if (ownFiles && ownFiles.length > 0) return { kind: "documents", ids: ownFiles };
	return null;
}

/** The toast after a drop, in the words Move to already uses. */
export function dropMessage(kind: Carried, count: number, name: string): string {
	if (kind === "threads") return count === 1 ? `Filed under ${name}.` : `${count} conversations filed under ${name}.`;
	return count === 1 ? `Moved to ${name}.` : `${count} documents moved to ${name}.`;
}

/** The heading of the list under the mode. */
export function dropHeading(place: DropPlace): string {
	return place === "client" ? "File under a client" : "File under a project";
}
