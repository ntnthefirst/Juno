import { useRef, useState } from "react";
import type { DocumentPlace } from "@shared/types";
import { messageOf } from "../../lib/errors";
import { requestOpen } from "../../lib/open-entity";
import { announceDocumentsChanged } from "../../lib/pdf-drop";
import { keptSentence, mailLine, type KeepMailQuestion } from "./keep-mail";

type KeepMailOptions = {
	onNotice: (message: string, action?: { label: string; run: () => void }) => void;
	/** The conversation was filed in the same step, so what shows its place is out of date. */
	onFiled: () => void;
};

/**
 * Keeping one mail as a document, for the list's menu and the reader's alike.
 * A conversation filed under a client or a project keeps it there at once; one
 * filed under nothing is asked where first (`question`, drawn by KeepMailPage).
 */
export function useKeepMail({ onNotice, onFiled }: KeepMailOptions) {
	const [question, setQuestion] = useState<KeepMailQuestion | null>(null);
	const [busy, setBusy] = useState(false);
	// Printing takes a moment, and a second click in it would keep the mail twice.
	const running = useRef(false);

	async function run(work: () => Promise<void>) {
		if (running.current) return;
		running.current = true;
		setBusy(true);
		try {
			await work();
		} catch (cause: unknown) {
			onNotice(messageOf(cause));
		} finally {
			running.current = false;
			setBusy(false);
		}
	}

	async function save(messageId: string, target?: { place: DocumentPlace; linkThread: boolean }) {
		const result = await window.juno.documents.keepMessage({
			messageId,
			...(target ? { ...target.place, linkThread: target.linkThread } : {}),
		});
		setQuestion(null);
		announceDocumentsChanged();
		if (target?.linkThread) onFiled();
		const { id, title } = result.document;
		onNotice(keptSentence(result), { label: "Show", run: () => requestOpen({ kind: "document", id, name: title }) });
	}

	return {
		question,
		busy,
		keep: (threadId: string, messageId: string) =>
			void run(async () => {
				const { place } = await window.juno.documents.threadAttachments(threadId);
				if (place?.linked) return save(messageId);
				const thread = await window.juno.mail.threads.get(threadId);
				const message = thread?.messages.find((entry) => entry.id === messageId);
				if (!message) throw new Error("That message is no longer in this conversation.");
				setQuestion({ threadId, messageId, line: mailLine(message), place });
			}),
		answer: (place: DocumentPlace, linkThread: boolean) => {
			if (question) void run(() => save(question.messageId, { place, linkThread }));
		},
		cancel: () => setQuestion(null),
	};
}
