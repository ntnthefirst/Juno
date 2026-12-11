import { mimeTypeOf } from "@shared/mime";
import type { MailOriginalFile } from "@shared/types";
import { Checkbox } from "../../components/Checkbox";
import { FileTypeIcon } from "../../components/FileTypeIcon";
import { IconAction } from "../../components/IconAction";
import { formatBytes } from "./format";
import type { DraftAttachments } from "./use-draft-attachments";

type AttachmentRowsProps = {
	attachments: DraftAttachments;
	onDocumentIds: (next: (current: string[]) => string[]) => void;
	/** Ids of the files that came with the message being forwarded, whose rows say so. */
	originalFileIds?: readonly string[];
	/** Files of that message still being copied, drawn in their place until they are on the draft. */
	arriving?: readonly MailOriginalFile[];
};

/** What is attached to a message being written: its documents, then its files, each on a row that removes it. */
export function AttachmentRows({ attachments, onDocumentIds, originalFileIds = [], arriving = [] }: AttachmentRowsProps) {
	const { attachedDocuments, files, attaching, fileAction } = attachments;
	return (
		<>
			{attachedDocuments.length > 0 || files.length > 0 || arriving.length > 0 ? (
				<ul aria-label="Attachments" className="flex flex-col">
					{attachedDocuments.map((attached) => (
						<li
							key={attached.id}
							className="flex items-center gap-3 border-b border-[var(--line)] px-2"
							style={{ height: "var(--row-height)" }}
						>
							<FileTypeIcon filename={attached.name} mimeType={mimeTypeOf(attached.name)} />
							<span className="min-w-0 flex-1 truncate text-dense">{attached.name}</span>
							{attached.isSpecimen ? <span className="shrink-0 text-micro text-[var(--risk)]">specimen</span> : null}
							<span className="shrink-0 text-micro text-[var(--ink-muted)]">From documents</span>
							<IconAction
								icon="close"
								label={`Remove ${attached.name}`}
								onClick={() => onDocumentIds((current) => current.filter((id) => id !== attached.id))}
							/>
						</li>
					))}
					{files.map((file) => (
						<li
							key={file.id}
							className="flex items-center gap-3 border-b border-[var(--line)] px-2"
							style={{ height: "var(--row-height)" }}
						>
							<FileTypeIcon filename={file.fileName} mimeType={file.mimeType} />
							<span className="min-w-0 flex-1 truncate text-dense">{file.fileName}</span>
							<span className="tabular shrink-0 text-micro text-[var(--ink-muted)]">{formatBytes(file.byteSize)}</span>
							{originalFileIds.includes(file.id) ? (
								<span className="shrink-0 text-micro text-[var(--ink-muted)]">From the original</span>
							) : file.sourceAssetId ? (
								<span className="shrink-0 text-micro text-[var(--ink-muted)]">From project files</span>
							) : file.keepsAs ? (
								<label className="flex shrink-0 cursor-pointer items-center gap-2 text-sm text-[var(--ink-muted)]">
									<Checkbox
										checked={file.keep}
										onChange={(event) =>
											void fileAction(() => window.juno.mail.outbox.files.setKeep(file.id, event.target.checked))
										}
									/>
									{file.keepsAs === "document" ? "Add to documents when sent" : "Add to project files when sent"}
								</label>
							) : (
								<span className="shrink-0 text-micro text-[var(--ink-muted)]">Sent only</span>
							)}
							<IconAction
								icon="close"
								label={`Remove ${file.fileName}`}
								onClick={() => void fileAction(() => window.juno.mail.outbox.files.remove(file.id))}
							/>
						</li>
					))}
					{arriving.map((file) => (
						<li
							key={file.id}
							className="flex items-center gap-3 border-b border-[var(--line)] pr-13 pl-2"
							style={{ height: "var(--row-height)" }}
						>
							<FileTypeIcon filename={file.name} mimeType={file.mimeType} />
							<span className="min-w-0 flex-1 truncate text-dense">{file.name}</span>
							<span className="tabular shrink-0 text-micro text-[var(--ink-muted)]">{formatBytes(file.size)}</span>
							<span className="shrink-0 text-micro text-[var(--ink-muted)]">From the original</span>
						</li>
					))}
				</ul>
			) : null}
			{attaching ? (
				<p role="status" className="text-sm text-[var(--ink-muted)]">
					Attaching.
				</p>
			) : null}
		</>
	);
}
