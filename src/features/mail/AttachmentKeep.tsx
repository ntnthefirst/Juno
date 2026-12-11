import { useState } from "react";
import type { AttachmentDocument, DocumentPlace, ThreadDocumentPlace } from "@shared/types";
import { Button } from "../../components/Button";
import { Checkbox } from "../../components/Checkbox";
import { Icon } from "../../components/Icon";
import type { DocumentOwnerChoice } from "../documents/DocumentOwnerFields";
import { PlaceLabel } from "../documents/PlaceLabel";
import { PlacePicker } from "../documents/PlacePicker";
import { placeNames, usePlaces } from "../documents/use-places";
import { choiceOf, linkOfferFor, placeOfChoice, type ConversationFiling } from "./attachment-place";

type AttachmentKeepProps = {
	/** The document this attachment already is, by its bytes. Then it is opened, not kept again. */
	document: AttachmentDocument | null;
	onOpenDocument: (document: AttachmentDocument) => void;
	/** Where the picker starts: the conversation's place, or the one its mail points at. */
	place: ThreadDocumentPlace | null;
	filing: ConversationFiling;
	busy: boolean;
	onSave: (place: DocumentPlace, linkThread: boolean) => void;
	/** Into the conversation's project files, when it has a project. */
	onAddToProject?: () => void;
	projectName?: string;
};

const MENU_ROW =
	"flex h-[36px] w-full items-center gap-2.5 rounded-[var(--radius-md)] px-2.5 text-left text-base transition-colors duration-[var(--duration-fast)] ease-[var(--ease)] hover:bg-[var(--hover)] focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-[var(--focus)] disabled:opacity-50";

/**
 * Keeping a mail attachment, in its preview's header: "Keep in" the place it
 * will go, a menu to change the place, link the conversation or put the file
 * with the project instead, and Keep. Once kept it says where, and opens the
 * document it is. Saving checks the file against the documents already kept
 * there first, the same way a drop does.
 */
export function AttachmentKeep({
	document,
	onOpenDocument,
	place,
	filing,
	busy,
	onSave,
	onAddToProject,
	projectName,
}: AttachmentKeepProps) {
	const places = usePlaces();
	const [owner, setOwner] = useState<DocumentOwnerChoice>(() => choiceOf(place));
	const [link, setLink] = useState(!filing.clientId && !filing.projectId);

	if (document) {
		const kept = placeNames(places, { clientId: document.clientId, projectId: document.projectId });
		return (
			<span className="animate-fade flex min-w-0 items-center gap-2">
				<span className="flex flex-none items-center gap-1.5 text-sm text-[var(--ink-muted)]">
					<span className="animate-scale flex text-[var(--ok)]">
						<Icon name="check" size={16} />
					</span>
					Kept in
				</span>
				<span className="min-w-0 max-w-[280px] text-base">
					<PlaceLabel client={kept.client} project={kept.project} />
				</span>
				<Button size="dense" onClick={() => onOpenDocument(document)}>
					Open document
				</Button>
			</span>
		);
	}

	const offer = linkOfferFor(owner, filing);
	const names = placeNames(places, { clientId: owner.clientId || null, projectId: owner.projectId || null });
	const linkLabel =
		offer === "project"
			? `File this conversation under ${names.project ?? "the project"}`
			: `Link this conversation to ${names.client ?? "the client"}`;

	return (
		<>
			<span className="flex-none text-sm text-[var(--ink-muted)]">Keep in</span>
			<PlacePicker
				value={owner}
				onChange={setOwner}
				places={places}
				label="Where to keep this file"
				disabled={busy}
				extra={(close) => (
					<>
						{offer ? (
							<label className={`${MENU_ROW} cursor-pointer`}>
								<Checkbox checked={link} onChange={(event) => setLink(event.target.checked)} />
								<span className="min-w-0 flex-1 truncate">{linkLabel}</span>
							</label>
						) : null}
						{offer ? <div aria-hidden className="mx-1 my-1.5 h-px bg-[var(--line)]" /> : null}
						{onAddToProject && projectName ? (
							<button
								type="button"
								className={MENU_ROW}
								onClick={() => {
									close();
									onAddToProject();
								}}
							>
								<Icon name="folder" size={16} />
								<span className="min-w-0 flex-1 truncate">Add to {projectName} project files instead</span>
							</button>
						) : null}
						<button
							type="button"
							className={MENU_ROW}
							disabled={busy}
							onClick={() => {
								close();
								onSave({ clientId: null, projectId: null }, false);
							}}
						>
							<Icon name="file" size={16} />
							<span className="min-w-0 flex-1 truncate">Keep under no client, in Files</span>
						</button>
					</>
				)}
			/>
			<Button variant="primary" size="dense" disabled={busy} onClick={() => onSave(placeOfChoice(owner), offer !== null && link)}>
				{busy ? "Keeping" : "Keep"}
			</Button>
		</>
	);
}
