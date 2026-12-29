import { useEffect, useState } from "react";
import type { AccountantHandoff } from "@shared/types";

type AccountantSentProps = {
	documentId: string;
	/** Changes when the document may have been sent again. */
	revision: number;
	/** Draws the line, so the caller keeps its own label and layout. Nothing is drawn for a file never sent. */
	children: (line: string) => React.ReactNode;
};

function day(iso: string): string {
	const date = new Date(iso);
	const pad = (value: number) => String(value).padStart(2, "0");
	return `${pad(date.getDate())}/${pad(date.getMonth() + 1)}/${date.getFullYear()}`;
}

/** When a document last went to the accountant, in a line. */
export function AccountantSent({ documentId, revision, children }: AccountantSentProps) {
	const [line, setLine] = useState<string | null>(null);

	useEffect(() => {
		let cancelled = false;
		Promise.all([window.juno.accountant.listHandoffs(documentId), window.juno.accountant.getSettings()])
			.then(([handoffs, settings]) => {
				if (cancelled) return;
				// The newest that left, else the newest still waiting in the outbox.
				const sorted = [...handoffs].sort((a: AccountantHandoff, b: AccountantHandoff) => (a.createdAt < b.createdAt ? 1 : -1));
				const last = sorted.find((handoff) => handoff.sentAt) ?? sorted[0];
				if (!last) return setLine(null);
				const who = settings.label && settings.email === last.address ? settings.label : last.address;
				setLine(last.sentAt ? `Sent ${day(last.sentAt)} to ${who}` : `Waiting to go to ${who}`);
			})
			.catch(() => {
				if (!cancelled) setLine(null);
			});
		return () => {
			cancelled = true;
		};
	}, [documentId, revision]);

	return line ? <>{children(line)}</> : null;
}
