import { useEffect, useState, type MouseEvent } from "react";
import type { StyledSource } from "@shared/types";
import { framed } from "../../lib/framed-preview";
import { sourceLine } from "./styled-source";

type StyledSourceCardProps = {
	source: StyledSource;
	selected: boolean;
	onSelect: () => void;
	/** A double click, or Enter on the card: a new mail as a copy of this one. */
	onUse: () => void;
	onContextMenu: (event: MouseEvent) => void;
	buttonRef: (element: HTMLButtonElement | null) => void;
};

/** How far a message is scaled down for its miniature, and how tall the strip it shows is. */
const SCALE = 0.5;
const STRIP_HEIGHT = 60;

/**
 * One thing a styled mail can start from, as a card: the message in
 * miniature, its name, and one line saying what it is.
 *
 * The miniature is the message itself in a frame with an empty sandbox, the
 * same way every preview of a message is drawn, read when the card is first
 * shown. The button is the name under it and reaches over the whole card, so
 * the frame is never something to click or to tab into.
 */
export function StyledSourceCard({ source, selected, onSelect, onUse, onContextMenu, buttonRef }: StyledSourceCardProps) {
	const [html, setHtml] = useState<string | null>(null);

	useEffect(() => {
		let cancelled = false;
		window.juno.mail.styled
			.preview(source.kind, source.id)
			.then((preview) => {
				if (!cancelled) setHtml(preview.bodyHtml);
			})
			.catch(() => {
				// A card without its miniature still says what it is and can still be used.
			});
		return () => {
			cancelled = true;
		};
	}, [source.kind, source.id, source.updatedAt]);

	return (
		<li
			onContextMenu={onContextMenu}
			className={[
				"relative rounded-[var(--radius-lg)] border p-3 transition-colors duration-[var(--duration-fast)] ease-[var(--ease)] has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-focus",
				selected ? "border-[var(--accent)] bg-[var(--accent-soft)]" : "border-[var(--line)] hover:bg-[var(--hover)]",
			].join(" ")}
		>
			<div
				aria-hidden
				className="pointer-events-none overflow-hidden rounded-[var(--radius-md)] border border-[var(--line)]/60 bg-[var(--canvas-paper)]"
				style={{ height: STRIP_HEIGHT }}
			>
				{html ? (
					<iframe
						title=""
						tabIndex={-1}
						srcDoc={framed(html, "")}
						sandbox=""
						referrerPolicy="no-referrer"
						scrolling="no"
						className="block origin-top-left border-0"
						// Drawn at twice the strip and scaled back, so it fills the card's width whatever that is.
						style={{ width: `${100 / SCALE}%`, height: STRIP_HEIGHT / SCALE, transform: `scale(${SCALE})` }}
					/>
				) : (
					<div className="flex h-full flex-col justify-center gap-1.5 px-3">
						<span className="block h-1.5 w-2/5 animate-skeleton rounded-[var(--radius-sm)] bg-ink/8" />
						<span className="block h-1.5 w-3/5 animate-skeleton rounded-[var(--radius-sm)] bg-ink/8" />
						<span className="block h-1.5 w-1/3 animate-skeleton rounded-[var(--radius-sm)] bg-ink/8" />
					</div>
				)}
			</div>
			<button
				type="button"
				ref={buttonRef}
				onClick={onSelect}
				onDoubleClick={onUse}
				aria-current={selected ? "true" : undefined}
				title="Double click to use a copy"
				className="mt-2 flex w-full flex-col text-left outline-none before:absolute before:inset-0 before:rounded-[var(--radius-lg)] before:content-['']"
			>
				<span className={`truncate text-base font-[var(--weight-medium)] ${selected ? "text-[var(--accent)]" : "text-[var(--ink)]"}`}>
					{source.name || "(no subject)"}
				</span>
				<span className={`truncate text-dense ${selected ? "text-[var(--accent)]" : "text-[var(--ink-muted)]"}`}>
					{sourceLine(source)}
				</span>
			</button>
		</li>
	);
}
