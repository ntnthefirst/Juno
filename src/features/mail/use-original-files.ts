import { useEffect, useRef, useState } from "react";
import type { MailOriginalFile, MailOutboxMessage } from "@shared/types";
import { messageOf } from "../../lib/errors";

/** The message being forwarded and what of it can go along. */
export type ForwardedOriginal = {
	id: string;
	files: MailOriginalFile[];
	/** Documents that were on it, for something Juno sent that has not come back yet. */
	documentIds: string[];
};

type OriginalFilesOptions = {
	/** Null for a message that forwards nothing, and for a draft that was reopened. */
	original: ForwardedOriginal | null;
	documentIds: string[];
	onDocumentIds: (next: (current: string[]) => string[]) => void;
	saved: MailOutboxMessage | null;
	ensureDraft: () => Promise<MailOutboxMessage | null>;
	onSaved: (message: MailOutboxMessage) => void;
	onError: (text: string | null) => void;
};

/**
 * The original's files on a forward: they go along as the page opens, and one
 * switch leaves them all out and puts them back. They live on the draft like
 * any other file, so the draft is made as the page opens. When they cannot go
 * on (too large together, not downloaded yet) the message still opens, without
 * them, with the reason in its error line.
 */
export function useOriginalFiles({
	original,
	documentIds,
	onDocumentIds,
	saved,
	ensureDraft,
	onSaved,
	onError,
}: OriginalFilesOptions) {
	const hasFiles = original !== null && original.files.length > 0;
	// The draft's own ids of the files that came from the original.
	const [fileIds, setFileIds] = useState<string[]>([]);
	const [busy, setBusy] = useState<"adding" | "removing" | null>(hasFiles ? "adding" : null);

	async function putFilesOn(): Promise<void> {
		if (!original || !hasFiles) return;
		setBusy("adding");
		onError(null);
		try {
			const draft = await ensureDraft();
			if (!draft) return;
			const before = new Set(draft.files.map((file) => file.id));
			const message = await window.juno.mail.outbox.files.addOriginals(draft.id, original.id);
			setFileIds(message.files.filter((file) => !before.has(file.id)).map((file) => file.id));
			onSaved(message);
		} catch (cause: unknown) {
			onError(messageOf(cause));
		} finally {
			setBusy(null);
		}
	}

	async function takeFilesOff(): Promise<void> {
		setBusy("removing");
		onError(null);
		try {
			for (const id of here.map((file) => file.id)) onSaved(await window.juno.mail.outbox.files.remove(id));
		} catch (cause: unknown) {
			onError(messageOf(cause));
		} finally {
			setBusy(null);
		}
	}

	// The ref keeps a second run of the effect from putting them on twice.
	const started = useRef(false);
	const putOnRef = useRef(putFilesOn);
	useEffect(() => {
		putOnRef.current = putFilesOn;
	});
	useEffect(() => {
		if (!hasFiles || started.current) return;
		started.current = true;
		void putOnRef.current();
	}, [hasFiles]);

	const here = (saved?.files ?? []).filter((file) => fileIds.includes(file.id));
	const originalDocuments = original?.documentIds ?? [];
	const documentsHere = originalDocuments.filter((id) => documentIds.includes(id));

	function setIncluded(include: boolean): void {
		if (busy) return;
		if (include) {
			onDocumentIds((current) => [...current, ...originalDocuments.filter((id) => !current.includes(id))]);
			void putFilesOn();
		} else {
			onDocumentIds((current) => current.filter((id) => !originalDocuments.includes(id)));
			void takeFilesOff();
		}
	}

	const total = (original?.files.length ?? 0) + originalDocuments.length;
	const included = busy === "adding" || here.length + documentsHere.length > 0;
	const all = !included || busy === "adding";
	return {
		total,
		included,
		count: all ? total : here.length + documentsHere.length,
		bytes:
			originalDocuments.length > 0
				? null
				: all
					? (original?.files ?? []).reduce((sum, file) => sum + file.size, 0)
					: here.reduce((sum, file) => sum + file.byteSize, 0),
		busy: busy !== null,
		fileIds,
		/** What is on its way to the draft, drawn in its place so nothing moves when it lands. */
		arriving: busy === "adding" ? (original?.files ?? []) : [],
		setIncluded,
	};
}
