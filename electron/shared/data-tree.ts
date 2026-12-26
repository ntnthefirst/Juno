/**
 * JSON and XML text as a flat list of lines that can be folded, for a preview.
 * The text is laid out again, one value or tag to a line, so a minified file
 * reads; strings and numbers are copied exactly as written and nothing is
 * converted. Joining a line's tokens gives what the line shows, without its
 * indent.
 *
 * Text that is not valid gives null, and the caller shows the source. Nothing
 * here recurses, so deep nesting cannot overflow, and the number of lines and
 * tokens is bounded; past that the tree is marked as cut and the rest of the
 * text is not checked.
 *
 * XML is only tokenised: no entity is ever replaced and a DOCTYPE is shown as
 * it is written, never read or followed.
 */

export type DataTokenKind =
	| "key"
	| "string"
	| "number"
	| "boolean"
	| "null"
	| "punctuation"
	| "tag"
	| "attribute"
	| "attribute-value"
	| "comment"
	| "text";

export interface DataToken {
	kind: DataTokenKind;
	text: string;
}

export interface DataLine {
	/** Counted from 1 in the laid out text, not in the source. */
	number: number;
	depth: number;
	tokens: DataToken[];
	/** For a line that opens something: the index in `lines` of the line that closes it. */
	end: number | null;
	/** For a line that opens something: how many members or child nodes it holds. */
	children: number;
}

export interface DataTree {
	format: "json" | "xml";
	lines: DataLine[];
	truncated: boolean;
}

/** Text longer than this is not laid out at all. */
export const MAX_DATA_SOURCE = 8 * 1024 * 1024;
export const MAX_DATA_LINES = 100_000;
export const MAX_DATA_TOKENS = 600_000;

const token = (kind: DataTokenKind, text: string): DataToken => ({ kind, text });
const punctuation = (text: string) => token("punctuation", text);

/** Thrown past a limit, to stop where the reading is. */
class Full extends Error {}

class Lines {
	readonly lines: DataLine[] = [];
	private tokens = 0;

	add(depth: number, tokens: DataToken[]): number {
		this.tokens += tokens.length;
		if (this.lines.length >= MAX_DATA_LINES || this.tokens > MAX_DATA_TOKENS) throw new Full();
		this.lines.push({ number: this.lines.length + 1, depth, tokens, end: null, children: 0 });
		return this.lines.length - 1;
	}

	append(extra: DataToken): void {
		this.lines[this.lines.length - 1]?.tokens.push(extra);
	}
}

interface Open {
	line: number;
	children: number;
	/** The closing bracket of JSON, or the name of an XML element. */
	close: string;
}

function tree(format: DataTree["format"], out: Lines, open: Open[], read: () => boolean): DataTree | null {
	let truncated = false;
	try {
		if (!read()) return null;
	} catch (error) {
		if (!(error instanceof Full)) return null;
		truncated = true;
		const last = out.lines.length - 1;
		for (const frame of open) {
			out.lines[frame.line]!.end = last;
			out.lines[frame.line]!.children = frame.children;
		}
	}
	return { format, lines: out.lines, truncated };
}

/* -------------------------------------------------------------------- JSON */

const JSON_NUMBER = /-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?/y;

/** The end of the string that starts at `from`, past its closing quote, or -1. */
function stringEnd(source: string, from: number): number {
	for (let at = from + 1; at < source.length; at += 1) {
		const code = source.charCodeAt(at);
		if (code === 34) return at + 1;
		if (code < 32) return -1;
		if (code !== 92) continue;
		const next = source[at + 1];
		if (next === "u") {
			if (!/^[0-9a-fA-F]{4}$/.test(source.slice(at + 2, at + 6))) return -1;
			at += 5;
		} else if (next !== undefined && '"\\/bfnrt'.includes(next)) {
			at += 1;
		} else {
			return -1;
		}
	}
	return -1;
}

/** JSON, or JSON Lines: one whole value on each line. */
export function jsonTree(source: string): DataTree | null {
	if (source.length > MAX_DATA_SOURCE) return null;
	const out = new Lines();
	const open: Open[] = [];
	let at = source.charCodeAt(0) === 0xfeff ? 1 : 0;

	/** Skips white space and says whether a new line was in it. */
	const space = (): boolean => {
		let newline = false;
		for (; at < source.length; at += 1) {
			const code = source.charCodeAt(at);
			if (code === 10) newline = true;
			else if (code !== 32 && code !== 9 && code !== 13) break;
		}
		return newline;
	};

	/** One value, containers and all, without recursion. */
	const value = (): boolean => {
		for (;;) {
			space();
			const frame = open[open.length - 1];
			const before: DataToken[] = [];
			if (frame?.close === "}") {
				const end = source[at] === '"' ? stringEnd(source, at) : -1;
				if (end < 0) return false;
				before.push(token("key", source.slice(at, end)), punctuation(": "));
				at = end;
				space();
				if (source[at] !== ":") return false;
				at += 1;
				space();
			}
			if (frame) frame.children += 1;

			const first = source[at];
			if (first === "{" || first === "[") {
				const close = first === "{" ? "}" : "]";
				at += 1;
				space();
				if (source[at] === close) {
					at += 1;
					out.add(open.length, [...before, punctuation(first + close)]);
				} else {
					open.push({ line: out.add(open.length, [...before, punctuation(first)]), children: 0, close });
					continue;
				}
			} else {
				let kind: DataTokenKind;
				let end: number;
				if (first === '"') {
					kind = "string";
					end = stringEnd(source, at);
				} else if (source.startsWith("true", at) || source.startsWith("false", at)) {
					kind = "boolean";
					end = at + (first === "t" ? 4 : 5);
				} else if (source.startsWith("null", at)) {
					kind = "null";
					end = at + 4;
				} else {
					kind = "number";
					JSON_NUMBER.lastIndex = at;
					end = JSON_NUMBER.test(source) ? JSON_NUMBER.lastIndex : -1;
				}
				if (end < 0) return false;
				out.add(open.length, [...before, token(kind, source.slice(at, end))]);
				at = end;
			}

			// After a value: a comma and the next, or the ends of what holds it.
			for (;;) {
				const holder = open[open.length - 1];
				if (!holder) return true;
				space();
				if (source[at] === ",") {
					at += 1;
					out.append(punctuation(","));
					break;
				}
				if (source[at] !== holder.close) return false;
				at += 1;
				const line = out.add(open.length - 1, [punctuation(holder.close)]);
				out.lines[holder.line]!.end = line;
				out.lines[holder.line]!.children = holder.children;
				open.pop();
			}
		}
	};

	return tree("json", out, open, () => {
		let values = 0;
		let broken = false;
		space();
		while (at < source.length) {
			const from = at;
			if (!value()) return false;
			const newlineInside = source.slice(from, at).includes("\n");
			values += 1;
			broken ||= newlineInside;
			const newline = space();
			if (at < source.length && !newline) return false;
			// Several values are JSON Lines, where none may run over lines.
			if (broken && (values > 1 || at < source.length)) return false;
		}
		return values > 0;
	});
}

/* --------------------------------------------------------------------- XML */

const NAME = /[^\s<>/="'&?!]+/y;
const BARE_AMPERSAND = /&(?!(?:#\d+|#x[0-9a-fA-F]+|[^\s&;#<]+);)/;

type Piece =
	| { type: "start"; name: string; tokens: DataToken[]; empty: boolean }
	| { type: "end"; name: string }
	/** Character data; blank runs are never returned. */
	| { type: "text"; raw: string }
	/** A comment, CDATA section, processing instruction or DOCTYPE, as written. */
	| { type: "other"; kind: "comment" | "text" | "tag"; raw: string; doctype: boolean };

/** The end of a DOCTYPE: the first `>` outside quotes, comments and the internal subset. */
function doctypeEnd(source: string, from: number): number {
	let subset = 0;
	for (let at = from + 2; at < source.length; at += 1) {
		const character = source[at]!;
		if (character === '"' || character === "'") {
			at = source.indexOf(character, at + 1);
		} else if (source.startsWith("<!--", at)) {
			at = source.indexOf("-->", at + 4);
		} else if (character === "[") {
			subset += 1;
		} else if (character === "]") {
			subset -= 1;
		} else if (character === ">" && subset <= 0) {
			return at + 1;
		}
		if (at < 0) return -1;
	}
	return -1;
}

/** The next piece of the document and where it ends, or null when it is not well formed. */
function piece(source: string, from: number): { piece: Piece; end: number } | null {
	if (source[from] !== "<") {
		let end = source.indexOf("<", from);
		if (end < 0) end = source.length;
		const raw = source.slice(from, end);
		if (BARE_AMPERSAND.test(raw)) return null;
		return { piece: { type: "text", raw }, end };
	}
	const block = (close: string, kind: "comment" | "text" | "tag", skip: number) => {
		const found = source.indexOf(close, from + skip);
		if (found < 0) return null;
		const end = found + close.length;
		return { piece: { type: "other", kind, raw: source.slice(from, end), doctype: false } as Piece, end };
	};
	if (source.startsWith("<!--", from)) return block("-->", "comment", 4);
	if (source.startsWith("<![CDATA[", from)) return block("]]>", "text", 9);
	if (source.startsWith("<?", from)) return block("?>", "tag", 2);
	if (source.startsWith("<!DOCTYPE", from)) {
		const end = doctypeEnd(source, from);
		if (end < 0) return null;
		return { piece: { type: "other", kind: "comment", raw: source.slice(from, end), doctype: true }, end };
	}

	let at = from + 1;
	const closing = source[at] === "/";
	if (closing) at += 1;
	const name = () => {
		NAME.lastIndex = at;
		const found = NAME.exec(source)?.[0];
		if (!found || /^[-.\d]/.test(found)) return null;
		at += found.length;
		return found;
	};
	const space = () => {
		const start = at;
		while (at < source.length && " \t\r\n".includes(source[at]!)) at += 1;
		return at > start;
	};

	const tag = name();
	if (tag === null) return null;
	if (closing) {
		space();
		return source[at] === ">" ? { piece: { type: "end", name: tag }, end: at + 1 } : null;
	}
	const tokens: DataToken[] = [token("tag", `<${tag}`)];
	const seen = new Set<string>();
	for (;;) {
		const spaced = space();
		if (source.startsWith("/>", at)) {
			tokens.push(token("tag", "/>"));
			return { piece: { type: "start", name: tag, tokens, empty: true }, end: at + 2 };
		}
		if (source[at] === ">") {
			tokens.push(token("tag", ">"));
			return { piece: { type: "start", name: tag, tokens, empty: false }, end: at + 1 };
		}
		const attribute = spaced ? name() : null;
		if (attribute === null || seen.has(attribute) || seen.size >= 10_000) return null;
		seen.add(attribute);
		space();
		if (source[at] !== "=") return null;
		at += 1;
		space();
		const quote = source[at];
		if (quote !== '"' && quote !== "'") return null;
		const close = source.indexOf(quote, at + 1);
		if (close < 0) return null;
		const value = source.slice(at, close + 1);
		if (value.includes("<") || BARE_AMPERSAND.test(value)) return null;
		at = close + 1;
		tokens.push(
			punctuation(" "),
			token("attribute", attribute),
			punctuation("="),
			token("attribute-value", value.replace(/\r?\n/g, " ")),
		);
	}
}

export function xmlTree(source: string): DataTree | null {
	if (source.length > MAX_DATA_SOURCE) return null;
	const out = new Lines();
	const open: Open[] = [];
	let at = source.charCodeAt(0) === 0xfeff ? 1 : 0;

	/** Text and the other pieces, a line to each line they are written on. */
	const write = (kind: DataTokenKind, raw: string, trim: boolean) => {
		let start = 0;
		while (start <= raw.length) {
			let end = raw.indexOf("\n", start);
			if (end < 0) end = raw.length;
			const line = raw.slice(start, end);
			const shown = trim ? line.trim() : line.replace(/\r$/, "");
			if (shown !== "") out.add(open.length, [token(kind, shown)]);
			start = end + 1;
		}
	};

	return tree("xml", out, open, () => {
		let roots = 0;
		let doctype = false;
		while (at < source.length) {
			const read = piece(source, at);
			if (!read) return false;
			at = read.end;
			const found = read.piece;
			const holder = open[open.length - 1];

			if (found.type === "text") {
				if (found.raw.trim() === "") continue;
				if (!holder) return false;
				holder.children += 1;
				write("text", found.raw, true);
			} else if (found.type === "other") {
				if (found.doctype) {
					if (doctype || roots > 0) return false;
					doctype = true;
				}
				const cdata = found.kind === "text";
				if (cdata && !holder) return false;
				if (holder) holder.children += 1;
				write(found.kind, found.raw, !cdata);
			} else if (found.type === "end") {
				if (!holder || holder.close !== found.name) return false;
				open.pop();
				const line = out.add(open.length, [token("tag", `</${found.name}>`)]);
				out.lines[holder.line]!.end = line;
				out.lines[holder.line]!.children = holder.children;
			} else {
				if (!holder && (roots += 1) > 1) return false;
				if (holder) holder.children += 1;
				if (found.empty) {
					out.add(open.length, found.tokens);
					continue;
				}
				// An element that holds nothing, or one short text, stays on its line.
				let next = at < source.length ? piece(source, at) : null;
				const inside: DataToken[] = [];
				if (next?.piece.type === "text" && !next.piece.raw.trim().includes("\n")) {
					const words = next.piece.raw.trim();
					if (words !== "") inside.push(token("text", words));
					next = next.end < source.length ? piece(source, next.end) : null;
				}
				if (next?.piece.type === "end" && next.piece.name === found.name) {
					out.add(open.length, [...found.tokens, ...inside, token("tag", `</${found.name}>`)]);
					at = next.end;
					continue;
				}
				open.push({ line: out.add(open.length, found.tokens), children: 0, close: found.name });
			}
		}
		return roots === 1 && open.length === 0;
	});
}

export function dataTree(source: string, format: DataTree["format"]): DataTree | null {
	return format === "json" ? jsonTree(source) : xmlTree(source);
}
