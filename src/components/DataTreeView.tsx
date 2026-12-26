import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { DataTree } from "@shared/data-tree";
import {
	ancestorsOf,
	canFold,
	collapseAll,
	colouredTokens,
	findMatches,
	foldedTail,
	lineText,
	visibleLines,
	wholeText,
	type DataMatch,
} from "../lib/data-lines";
import { COMBOS, matchesCombo } from "../lib/shortcuts";
import { findShown } from "../lib/shown";
import { usePreviewZoom } from "../lib/use-preview-zoom";
import { Button } from "./Button";
import { DataRow } from "./DataRow";
import { FindBar } from "./FindBar";
import { ZoomControls } from "./ZoomControls";

type DataTreeViewProps = {
	tree: DataTree;
	/** One line under the lines, such as that only the start is shown. */
	note?: string;
};

const ROW = 22;
/** The space above the first line. */
const PAD = 12;
/** Lines drawn past each edge, so a scroll does not show a gap. */
const OVERSCAN = 30;
const NOTHING: ReadonlySet<number> = new Set();

/**
 * The lines of a JSON or XML file, folding (decision 101). Only the lines in
 * view are drawn, so Find searches the lines themselves and not the page.
 */
export function DataTreeView({ tree, note }: DataTreeViewProps) {
	const area = useRef<HTMLDivElement>(null);
	const zoom = usePreviewZoom(1, area);
	const { lines } = tree;

	// Held with the tree it belongs to, so another file starts unfolded.
	const [fold, setFold] = useState({ tree, folded: NOTHING });
	const folded = fold.tree === tree ? fold.folded : NOTHING;
	const setFolded = (next: ReadonlySet<number>) => setFold({ tree, folded: next });
	const visible = useMemo(() => visibleLines(lines, folded), [lines, folded]);

	const [view, setView] = useState({ top: 0, height: 900 });
	useEffect(() => {
		const element = area.current;
		if (!element) return;
		const observer = new ResizeObserver(() => setView((now) => ({ ...now, height: element.clientHeight })));
		observer.observe(element);
		return () => observer.disconnect();
	}, []);

	const rowHeight = ROW * zoom.scale;
	const first = Math.max(0, Math.min(visible.length, Math.floor(view.top / rowHeight)) - OVERSCAN);
	const last = Math.min(visible.length, Math.ceil((view.top + view.height) / rowHeight) + OVERSCAN);

	// Zooming keeps the line that was at the top there.
	const drawnAt = useRef(rowHeight);
	useLayoutEffect(() => {
		const element = area.current;
		if (element && drawnAt.current !== rowHeight) element.scrollTop *= rowHeight / drawnAt.current;
		drawnAt.current = rowHeight;
	}, [rowHeight]);

	// The longest line on show decides how far the lines scroll sideways.
	const widest = useMemo(() => {
		let best = { score: 0, depth: 0, characters: 0 };
		for (const index of visible) {
			const line = lines[index]!;
			let characters = 0;
			for (const token of line.tokens) characters += token.text.length;
			if (folded.has(index)) {
				for (const token of foldedTail(lines, index, tree.format)) characters += token.text.length;
			}
			const score = line.depth * 20 + characters * 8;
			if (score > best.score) best = { score, depth: line.depth, characters };
		}
		return best;
	}, [lines, visible, folded, tree.format]);

	const [finding, setFinding] = useState(false);
	const [search, setSearch] = useState({ tree, query: "", index: 0 });
	const query = search.tree === tree ? search.query : "";
	const texts = useMemo(() => (finding ? lines.map(lineText) : []), [finding, lines]);
	const matches = useMemo(() => findMatches(texts, query), [texts, query]);
	const byLine = useMemo(() => {
		const found = new Map<number, number[]>();
		for (const match of matches) {
			const starts = found.get(match.line);
			if (starts) starts.push(match.start);
			else found.set(match.line, [match.start]);
		}
		return found;
	}, [matches]);
	const current = matches.length === 0 ? -1 : Math.min(search.index, matches.length - 1);
	const here: DataMatch | undefined = matches[current];

	// Set when Find moves, and taken by whatever brings the match into view.
	const pending = useRef(false);

	/** Makes a match the current one, unfolding whatever hides it. */
	function goTo(match: DataMatch | undefined, nextQuery: string, index: number) {
		setSearch({ tree, query: nextQuery, index });
		if (!match) return;
		pending.current = true;
		const hidden = ancestorsOf(lines, match.line).filter((line) => folded.has(line));
		if (hidden.length > 0) {
			const next = new Set(folded);
			for (const line of hidden) next.delete(line);
			setFolded(next);
		}
	}

	function step(by: number) {
		if (matches.length === 0) return;
		const index = (current + by + matches.length) % matches.length;
		goTo(matches[index], query, index);
	}

	// A match far from what is drawn has no element yet: scroll to its line first.
	useLayoutEffect(() => {
		const element = area.current;
		if (!element || !here || !pending.current) return;
		const row = visible.indexOf(here.line);
		if (row < first || row >= last) {
			element.scrollTop = Math.max(0, row * rowHeight - element.clientHeight / 2);
		}
	}, [here, visible, first, last, rowHeight]);

	useEffect(() => {
		function onKey(event: KeyboardEvent) {
			if (!matchesCombo(event, COMBOS.find) || findShown("[role='dialog']")) return;
			event.preventDefault();
			setFinding(true);
		}
		document.addEventListener("keydown", onKey);
		return () => document.removeEventListener("keydown", onKey);
	}, []);

	// Select all reaches only the lines that are drawn, so copying them would leave
	// the rest out without a word. The whole file is copied instead.
	useEffect(() => {
		function onCopy(event: ClipboardEvent) {
			const drawn = area.current?.querySelectorAll("[data-line]");
			const selection = window.getSelection();
			if (!drawn || drawn.length === 0 || drawn.length === lines.length || !selection || selection.isCollapsed) return;
			if (!selection.containsNode(drawn[0]!, true) || !selection.containsNode(drawn[drawn.length - 1]!, true)) return;
			event.preventDefault();
			event.clipboardData?.setData("text/plain", wholeText(lines));
		}
		document.addEventListener("copy", onCopy);
		return () => document.removeEventListener("copy", onCopy);
	}, [lines]);

	function toggle(index: number) {
		const next = new Set(folded);
		if (!next.delete(index)) next.add(index);
		setFolded(next);
	}

	return (
		<div className="animate-fade relative flex h-full min-h-0 flex-col bg-[var(--surface)]">
			<div className="flex h-[48px] shrink-0 items-center justify-between gap-3 border-b border-[var(--line)] px-4">
				<div className="flex items-center gap-0.5">
					<Button size="dense" onClick={() => setFolded(collapseAll(lines))}>
						Collapse all
					</Button>
					<Button size="dense" onClick={() => setFolded(NOTHING)}>
						Expand all
					</Button>
				</div>
				<ZoomControls zoom={zoom} fitLabel="Actual size" />
			</div>
			{finding ? (
				<div className="pointer-events-none absolute top-[60px] right-6 z-20">
					<div className="pointer-events-auto">
						<FindBar
							query={query}
							onQueryChange={(next) => goTo(findMatches(texts, next)[0], next, 0)}
							count={matches.length}
							current={current}
							onNext={() => step(1)}
							onPrevious={() => step(-1)}
							fieldLabel="Find in this file"
							onClose={() => {
								setFinding(false);
								setSearch({ tree, query: "", index: 0 });
							}}
						/>
					</div>
				</div>
			) : null}
			<div
				ref={area}
				className="min-h-0 flex-1 overflow-auto"
				onScroll={(event) => {
					const top = event.currentTarget.scrollTop;
					setView((now) => ({ ...now, top }));
				}}
			>
				<div
					data-selectable
					className="min-w-full font-mono text-dense [font-variant-ligatures:none] [tab-size:2]"
					style={{
						zoom: zoom.scale,
						paddingTop: PAD + first * ROW,
						paddingBottom: PAD + (visible.length - last) * ROW,
						width: `calc(${85 + widest.depth * 20 + 100}px + ${widest.characters}ch)`,
					}}
				>
					{visible.slice(first, last).map((index) => {
						const line = lines[index]!;
						const isFolded = folded.has(index);
						const tokens = isFolded ? [...line.tokens, ...foldedTail(lines, index, tree.format)] : line.tokens;
						return (
							<DataRow
								key={index}
								number={line.number}
								depth={line.depth}
								tokens={colouredTokens(tokens)}
								children={line.children}
								foldable={canFold(lines, index)}
								folded={isFolded}
								onToggle={() => toggle(index)}
								starts={byLine.get(index) ?? []}
								length={query.length}
								current={here?.line === index ? here.start : null}
								currentRef={(element) => {
									if (!element || !pending.current) return;
									pending.current = false;
									element.scrollIntoView({ block: "nearest", inline: "nearest" });
								}}
							/>
						);
					})}
				</div>
			</div>
			{note ? <p className="flex-none border-t border-[var(--line)] px-4 py-2 text-sm text-[var(--ink-muted)]">{note}</p> : null}
		</div>
	);
}
