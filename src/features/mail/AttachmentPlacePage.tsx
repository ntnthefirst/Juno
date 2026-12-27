import type { DocumentPlace, ThreadDocumentPlace } from "@shared/types";
import { suggestedPlace, type ConversationFiling } from "./attachment-place";
import { MailPlacePage } from "./MailPlacePage";

type AttachmentPlacePageProps = {
	/** The names of the attachments being saved, for the list under the question. */
	fileNames: string[];
	/** Where the pickers start: the conversation's place, or the one its mail points at. */
	place: ThreadDocumentPlace | null;
	filing: ConversationFiling;
	busy: boolean;
	onSave: (place: DocumentPlace, linkThread: boolean) => void;
	onCancel: () => void;
};

/**
 * Where a mail's attachments go: the conversation is filed under nothing, or
 * the person picked Save to.
 */
export function AttachmentPlacePage({ fileNames, place, filing, busy, onSave, onCancel }: AttachmentPlacePageProps) {
	const one = fileNames.length === 1;
	return (
		<MailPlacePage
			title="Save to documents"
			question={one ? "Where should this file go?" : "Where should these files go?"}
			explanation={suggestedPlace(place) ?? "Choose a client or a project. The files are kept on its Documents tab."}
			lines={fileNames}
			action={one ? "Save the file" : `Save ${fileNames.length} files`}
			busyLabel="Saving"
			place={place}
			filing={filing}
			busy={busy}
			onSave={onSave}
			onCancel={onCancel}
		/>
	);
}
