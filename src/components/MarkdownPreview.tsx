import { useRef, useState, type HTMLAttributes, type ImgHTMLAttributes, type ReactNode } from "react";
import Markdown from "markdown-to-jsx";
import { usePreviewZoom } from "../lib/use-preview-zoom";
import { PreviewFind } from "./PreviewFind";
import { ZoomControls } from "./ZoomControls";

type MarkdownPreviewProps = {
	text: string;
	/** One line under the text, such as that only its start is shown. */
	note?: ReactNode;
};

/** A link is read, not followed: a preview is of a file a stranger may have sent (decision 95). */
function Link({ children }: HTMLAttributes<HTMLElement>) {
	return <span className="text-[var(--accent)] underline underline-offset-2">{children}</span>;
}

/** A picture the file points at is never fetched. Its description stands where it would be. */
function Picture({ alt }: ImgHTMLAttributes<HTMLImageElement>) {
	return alt ? <span className="text-[var(--ink-muted)] italic">{alt}</span> : null;
}

function Heading1({ children }: HTMLAttributes<HTMLHeadingElement>) {
	return <h1 className="text-h1 mt-2 mb-4">{children}</h1>;
}

function Heading2({ children }: HTMLAttributes<HTMLHeadingElement>) {
	return <h2 className="text-h2 mt-8 mb-3">{children}</h2>;
}

function Heading3({ children }: HTMLAttributes<HTMLHeadingElement>) {
	return <h3 className="text-h3 mt-6 mb-2">{children}</h3>;
}

function Paragraph({ children }: HTMLAttributes<HTMLParagraphElement>) {
	return <p className="mb-4">{children}</p>;
}

function BulletList({ children }: HTMLAttributes<HTMLUListElement>) {
	return <ul className="mb-4 ml-6 list-disc space-y-1">{children}</ul>;
}

function NumberedList({ children }: HTMLAttributes<HTMLOListElement>) {
	return <ol className="mb-4 ml-6 list-decimal space-y-1">{children}</ol>;
}

function Quote({ children }: HTMLAttributes<HTMLElement>) {
	return <blockquote className="mb-4 border-l-2 border-[var(--line-strong)] pl-4 text-[var(--ink-muted)]">{children}</blockquote>;
}

function Code({ children }: HTMLAttributes<HTMLElement>) {
	return <code className="rounded-[var(--radius-sm)] bg-[var(--sunken)] px-1 font-mono text-dense">{children}</code>;
}

function Block({ children }: HTMLAttributes<HTMLPreElement>) {
	return (
		<pre className="mb-4 overflow-x-auto rounded-[var(--radius-md)] bg-[var(--sunken)] p-4 font-mono text-dense whitespace-pre [&_code]:bg-transparent [&_code]:p-0">
			{children}
		</pre>
	);
}

function Table({ children }: HTMLAttributes<HTMLTableElement>) {
	return <table className="mb-4 border-collapse text-dense">{children}</table>;
}

function Cell({ children }: HTMLAttributes<HTMLTableCellElement>) {
	return <td className="border border-[var(--line)] px-2 py-1 align-top">{children}</td>;
}

function HeaderCell({ children }: HTMLAttributes<HTMLTableCellElement>) {
	return <th className="border border-[var(--line)] bg-[var(--sunken)] px-2 py-1 text-left font-[var(--weight-semibold)]">{children}</th>;
}

function Rule() {
	return <hr className="my-6 border-[var(--line)]" />;
}

const OPTIONS = {
	disableParsingRawHTML: true,
	overrides: {
		a: Link,
		img: Picture,
		h1: Heading1,
		h2: Heading2,
		h3: Heading3,
		h4: Heading3,
		h5: Heading3,
		h6: Heading3,
		p: Paragraph,
		ul: BulletList,
		ol: NumberedList,
		blockquote: Quote,
		code: Code,
		pre: Block,
		table: Table,
		td: Cell,
		th: HeaderCell,
		hr: Rule,
	},
};

/**
 * A Markdown file drawn as the text it formats (decision 95): headings,
 * lists, quotes, code and tables. No HTML written in it is drawn, no link is
 * followed and no picture is fetched. Selected, found and zoomed as text is
 * (decision 83).
 */
export function MarkdownPreview({ text, note }: MarkdownPreviewProps) {
	const area = useRef<HTMLDivElement>(null);
	const body = useRef<HTMLDivElement>(null);
	const [finding, setFinding] = useState(false);
	const zoom = usePreviewZoom(1, area);
	return (
		<div className="animate-fade relative flex h-full min-h-0 flex-col bg-[var(--surface)]">
			<div className="flex h-[48px] shrink-0 items-center justify-end gap-3 border-b border-[var(--line)] px-4">
				<ZoomControls zoom={zoom} fitLabel="Actual size" />
			</div>
			<PreviewFind container={body} version={`${zoom.scale}:${text.length}`} finding={finding} onFinding={setFinding} />
			<div ref={area} className="min-h-0 flex-1 overflow-auto">
				<div ref={body} style={{ zoom: zoom.scale }} className="px-8 py-6">
					<div data-selectable className="mx-auto max-w-[72ch] text-document text-[var(--ink)]">
						<Markdown options={OPTIONS}>{text}</Markdown>
					</div>
				</div>
			</div>
			{note ? <p className="flex-none border-t border-[var(--line)] px-4 py-2 text-sm text-[var(--ink-muted)]">{note}</p> : null}
		</div>
	);
}
