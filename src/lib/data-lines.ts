/**
 * What the JSON and XML preview does with the lines of `shared/data-tree.ts`:
 * which of them are on show while some are folded, what a folded one says, and
 * where Find has its matches. Pure, so it can be tested without a window.
 */
import type { DataLine, DataToken, DataTree } from "@shared/data-tree";

/** A line can be folded when it opens something that ends on a later line. */
export function canFold(lines: DataLine[], index: number): boolean {
	const end = lines[index]?.end;
	return end !== null && end !== undefined && end > index;
}

/** The indexes of the lines on show, in order. */
export function visibleLines(lines: DataLine[], folded: ReadonlySet<number>): number[] {
	const shown: number[] = [];
	for (let index = 0; index < lines.length; index += 1) {
		shown.push(index);
		if (folded.has(index) && canFold(lines, index)) index = lines[index]!.end!;
	}
	return shown;
}

/** Every line that opens something the line at `index` is inside of, or closes. */
export function ancestorsOf(lines: DataLine[], index: number): number[] {
	const found: number[] = [];
	for (let at = 0; at < index; at += 1) {
		const end = lines[at]!.end;
		if (end !== null && end >= index) found.push(at);
	}
	return found;
}

/**
 * Everything folded but the root's own line. A file with several values at the
 * top, as JSON Lines has, has no one root, so each of those folds too.
 */
export function collapseAll(lines: DataLine[]): Set<number> {
	const folded = new Set<number>();
	const top: number[] = [];
	for (let index = 0; index < lines.length; index += 1) {
		if (!canFold(lines, index)) continue;
		folded.add(index);
		if (lines[index]!.depth === 0) top.push(index);
	}
	if (top.length === 1) folded.delete(top[0]!);
	return folded;
}

/** What follows the opening tokens of a folded line: the dots, and what closes it. */
export function foldedTail(lines: DataLine[], index: number, format: DataTree["format"]): DataToken[] {
	const open = lines[index]!;
	const close = lines[open.end ?? index]!;
	// A tree that was cut ends inside what it opened, on a line that closes nothing.
	const closes = close !== open && close.depth === open.depth;
	const dots: DataToken = { kind: "punctuation", text: format === "json" ? " ... " : "..." };
	if (!closes) return [{ ...dots, text: dots.text.trimEnd() }];
	return [dots, ...close.tokens];
}

export function itemsLabel(count: number): string {
	return count === 1 ? "1 item" : `${count} items`;
}

const ATTRIBUTE = /(\s+)([^\s=?"']+)(=)("[^"]*"|'[^']*')/g;

/**
 * The tokens of a line as they are coloured. A declaration such as
 * `<?xml version="1.0"?>` arrives as one tag, and is split so its attributes
 * read like any other's. The words stay exactly the same.
 */
export function colouredTokens(tokens: DataToken[]): DataToken[] {
	return tokens.flatMap((token) => {
		if (token.kind !== "tag" || !token.text.startsWith("<?")) return [token];
		const parts: DataToken[] = [];
		let from = 0;
		for (const found of token.text.matchAll(ATTRIBUTE)) {
			const [whole, space, name, equals, value] = found;
			if (found.index > from) parts.push({ kind: "tag", text: token.text.slice(from, found.index) });
			parts.push(
				{ kind: "punctuation", text: space! },
				{ kind: "attribute", text: name! },
				{ kind: "punctuation", text: equals! },
				{ kind: "attribute-value", text: value! },
			);
			from = found.index + whole.length;
		}
		if (from < token.text.length) parts.push({ kind: "tag", text: token.text.slice(from) });
		return parts;
	});
}

export function lineText(line: DataLine): string {
	return line.tokens.map((token) => token.text).join("");
}

export type DataMatch = { line: number; start: number };

/** Every place the words are, whatever their case, in the order they are read. */
export function findMatches(texts: string[], query: string): DataMatch[] {
	const needle = query.toLowerCase();
	const matches: DataMatch[] = [];
	if (needle === "") return matches;
	for (const [line, text] of texts.entries()) {
		const lower = text.toLowerCase();
		for (let from = lower.indexOf(needle); from >= 0; from = lower.indexOf(needle, from + needle.length)) {
			matches.push({ line, start: from });
		}
	}
	return matches;
}

export type DataPiece = DataToken & { mark: "match" | "current" | null };

/** Tokens cut where matches start and end, each piece saying whether it is in one. */
export function markedPieces(tokens: DataToken[], starts: number[], length: number, current: number | null): DataPiece[] {
	const pieces: DataPiece[] = [];
	let offset = 0;
	let next = 0;
	for (const token of tokens) {
		const end = offset + token.text.length;
		let at = offset;
		while (at < end) {
			while (next < starts.length && starts[next]! + length <= at) next += 1;
			const start = starts[next];
			const inside = start !== undefined && start <= at;
			const stop = Math.min(end, start === undefined ? end : inside ? start + length : start);
			pieces.push({
				kind: token.kind,
				text: token.text.slice(at - offset, stop - offset),
				mark: inside ? (start === current ? "current" : "match") : null,
			});
			at = stop;
		}
		offset = end;
	}
	return pieces;
}

/** Every line with its indent, folded or not: what copying all of the file gives. */
export function wholeText(lines: DataLine[]): string {
	return lines.map((line) => "  ".repeat(line.depth) + lineText(line)).join("\n");
}
