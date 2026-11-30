import { useEffect, useRef, useState } from "react";
import type { DocumentRecord, MailOutboxMessage, ProjectAsset } from "@shared/types";
import { ownDrop } from "../../lib/document-drag";
import { messageOf } from "../../lib/errors";
import { attachedNameOf } from "../../lib/file-type";

/** A document on a message, as its row reads. */
export type AttachedDocument = { id: string; name: string; isSpecimen: boolean };

type DraftAttachmentsOptions = {
	/** Whether the attach menu is open: the lists are read again each time it opens. */
	open: boolean;
	clientId: string | null;
	projectId: string | null;
	documentIds: string[];
	onDocumentIds: (next: (current: string[]) => string[]) => void;
	/** The draft as it was last saved, which is where its files live. */
	saved: MailOutboxMessage | null;
	/** A file is copied onto the draft, so the draft has to exist first. */
	ensureDraft: () => Promise<MailOutboxMessage | null>;
	onSaved: (message: MailOutboxMessage) => void;
	onError: (text: string | null) => void;
};

/**
 * What a message being written can attach, and the attaching itself: the
 * documents Juno keeps, the files of the message's project, and files from
 * this computer by picker or by drop. Shared by the plain composer and the
 * styled mail editor, so a mail attaches the same way however it is written.
 */
export function useDraftAttachments({
	open,
	clientId,
	projectId,
	documentIds,
	onDocumentIds,
	saved,
	ensureDraft,
	onSaved,
	onError,
}: DraftAttachmentsOptions) {
	const [documents, setDocuments] = useState<DocumentRecord[] | null>(null);
	const [projectFiles, setProjectFiles] = useState<{ name: string; assets: ProjectAsset[] } | null>(null);
	const [attaching, setAttaching] = useState(false);

	// Called from an effect that must not run again because the caller rendered.
	const report = useRef(onError);
	useEffect(() => {
		report.current = onError;
	});

	// Every document, not only the client's: a contract is often kept under a
	// project, or under nothing yet. The client's own are listed first.
	// Read again when the list opens, so a document made meanwhile is in it.
	useEffect(() => {
		let cancelled = false;
		window.juno.documents
			.list()
			.then((rows) => {
				if (!cancelled) setDocuments(rows);
			})
			.catch((cause: unknown) => {
				if (!cancelled) report.current(messageOf(cause));
			});
		return () => {
			cancelled = true;
		};
	}, [open]);

	// The project's own files, offered beside the documents when the message has
	// a project: the drawing, the photos, the price sheet.
	useEffect(() => {
		if (!projectId || !open) return;
		let cancelled = false;
		Promise.all([window.juno.projects.get(projectId), window.juno.projects.assets.list(projectId)])
			.then(([project, assets]) => {
				if (!cancelled && project) setProjectFiles({ name: project.name, assets: assets.filter((asset) => asset.exists) });
			})
			.catch(() => {
				// The documents and this computer still work; the project's files are an extra.
			});
		return () => {
			cancelled = true;
		};
	}, [projectId, open]);

	async function attachFromComputer() {
		if (attaching) return;
		setAttaching(true);
		onError(null);
		try {
			const draft = await ensureDraft();
			if (!draft) return;
			const message = await window.juno.mail.outbox.files.choose(draft.id);
			if (message) onSaved(message);
		} catch (cause: unknown) {
			onError(messageOf(cause));
		} finally {
			setAttaching(false);
		}
	}

	async function attachDropped(dropped: File[]) {
		// A document dragged here from Juno is attached as that document, newest version and all.
		const own = ownDrop(dropped);
		if (own) {
			onDocumentIds((current) => [...current, ...own.filter((id) => !current.includes(id))]);
			return;
		}
		if (attaching) return;
		setAttaching(true);
		onError(null);
		try {
			const draft = await ensureDraft();
			if (!draft) return;
			for (const file of dropped) {
				// No date is the moment of attaching, which the service fills in.
				const message = await window.juno.mail.outbox.files.add(draft.id, {
					fileName: file.name,
					data: new Uint8Array(await file.arrayBuffer()),
					...(file.lastModified ? { fileDate: new Date(file.lastModified).toISOString() } : {}),
				});
				onSaved(message);
			}
		} catch (cause: unknown) {
			onError(messageOf(cause));
		} finally {
			setAttaching(false);
		}
	}

	async function attachProjectFile(assetId: string) {
		if (attaching) return;
		setAttaching(true);
		onError(null);
		try {
			const draft = await ensureDraft();
			if (!draft) return;
			onSaved(await window.juno.mail.outbox.files.addFromProject(draft.id, assetId));
		} catch (cause: unknown) {
			onError(messageOf(cause));
		} finally {
			setAttaching(false);
		}
	}

	async function fileAction(work: () => Promise<MailOutboxMessage>) {
		onError(null);
		try {
			onSaved(await work());
		} catch (cause: unknown) {
			onError(messageOf(cause));
		}
	}

	// A message filed under a project lists that project's documents first, the
	// job being narrower than the client; otherwise the client's.
	const nearbyLabel = projectId
		? (documents?.find((record) => record.projectId === projectId)?.projectName ?? projectFiles?.name ?? "This project")
		: clientId
			? (documents?.find((record) => record.clientId === clientId)?.clientName ?? "This client")
			: undefined;
	const isNearby = (record: DocumentRecord) => (projectId ? record.projectId === projectId : record.clientId === clientId);

	const files = saved?.files ?? [];
	const attachedDocuments: AttachedDocument[] = documentIds.map((id) => {
		const record = documents?.find((item) => item.id === id);
		const kept = saved?.attachments.find((item) => item.documentId === id);
		return {
			id,
			name: record ? attachedNameOf(record) : (kept?.filename ?? "Document"),
			isSpecimen: record?.isSpecimen ?? false,
		};
	});

	return {
		documents,
		projectFiles,
		attaching,
		files,
		attachedDocuments,
		count: documentIds.length + files.length,
		nearby: nearbyLabel ? { label: nearbyLabel, test: isNearby } : null,
		attachFromComputer,
		attachDropped,
		attachProjectFile,
		fileAction,
	};
}

export type DraftAttachments = ReturnType<typeof useDraftAttachments>;
