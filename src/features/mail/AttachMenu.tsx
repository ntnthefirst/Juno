import { useEffect, useRef, useState } from "react";
import { mimeTypeOf } from "@shared/mime";
import { DocumentSearchList } from "../../components/DocumentSearchList";
import { FileTypeIcon } from "../../components/FileTypeIcon";
import { Icon } from "../../components/Icon";
import type { DraftAttachments } from "./use-draft-attachments";

type AttachMenuProps = {
	attachments: DraftAttachments;
	documentIds: string[];
	onDocumentIds: (next: (current: string[]) => string[]) => void;
	open: boolean;
	onOpen: (open: boolean) => void;
};

/**
 * The paperclip beside the subject, and what it opens: the documents Juno
 * keeps, searched, the files of the message's project, and this computer.
 */
export function AttachMenu({ attachments, documentIds, onDocumentIds, open, onOpen }: AttachMenuProps) {
	const [search, setSearch] = useState("");
	const holder = useRef<HTMLDivElement>(null);
	const { documents, projectFiles, files, attaching, count, nearby } = attachments;

	useEffect(() => {
		if (!open) return;
		function onPointerDown(event: MouseEvent) {
			if (holder.current?.contains(event.target as Node)) return;
			onOpen(false);
		}
		document.addEventListener("mousedown", onPointerDown);
		return () => document.removeEventListener("mousedown", onPointerDown);
	}, [open, onOpen]);

	return (
		<div ref={holder} className="relative">
			<button
				type="button"
				onClick={() => onOpen(!open)}
				aria-label="Attach"
				aria-expanded={open}
				title="Attach a document or a file"
				className={`flex h-10 w-10 flex-none items-center justify-center rounded-[var(--radius-sm)] bg-[var(--sunken)] transition-colors duration-[var(--duration-fast)] ease-[var(--ease)] hover:text-[var(--ink)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus ${
					count > 0 ? "text-[var(--accent)]" : "text-[var(--ink-muted)]"
				}`}
			>
				<Icon name="attachment" size={18} />
				{count > 0 ? (
					<span className="tabular absolute -top-1 -right-1 flex h-4 min-w-[16px] items-center justify-center rounded-[var(--radius-full)] bg-[var(--accent)] px-1 text-micro text-[var(--accent-ink)]">
						{count}
					</span>
				) : null}
			</button>
			{open ? (
				<div
					className="animate-scale absolute top-[calc(100%+4px)] right-0 z-20 flex w-[380px] flex-col rounded-[var(--radius-lg)] border border-[var(--line)] bg-[var(--surface)] p-2"
					style={{ boxShadow: "var(--shadow-popover)" }}
				>
					<input
						type="search"
						value={search}
						onChange={(event) => setSearch(event.target.value)}
						placeholder="Search documents"
						aria-label="Search documents"
						autoFocus
						className="w-full rounded-[var(--radius-sm)] border border-transparent bg-[var(--sunken)] px-3 py-2 text-[var(--ink)] placeholder:text-[var(--ink-faint)] focus:border-[var(--accent)] focus:bg-[var(--surface)]"
					/>
					<div className="mt-1 max-h-[280px] overflow-y-auto">
						<DocumentSearchList
							documents={documents}
							search={search}
							{...(nearby ? { nearby: nearby.test, nearbyLabel: nearby.label } : {})}
							checked={documentIds}
							onPick={(record) =>
								onDocumentIds((current) =>
									current.includes(record.id) ? current.filter((id) => id !== record.id) : [...current, record.id],
								)
							}
							emptyText="There are no documents yet."
						/>
						{projectFiles && projectFiles.assets.length > 0 ? (
							<div>
								<p className="px-2 pt-2 pb-1 text-overline uppercase text-[var(--ink-muted)]">Files of {projectFiles.name}</p>
								<ul>
									{projectFiles.assets.map((asset) => {
										const attached = files.some((file) => file.sourceAssetId === asset.id);
										return (
											<li key={asset.id}>
												<button
													type="button"
													disabled={attached || attaching}
													onClick={() => void attachments.attachProjectFile(asset.id)}
													className="flex w-full items-center gap-3 rounded-[var(--radius-md)] px-2 text-left transition-colors duration-[var(--duration-fast)] ease-[var(--ease)] hover:bg-[var(--hover)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus disabled:cursor-default disabled:hover:bg-transparent"
													style={{ height: "var(--row-height)" }}
												>
													<FileTypeIcon filename={asset.fileName} mimeType={asset.mimeType ?? mimeTypeOf(asset.fileName)} />
													<span className="min-w-0 flex-1 truncate text-dense">{asset.fileName}</span>
													{attached ? <span className="shrink-0 text-micro text-[var(--ink-muted)]">Attached</span> : null}
												</button>
											</li>
										);
									})}
								</ul>
							</div>
						) : null}
					</div>
					<div className="mt-2 border-t border-[var(--line)] pt-2">
						<button
							type="button"
							onClick={() => {
								onOpen(false);
								void attachments.attachFromComputer();
							}}
							disabled={attaching}
							className="flex w-full items-center gap-3 rounded-[var(--radius-md)] px-2 text-left text-dense transition-colors duration-[var(--duration-fast)] ease-[var(--ease)] hover:bg-[var(--hover)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus disabled:opacity-60"
							style={{ height: "var(--row-height)" }}
						>
							<Icon name="folder-open" size={16} />
							<span className="flex-1">From this computer</span>
						</button>
						<p className="px-2 pt-1 text-micro text-[var(--ink-muted)]">
							Sent and not kept. You can also drop files on the message.
						</p>
					</div>
				</div>
			) : null}
		</div>
	);
}
