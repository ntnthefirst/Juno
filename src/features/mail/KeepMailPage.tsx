import type { DocumentPlace } from "@shared/types";
import { suggestedPlace } from "./attachment-place";
import type { KeepMailQuestion } from "./keep-mail";
import { MailPlacePage } from "./MailPlacePage";

type KeepMailPageProps = {
	question: KeepMailQuestion;
	busy: boolean;
	onKeep: (place: DocumentPlace, linkThread: boolean) => void;
	onCancel: () => void;
};

const NOWHERE = { clientId: null, projectId: null };

/**
 * Where a mail kept as a document goes, asked only of a conversation that is
 * filed under nothing. Neither a client nor a project is an answer here: a
 * mail of the owner's own is kept in Files (decision 103).
 */
export function KeepMailPage({ question, busy, onKeep, onCancel }: KeepMailPageProps) {
	const suggested = suggestedPlace(question.place);
	return (
		<MailPlacePage
			title="Keep as document"
			question="Where should this mail go?"
			explanation={
				suggested
					? `${suggested} With no client and no project, it is kept in Files.`
					: "Choose a client or a project, and it is kept on its Documents tab. With neither, it is kept in Files."
			}
			lines={[question.line]}
			action="Keep the mail"
			busyLabel="Keeping"
			allowFiles
			place={question.place}
			filing={NOWHERE}
			busy={busy}
			onSave={onKeep}
			onCancel={onCancel}
		/>
	);
}
