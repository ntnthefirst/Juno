/**
 * Notes stopped being a place (decision 91). On launch, after the migrations
 * and the seed, every live note is written again as a page, kept where the
 * note was (a project's Documents tab, a client's, or Files), and the note is
 * soft deleted. A second launch finds no live note and changes nothing.
 *
 * The page is made by `pages.create`, so its owner rule, its listing and its
 * compiled body are the ones every page has. Only the two timestamps are then
 * set back to the note's, so a page is dated by when the words were written.
 */
import { and, eq, isNull, sql } from "drizzle-orm";
import { MAX_BLOCKS, cleanBlocks, escapeHtml, newBlockId, safeLinkHref, sanitiseInline, type Block } from "../../shared/blocks";
import { getDb, type Db } from "../db";
import { now } from "../db/columns";
import { documents, notes } from "../db/schema";
import { availableTitle } from "./document-place";
import * as pages from "./pages";

/** Under the length a block keeps, so a long paragraph is split rather than cut. */
const CHUNK = 15_000;

/** Inline Markdown to the small subset a block holds: bold, italic, links. Code marks are dropped, their text kept. */
function inline(text: string): string {
	let out = escapeHtml(text);
	out = out.replace(/`([^`]+)`/g, "$1");
	out = out.replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, (_all, label: string, target: string) => {
		const href = safeLinkHref(target.replace(/&amp;/g, "&"));
		return href ? `<a href="${escapeHtml(href).replace(/"/g, "&quot;")}">${label}</a>` : `${label} (${target})`;
	});
	out = out.replace(/\*\*([^*\s](?:[^*]*[^*\s])?)\*\*/g, "<b>$1</b>");
	out = out.replace(/__([^_\s](?:[^_]*[^_\s])?)__/g, "<b>$1</b>");
	out = out.replace(/(^|[^*\w])\*([^*\s](?:[^*]*[^*\s])?)\*(?![*\w])/g, "$1<i>$2</i>");
	out = out.replace(/(^|[^_\w])_([^_\s](?:[^_]*[^_\s])?)_(?![_\w])/g, "$1<i>$2</i>");
	return sanitiseInline(out);
}

function chunks(text: string): string[] {
	if (text.length <= CHUNK) return [text];
	const parts: string[] = [];
	for (let at = 0; at < text.length; at += CHUNK) parts.push(text.slice(at, at + CHUNK));
	return parts;
}

function cellsOf(line: string): string[] {
	return line
		.trim()
		.replace(/^\|/, "")
		.replace(/\|$/, "")
		.split("|")
		.map((cell) => cell.trim());
}

const isTableRow = (line: string) => /^\s*\|.*\|\s*$/.test(line);
const isTableRule = (line: string) => /^\s*\|[\s:|-]+\|\s*$/.test(line) && line.includes("-");

/**
 * A note's Markdown as blocks. Checklists, headings, bullets, tables, bold,
 * italic and links map to their block; a numbered item, a quote or a line of
 * code stays a text block with its words. Nothing is dropped but the marks.
 */
export function noteToBlocks(markdown: string): Block[] {
	const blocks: Block[] = [];
	const lines = markdown.replace(/\r\n/g, "\n").split("\n");
	const plain = (text: string) => {
		for (const part of chunks(text)) blocks.push({ id: newBlockId(), type: "text", text: inline(part) });
	};
	let fenced = false;
	for (let i = 0; i < lines.length; i += 1) {
		const line = lines[i] ?? "";
		if (/^\s*```/.test(line)) {
			fenced = !fenced;
			continue;
		}
		if (fenced) {
			if (line.trim() !== "") blocks.push({ id: newBlockId(), type: "text", text: escapeHtml(line.slice(0, CHUNK)) });
			continue;
		}
		if (line.trim() === "" || /^\s*([-*_])(\s*\1){2,}\s*$/.test(line)) continue;

		if (isTableRow(line) && isTableRule(lines[i + 1] ?? "")) {
			const header = cellsOf(line);
			const rows: string[][] = [];
			let at = i + 2;
			while (at < lines.length && isTableRow(lines[at] ?? "")) {
				rows.push(cellsOf(lines[at] ?? ""));
				at += 1;
			}
			blocks.push({ id: newBlockId(), type: "table", header, rows });
			i = at - 1;
			continue;
		}
		const check = /^\s*[-*+]\s+\[( |x|X)\]\s?(.*)$/.exec(line);
		if (check) {
			blocks.push({ id: newBlockId(), type: "check", text: inline((check[2] ?? "").slice(0, CHUNK)), done: check[1] !== " " });
			continue;
		}
		const bullet = /^\s*[-*+]\s+(.*)$/.exec(line);
		if (bullet) {
			blocks.push({ id: newBlockId(), type: "bullet", text: inline((bullet[1] ?? "").slice(0, CHUNK)) });
			continue;
		}
		const heading = /^\s*#{1,6}\s+(.*)$/.exec(line);
		if (heading) {
			blocks.push({ id: newBlockId(), type: "heading", text: inline((heading[1] ?? "").slice(0, CHUNK)) });
			continue;
		}
		const quote = /^\s*>\s?(.*)$/.exec(line);
		plain(quote ? (quote[1] ?? "") : line.trim());
	}
	if (blocks.length <= MAX_BLOCKS) return blocks;
	// Past the limit the rest is kept as long text blocks, so no words are lost.
	const rest = blocks
		.slice(MAX_BLOCKS - 1)
		.map((block) => ("text" in block ? block.text : ""))
		.filter((text) => text !== "");
	const merged: Block[] = blocks.slice(0, MAX_BLOCKS - 1);
	let current = "";
	for (const text of rest) {
		if (current.length + text.length + 1 > CHUNK && current !== "") {
			merged.push({ id: newBlockId(), type: "text", text: current });
			current = "";
		}
		current += (current ? " " : "") + text;
	}
	if (current !== "") merged.push({ id: newBlockId(), type: "text", text: current });
	return merged;
}

/**
 * Turns every live note into a page and soft deletes the note. One
 * transaction around the lot, begun by hand because the page service is
 * async; nothing else touches the database this early in a launch.
 */
export async function convertNotesToPages(db: Db = getDb()): Promise<{ converted: number }> {
	const live = db.select().from(notes).where(isNull(notes.deletedAt)).orderBy(notes.createdAt, notes.id).all();
	if (live.length === 0) return { converted: 0 };
	db.run(sql`BEGIN IMMEDIATE`);
	try {
		for (const note of live) {
			const blocks = cleanBlocks(noteToBlocks(note.body));
			const name = note.title.trim() === "" ? "Untitled note" : note.title;
			const wanted = blocks.length > 0 ? blocks : undefined;
			const place = { clientId: note.clientId, projectId: note.projectId };
			let made;
			try {
				made = await pages.create({ title: availableTitle(place, name, db), blocks: wanted, ...place }, db);
			} catch {
				// A client or project that has since gone: the page is kept in Files rather than lost.
				const none = { clientId: null, projectId: null };
				made = await pages.create({ title: availableTitle(none, name, db), blocks: wanted, ...none }, db);
			}
			db.update(documents)
				.set({ createdAt: note.createdAt, updatedAt: note.updatedAt })
				.where(and(eq(documents.id, made.document.id), isNull(documents.deletedAt)))
				.run();
			const stamp = now();
			db.update(notes).set({ deletedAt: stamp, updatedAt: stamp }).where(eq(notes.id, note.id)).run();
		}
		db.run(sql`COMMIT`);
	} catch (error) {
		db.run(sql`ROLLBACK`);
		throw error;
	}
	return { converted: live.length };
}
