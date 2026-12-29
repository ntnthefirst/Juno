import type { ReactNode } from "react";
import type { FilePreviewSource } from "@shared/types";
import type { PreviewState } from "../lib/use-file-preview";
import { DataPreview } from "./DataPreview";
import { DrawingPreview } from "./DrawingPreview";
import { FileTypeIcon } from "./FileTypeIcon";
import { Button } from "./Button";
import { HtmlPreview } from "./HtmlPreview";
import { ImagePreview } from "./ImagePreview";
import { IworkPreview } from "./IworkPreview";
import { MarkdownPreview } from "./MarkdownPreview";
import { MediaPreview } from "./MediaPreview";
import { ModelPreview } from "./ModelPreview";
import { PdfBytesViewer } from "./PdfBytesViewer";
import { PreviewSkeleton } from "./PreviewSkeleton";
import { SheetPreview } from "./SheetPreview";
import { TextPreview } from "./TextPreview";

type FilePreviewViewProps = {
	state: PreviewState;
	/** Opens the file in its app, offered when there is nothing to show. Left out where it cannot be opened. */
	onOpen?: () => void;
	/** Drawn in the PDF viewer's toolbar. */
	caption?: ReactNode;
	/** What the preview was made from, so a picture can be copied from the same file, by id. */
	source?: FilePreviewSource;
};

/**
 * A file drawn by what it is (decision 76), from what the main process made
 * of it: a PDF in the viewer, a picture as a picture (an SVG through `<img>`
 * only, which runs nothing in it), a Word file as its HTML in a frame with an
 * empty sandbox, a spreadsheet as its cells, text as text, Markdown drawn, a
 * recording in the player, JSON and XML as lines that fold, a 3D model to turn,
 * a DXF as its lines, and anything else by the picture Windows draws of
 * it or a sentence saying what it is and why not (decision 95).
 *
 * While the file is read the space holds the shape of a page, so nothing moves
 * when it lands.
 */
export function FilePreviewView({ state, onOpen, caption, source }: FilePreviewViewProps) {
	if (state.status === "loading") return <PreviewSkeleton />;
	if (state.status === "error") {
		return (
			<div className="flex h-full items-center justify-center bg-[var(--sunken)] p-8">
				<div className="max-w-[52ch] border-l-2 border-[var(--risk)] pl-4">
					<p className="font-[var(--weight-medium)] text-[var(--risk)]">Could not show this file.</p>
					<p data-selectable className="mt-1 text-sm text-[var(--ink-muted)]">
						{state.message}
					</p>
					{onOpen ? (
						<div className="mt-3">
							<Button size="dense" onClick={onOpen}>
								Open in its app
							</Button>
						</div>
					) : null}
				</div>
			</div>
		);
	}

	const { preview } = state;
	// Word or PowerPoint is making the pages: what there is shows meanwhile,
	// with a line saying more is coming, and a deck with nothing to show yet
	// keeps the shape of a page.
	const later = "later" in preview ? preview.later : undefined;
	if (later && preview.kind === "none") return <PreviewSkeleton />;
	if (later && (preview.kind === "html" || preview.kind === "thumbnail")) {
		return (
			<div className="relative h-full">
				<FilePreviewView state={{ status: "ready", preview: { ...preview, later: undefined } }} onOpen={onOpen} caption={caption} source={source} />
				<p
					role="status"
					className="animate-fade pointer-events-none absolute bottom-4 left-1/2 -translate-x-1/2 rounded-[var(--radius-md)] border border-[var(--line)] bg-[var(--surface)] px-3 py-1.5 text-sm whitespace-nowrap text-[var(--ink-muted)]"
					style={{ boxShadow: "var(--shadow-popover)" }}
				>
					{later === "word" ? "Word is laying out the pages" : "PowerPoint is laying out the slides"}
				</p>
			</div>
		);
	}
	switch (preview.kind) {
		case "pdf":
			return <PdfBytesViewer name={preview.meta.name} data={preview.data} caption={caption} />;
		case "image": {
			// An SVG is a document, not a picture the clipboard takes.
			const copyable = source && preview.meta.extension !== "svg" ? source : null;
			return (
				<ImagePreview
					url={preview.url}
					name={preview.meta.name}
					{...(copyable ? { onCopy: () => window.juno.documents.clipboard.copyPicture(copyable) } : {})}
				/>
			);
		}
		case "html":
			return <HtmlPreview url={preview.url} name={preview.meta.name} />;
		case "text":
			return (
				<TextPreview
					text={preview.text}
					note={preview.truncated ? "This is the first part of the file. Open it to read the rest." : undefined}
				/>
			);
		case "markdown":
			return (
				<MarkdownPreview
					text={preview.text}
					note={preview.truncated ? "This is the first part of the file. Open it to read the rest." : undefined}
				/>
			);
		case "media":
			return <MediaPreview key={preview.url} url={preview.url} name={preview.meta.name} media={preview.media} onOpen={onOpen} />;
		case "table":
			return (
				<div className="animate-fade h-full">
					<SheetPreview key={preview.meta.name} sheets={preview.sheets} truncatedSheets={preview.truncatedSheets} />
				</div>
			);
		case "data":
			return <DataPreview format={preview.format} text={preview.text} />;
		case "model":
			return <ModelPreview model={preview.model} name={preview.meta.name} />;
		case "drawing":
			return <DrawingPreview drawing={preview.drawing} name={preview.meta.name} />;
		case "thumbnail":
			return (
				<div className="animate-fade flex h-full flex-col items-center justify-center gap-4 bg-[var(--sunken)] p-6">
					<img
						src={preview.url}
						alt={preview.meta.name}
						draggable={false}
						className="max-h-[70%] max-w-full rounded-[var(--radius-sm)] object-contain"
					/>
					<p className="max-w-[52ch] text-center text-sm text-[var(--ink-muted)]">
						{preview.from === "iwork"
							? "The picture this file carries of itself. Open it to see all of it."
							: "The picture Windows draws of this file. Open it to see all of it."}
					</p>
					{onOpen ? (
						<Button size="dense" onClick={onOpen}>
							Open in its app
						</Button>
					) : null}
				</div>
			);
		case "iwork":
			return (
				<IworkPreview
					app={preview.app}
					name={preview.meta.name}
					cover={preview.cover}
					sections={preview.sections}
					truncated={preview.truncated}
				/>
			);
		case "none":
			return (
				<div className="animate-fade flex h-full flex-col items-center justify-center gap-3 bg-[var(--sunken)] p-8 text-center">
					<span className="flex h-16 w-16 items-center justify-center rounded-[var(--radius-lg)] bg-[var(--surface)]">
						<FileTypeIcon filename={preview.meta.name} mimeType={preview.meta.mediaType} size={28} />
					</span>
					<p className="text-base font-[var(--weight-medium)]">No preview for this file</p>
					<p className="max-w-[52ch] text-sm text-[var(--ink-muted)]">{preview.reason}</p>
					{onOpen ? (
						<Button size="dense" onClick={onOpen}>
							Open in its app
						</Button>
					) : null}
				</div>
			);
	}
}
