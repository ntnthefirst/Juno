import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import type { DocumentPlace, ThreadDocumentPlace } from "@shared/types";
import { Button } from "../../components/Button";
import { Checkbox } from "../../components/Checkbox";
import { IconAction } from "../../components/IconAction";
import { useContentHost } from "../../lib/content-host";
import { DocumentOwnerFields, type DocumentOwnerChoice } from "../documents/DocumentOwnerFields";
import { choiceOf, LINK_LABELS, linkOfferFor, placeOfChoice, type ConversationFiling } from "./attachment-place";
import { findShown } from "../../lib/shown";

type MailPlacePageProps = {
	/** What is being done, in the bar at the top. */
	title: string;
	question: string;
	/** The sentence under the question. */
	explanation: string;
	/** What is being kept: file names, or the mail. */
	lines: string[];
	/** The primary button. */
	action: string;
	busyLabel: string;
	/** Choosing neither a client nor a project is an answer too: it is kept in Files. */
	allowFiles?: boolean;
	/** Where the pickers start: the conversation's place, or the one its mail points at. */
	place: ThreadDocumentPlace | null;
	filing: ConversationFiling;
	busy: boolean;
	onSave: (place: DocumentPlace, linkThread: boolean) => void;
	onCancel: () => void;
};

/**
 * Where something out of a mail goes, when that is the question: its
 * attachments (`AttachmentPlacePage`) or the mail itself (`KeepMailPage`). It
 * starts from the project the mail suggestions point at, and offers to file
 * the conversation there in the same step, which the service does as one call.
 *
 * It covers the content area the way adding files does, because it has
 * fields in it (decision 30).
 */
export function MailPlacePage({
	title,
	question,
	explanation,
	lines,
	action,
	busyLabel,
	allowFiles = false,
	place,
	filing,
	busy,
	onSave,
	onCancel,
}: MailPlacePageProps) {
	const host = useContentHost();
	const [choice, setChoice] = useState<DocumentOwnerChoice>(() => choiceOf(place));
	const offer = linkOfferFor(choice, filing);
	// Ticked by default for a conversation filed under nothing: the person is saying where it belongs.
	const [link, setLink] = useState(!filing.clientId && !filing.projectId);

	useEffect(() => {
		function onKey(event: KeyboardEvent) {
			if (event.key !== "Escape" || event.defaultPrevented) return;
			if (findShown("[role='dialog'], [role='menu']")) return;
			// An open list under a field closes on its own Escape and leaves the page alone.
			if (event.target instanceof HTMLElement && event.target.getAttribute("aria-expanded") === "true") return;
			event.preventDefault();
			onCancel();
		}
		window.addEventListener("keydown", onKey, true);
		return () => window.removeEventListener("keydown", onKey, true);
	}, [onCancel]);

	// The page takes the focus, so the mail list's keys underneath do not act on
	// the conversation it covers, and gives it back to the chip or button that opened it.
	const frameRef = useRef<HTMLDivElement>(null);
	useEffect(() => {
		const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
		frameRef.current?.focus({ preventScroll: true });
		return () => {
			if (opener?.isConnected) opener.focus({ preventScroll: true });
		};
	}, []);

	const frame = (
		<div
			ref={frameRef}
			tabIndex={-1}
			role="region"
			aria-label={title}
			data-add-files
			className="animate-scale absolute inset-0 z-30 flex flex-col bg-[var(--surface)] focus:outline-none"
		>
			<div className="flex h-[56px] flex-none items-center gap-3 border-b border-[var(--line)] pr-4 pl-2">
				<IconAction icon="close" label="Cancel" size="base" onClick={onCancel} />
				<h2 className="min-w-0 flex-1 truncate text-base font-[var(--weight-medium)]">{title}</h2>
			</div>
			<div className="min-h-0 flex-1 overflow-y-auto bg-[var(--sunken)]/40">
				<div className="flex items-start justify-center p-10">
					<div className="w-full max-w-[620px]">
						<h3 className="text-h3">{question}</h3>
						<p className="mt-1 max-w-[62ch] text-sm text-[var(--ink-muted)]">
							{explanation}
						</p>
						<ul className="mt-4 flex flex-col gap-1 text-dense text-[var(--ink-muted)]">
							{lines.slice(0, 8).map((name, at) => (
								<li key={`${at}:${name}`} className="truncate">
									{name}
								</li>
							))}
							{lines.length > 8 ? <li>and {lines.length - 8} more</li> : null}
						</ul>
						<div className="mt-6">
							<DocumentOwnerFields value={choice} onChange={setChoice} disabled={busy} />
						</div>
						{offer ? (
							<label className="mt-4 flex cursor-pointer items-center gap-3 text-base">
								<Checkbox checked={link} disabled={busy} onChange={(event) => setLink(event.target.checked)} />
								<span>{LINK_LABELS[offer]}</span>
							</label>
						) : null}
						<div className="mt-6 flex justify-end gap-2">
							<Button onClick={onCancel}>Cancel</Button>
							<Button
								variant="primary"
								disabled={busy || (!allowFiles && !choice.clientId && !choice.projectId)}
								onClick={() => onSave(placeOfChoice(choice), offer !== null && link)}
							>
								{busy ? busyLabel : action}
							</Button>
						</div>
					</div>
				</div>
			</div>
		</div>
	);
	return host ? createPortal(frame, host) : frame;
}
