/**
 * Pages. A page is a document of kind `page` (decision 61): written in blocks
 * rather than generated from a template or imported as a PDF, and kept like any
 * other document, so its owner, its listing, its timeline and its delete are
 * the ones documents already have.
 *
 * The blocks are stored as JSON and `body_html` is compiled from them on every
 * save, so anything that reads a document's body keeps working. A page has no
 * PDF and no signature, and `documents.ts` is where it is listed and removed.
 */
import { and, eq, isNull } from "drizzle-orm";
import { IMAGE_PATH, blocksToHtml, cleanBlocks, escapeHtml, newBlockId, plainText, type Block } from "../../shared/blocks";
import type { PageDetail, PageInput, PagePatch, PageTextReplaced } from "../../shared/types";
import { getDb, type Db } from "../db";
import { now, uuidv7 } from "../db/columns";
import { documents } from "../db/schema";
import { resolveOwner } from "./document-owner";
import { resolvePlace } from "./document-place";
import * as docs from "./documents";
import * as pictures from "./page-images";

const MAX_TITLE = 300;

export class PageTextError extends Error {
	readonly code: "NOTHING_TO_FIND" | "NOT_FOUND";
	constructor(code: PageTextError["code"], message: string) {
		super(message);
		this.name = "PageTextError";
		this.code = code;
	}
}

function cleanTitle(value: unknown): string {
	if (typeof value !== "string") throw new Error("A page title is text.");
	const title = value.replace(/\s+/g, " ").trim();
	if (title.length > MAX_TITLE) throw new Error(`A page title can be at most ${MAX_TITLE} characters.`);
	return title;
}

/** A new page starts with one empty line to type in, which is what the editor shows. */
function emptyBlocks(): Block[] {
	return [{ id: newBlockId(), type: "text", text: "" }];
}

/**
 * A picture in a page is a file in that page's own folder, put there by
 * page-images.ts. A block that names any other page's file, or one before the
 * page exists, is refused rather than quietly followed.
 */
function checkImages(blocks: Block[], pageId: string | null): void {
	for (const block of blocks) {
		if (block.type !== "image") continue;
		const owner = IMAGE_PATH.exec(block.path)?.[1];
		if (pageId === null) throw new Error("Add a picture once the page exists. It is a file the page keeps.");
		if (owner !== pageId) throw new Error("A picture can only come from the page it is shown on.");
	}
}

function readBlocks(json: string | null): Block[] {
	if (!json) return [];
	try {
		return cleanBlocks(JSON.parse(json));
	} catch {
		return [];
	}
}

export async function create(input: PageInput = {}, db: Db = getDb()): Promise<PageDetail> {
	const title = input.title === undefined ? "Untitled page" : cleanTitle(input.title) || "Untitled page";
	const blocks = input.blocks === undefined ? emptyBlocks() : cleanBlocks(input.blocks);
	checkImages(blocks, null);
	const owner = resolvePlace(input, db);
	const stamp = now();
	const row = db
		.insert(documents)
		.values({
			clientId: owner.clientId,
			projectId: owner.projectId,
			title,
			bodyHtml: blocksToHtml(blocks),
			blocksJson: JSON.stringify(blocks),
			isSpecimen: false,
			sourceKind: "page",
			createdAt: stamp,
			updatedAt: stamp,
		})
		.returning()
		.get();
	return get(row.id, db);
}

export async function get(id: string, db: Db = getDb()): Promise<PageDetail> {
	const row = db
		.select()
		.from(documents)
		.where(and(eq(documents.id, id), isNull(documents.deletedAt), eq(documents.sourceKind, "page")))
		.get();
	if (!row) throw new Error(`No page with id "${id}". It may have been deleted, or it is not a page.`);
	const record = await docs.get(id, db);
	if (!record) throw new Error(`No page with id "${id}". It may have been deleted.`);
	return { document: record, blocks: readBlocks(row.blocksJson) };
}

/**
 * A copy of a page, kept in a place: its blocks, its status and its date, with
 * every picture copied into the new page's own folder, so the two never share
 * a file and changing or deleting one leaves the other whole.
 *
 * The pictures are copied first and the row is written once, last, so a copy
 * that fails has no row, and what it had copied by then is taken away.
 */
export async function copyPage(
	id: string,
	place: { clientId: string | null; projectId: string | null },
	title: string,
	db: Db = getDb(),
): Promise<PageDetail> {
	const source = await get(id, db);
	const copyId = uuidv7();
	const stamp = now();
	try {
		const blocks = pictures.copyInto(copyId, source.blocks);
		checkImages(blocks, copyId);
		db.insert(documents)
			.values({
				id: copyId,
				clientId: place.clientId,
				projectId: place.projectId,
				title: cleanTitle(title) || "Untitled page",
				statusId: source.document.statusId,
				issuedOn: source.document.issuedOn,
				bodyHtml: blocksToHtml(blocks),
				blocksJson: JSON.stringify(blocks),
				isSpecimen: false,
				sourceKind: "page",
				createdAt: stamp,
				updatedAt: stamp,
			})
			.run();
	} catch (cause) {
		pictures.discardCopies(copyId);
		throw cause;
	}
	return get(copyId, db);
}

const INLINE_PART = /(<[^>]*>)|([^<]+)/g;

/** Replaces within the words of a line and leaves its marks and link addresses alone. */
function replaceInline(html: string, find: string, replacement: string, count: () => void): string {
	return html.replace(INLINE_PART, (whole, tag: string | undefined, words: string | undefined) => {
		if (tag !== undefined || words === undefined) return whole;
		const pieces = plainText(words).split(find);
		if (pieces.length === 1) return whole;
		for (let index = 1; index < pieces.length; index += 1) count();
		return escapeHtml(pieces.join(replacement));
	});
}

function replaceInBlocks(blocks: Block[], find: string, replacement: string): { blocks: Block[]; replaced: number } {
	let replaced = 0;
	const count = () => {
		replaced += 1;
	};
	const plain = (text: string) => {
		const pieces = text.split(find);
		for (let index = 1; index < pieces.length; index += 1) count();
		return pieces.join(replacement);
	};
	const next = blocks.map((block): Block => {
		if (block.type === "table") {
			return { ...block, header: block.header.map(plain), rows: block.rows.map((row) => row.map(plain)) };
		}
		if (block.type === "image") return { ...block, alt: plain(block.alt) };
		return { ...block, text: replaceInline(block.text, find, replacement, count) };
	});
	return { blocks: next, replaced };
}

async function prepareReplace(id: string, find: string, replacement: string, db: Db) {
	if (typeof find !== "string" || find.length === 0) throw new PageTextError("NOTHING_TO_FIND", "Give the text to look for.");
	if (typeof replacement !== "string") throw new PageTextError("NOTHING_TO_FIND", "Give the text to put in its place. It may be empty.");
	const page = await get(id, db);
	const result = replaceInBlocks(page.blocks, find, replacement);
	if (result.replaced === 0) {
		throw new PageTextError(
			"NOT_FOUND",
			`"${find}" is not on this page. The search is exact and does not cross bold, italic or a link. Read it with pages.get.`,
		);
	}
	return { page, ...result };
}

/** What a person reads before approving a replacement. */
export async function reviewReplaceText(id: string, find: string, replacement: string, db: Db = getDb()) {
	const { page, replaced } = await prepareReplace(id, find, replacement, db);
	const places = `${replaced} ${replaced === 1 ? "place" : "places"}`;
	return {
		summary: `Replace text in "${page.document.title}"`,
		preview: `Replaces in ${places}.\n\nFind:\n${find}\n\nWith:\n${replacement}`,
	};
}

/** Every occurrence of a piece of text in a page's blocks, matched exactly. The title is not touched. */
export async function replaceText(
	id: string,
	find: string,
	replacement: string,
	db: Db = getDb(),
): Promise<PageTextReplaced> {
	const { blocks, replaced } = await prepareReplace(id, find, replacement, db);
	const page = await update(id, { blocks }, db);
	return { page, replaced };
}

/** Fields left out are untouched. Saved as it is typed, so there is no draft. */
export async function update(id: string, patch: PagePatch, db: Db = getDb()): Promise<PageDetail> {
	const current = await get(id, db);
	const set: Partial<typeof documents.$inferInsert> = { updatedAt: now() };
	if (patch.title !== undefined) set.title = cleanTitle(patch.title) || "Untitled page";
	if (patch.blocks !== undefined) {
		const blocks = cleanBlocks(patch.blocks);
		checkImages(blocks, id);
		set.blocksJson = JSON.stringify(blocks);
		set.bodyHtml = blocksToHtml(blocks);
	}
	if (patch.clientId !== undefined || patch.projectId !== undefined) {
		const owner = resolveOwner(
			{
				clientId: patch.clientId !== undefined ? patch.clientId : current.document.clientId,
				projectId: patch.projectId !== undefined ? patch.projectId : current.document.projectId,
			},
			db,
		);
		set.clientId = owner.clientId;
		set.projectId = owner.projectId;
	}
	db.update(documents)
		.set(set)
		.where(and(eq(documents.id, id), isNull(documents.deletedAt)))
		.run();
	return get(id, db);
}
