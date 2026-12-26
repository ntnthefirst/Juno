import type { Ref } from "react";
import type { DataToken, DataTokenKind } from "@shared/data-tree";
import { itemsLabel, markedPieces } from "../lib/data-lines";
import { Icon } from "./Icon";

type DataRowProps = {
	number: number;
	depth: number;
	/** What the line says, a folded one with its dots and its closing. */
	tokens: DataToken[];
	/** How many items a line that opens something holds. */
	children: number;
	foldable: boolean;
	folded: boolean;
	onToggle: () => void;
	/** Where Find has matches in the line, how long they are, and which is the current one. */
	starts: number[];
	length: number;
	current: number | null;
	currentRef: Ref<HTMLSpanElement>;
};

const COLOURS: Record<DataTokenKind, string> = {
	key: "text-[var(--accent)]",
	tag: "text-[var(--accent)]",
	string: "text-[var(--ok)]",
	"attribute-value": "text-[var(--ok)]",
	number: "text-[var(--tone-2-ink)]",
	attribute: "text-[var(--tone-2-ink)]",
	boolean: "text-[var(--tone-7-ink)]",
	null: "text-[var(--tone-7-ink)]",
	punctuation: "text-[var(--ink-muted)]",
	comment: "text-[var(--ink-muted)]",
	text: "text-[var(--ink)]",
};

/**
 * One line of a JSON or XML preview. The number and the badge are left out of
 * a selection, and the indent is written as spaces, so what is copied reads as
 * the file does.
 */
export function DataRow({
	number,
	depth,
	tokens,
	children,
	foldable,
	folded,
	onToggle,
	starts,
	length,
	current,
	currentRef,
}: DataRowProps) {
	// A block of inline parts, never flex: each part of a flex row is copied as a line of its own.
	return (
		<div data-line className="relative block h-[22px] whitespace-pre leading-[22px] hover:bg-[var(--hover)]">
			<span className="tabular inline-block w-[52px] select-none text-right align-top text-[var(--ink-muted)]">{number}</span>
			<span className="inline-block w-[33px] select-none" />
			{foldable ? (
				<button
					type="button"
					aria-label={`${folded ? "Unfold" : "Fold"} line ${number}`}
					aria-expanded={!folded}
					onClick={onToggle}
					style={{ left: 56 + depth * 20 }}
					className="absolute top-0 flex h-[22px] w-[32px] select-none items-center justify-center text-[var(--ink-muted)] hover:text-[var(--ink)] focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-[var(--focus)]"
				>
					<Icon name={folded ? "chevron-right" : "chevron-down"} size={14} />
				</button>
			) : null}
			<span className="inline-block overflow-hidden whitespace-pre align-top" style={{ width: depth * 20 }}>
				{"  ".repeat(depth)}
			</span>
			<span className="relative">
				{markedPieces(tokens, starts, length, current).map((piece, index) =>
					piece.mark ? (
						<span key={index} data-find={piece.mark} ref={piece.mark === "current" ? currentRef : undefined}>
							{piece.text}
						</span>
					) : (
						<span key={index} className={COLOURS[piece.kind]}>
							{piece.text}
						</span>
					),
				)}
			</span>
			{folded ? (
				<button
					type="button"
					tabIndex={-1}
					aria-label={`Unfold ${itemsLabel(children)}`}
					onClick={onToggle}
					className="tabular ml-2 select-none align-middle rounded-[var(--radius-sm)] bg-[var(--sunken)] px-1.5 font-sans text-micro leading-[16px] text-[var(--ink-muted)]"
				>
					{itemsLabel(children)}
				</button>
			) : null}
		</div>
	);
}
