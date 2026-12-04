/**
 * Plain Node through Vitest, on an in-memory database built from the committed
 * migrations, with notes written straight into the table the way an older
 * install holds them.
 */
import { resolve } from "node:path";
import { eq } from "drizzle-orm";
import { describe, expect, it } from "vitest";
import { blocksText, plainText } from "../../shared/blocks";
import { createDrizzle, type Db } from "../db";
import { documents, notes } from "../db/schema";
import { runMigrations } from "../db/migrate";
import { openDatabase } from "../db/node-sqlite-shim";
import * as clients from "./clients";
import * as pages from "./pages";
import * as projects from "./projects";
import { convertNotesToPages, noteToBlocks } from "./notes-to-pages";

const MIGRATIONS = resolve(process.cwd(), "electron/main/db/migrations");

function freshDb(): Db {
	const connection = openDatabase(":memory:");
	runMigrations(connection, MIGRATIONS);
	return createDrizzle(connection);
}

type Seed = { title: string; body: string; clientId?: string; projectId?: string; deletedAt?: string };

function addNote(db: Db, seed: Seed, stamp: string) {
	return db
		.insert(notes)
		.values({ ...seed, createdAt: stamp, updatedAt: stamp })
		.returning()
		.get();
}

describe("noteToBlocks", () => {
	it("maps a checklist, headings, bullets and text", () => {
		const blocks = noteToBlocks("# Plan\n- [x] Sharpen\n- [ ] Order screws\n- loose end\nA paragraph.");
		expect(blocks.map((block) => block.type)).toEqual(["heading", "check", "check", "bullet", "text"]);
		expect(blocks[1]).toMatchObject({ done: true });
		expect(blocks[2]).toMatchObject({ done: false });
		expect(blocksText(blocks)).toBe("Plan Sharpen Order screws loose end A paragraph.");
	});

	it("keeps numbered items, quotes and code as text with their words", () => {
		const blocks = noteToBlocks("1. First\n2. Second\n> Said so\n```\nconst a = 1;\n```");
		expect(blocks.every((block) => block.type === "text")).toBe(true);
		expect(blocks.map((block) => plainText((block as { text: string }).text))).toEqual(["1. First", "2. Second", "Said so", "const a = 1;"]);
	});

	it("turns a pipe table into a table block", () => {
		const blocks = noteToBlocks("| Item | Price |\n| --- | --- |\n| Oak | 40 |");
		expect(blocks).toHaveLength(1);
		expect(blocks[0]).toMatchObject({ type: "table", header: ["Item", "Price"], rows: [["Oak", "40"]] });
	});

	it("keeps bold, italic and a safe link, and escapes markup", () => {
		const [block] = noteToBlocks("**Bold** and *italic* and [site](https://example.com) <b>x</b> & more");
		const text = (block as { text: string }).text;
		expect(text).toContain("<b>Bold</b>");
		expect(text).toContain("<i>italic</i>");
		expect(text).toContain('<a href="https://example.com/">site</a>');
		expect(plainText(text)).toContain("<b>x</b> & more");
	});

	it("keeps a link that a page may not follow as words", () => {
		const [block] = noteToBlocks("[click](javascript:alert(1))");
		expect(plainText((block as { text: string }).text)).toBe("click (javascript:alert(1))");
	});

	it("gives an empty note no blocks", () => {
		expect(noteToBlocks("\n\n")).toEqual([]);
	});
});

describe("convertNotesToPages", () => {
	it("files each note where it was, with its words and dates, and only once", async () => {
		const db = freshDb();
		const client = await clients.create({ name: "Peeters" }, db);
		const project = await projects.create({ name: "Dining table", clientId: client.id }, db);
		const own = await projects.create({ name: "Workshop" }, db);

		addNote(db, { title: "Client only", body: "Call back on Friday", clientId: client.id }, "2026-01-05T08:00:00.000Z");
		addNote(db, { title: "On a project", body: "Oak arrives", projectId: project.id }, "2026-01-06T08:00:00.000Z");
		addNote(db, { title: "Own project", body: "Sweep the floor", projectId: own.id }, "2026-01-06T09:00:00.000Z");
		addNote(db, { title: "Loose", body: "- [x] Chisels\n- [ ] Glue" }, "2026-01-07T08:00:00.000Z");
		addNote(db, { title: "Gone", body: "Deleted before", deletedAt: "2026-01-08T08:00:00.000Z" }, "2026-01-02T08:00:00.000Z");

		expect(await convertNotesToPages(db)).toEqual({ converted: 4 });

		const pageRows = db.select().from(documents).where(eq(documents.sourceKind, "page")).all();
		expect(pageRows).toHaveLength(4);
		const byTitle = new Map(pageRows.map((row) => [row.title, row]));

		expect(byTitle.get("Client only")).toMatchObject({ clientId: client.id, projectId: null, createdAt: "2026-01-05T08:00:00.000Z", updatedAt: "2026-01-05T08:00:00.000Z" });
		// A project that has a client brings the client along.
		expect(byTitle.get("On a project")).toMatchObject({ clientId: client.id, projectId: project.id });
		expect(byTitle.get("Own project")).toMatchObject({ clientId: null, projectId: own.id });
		expect(byTitle.get("Loose")).toMatchObject({ clientId: null, projectId: null });

		const loose = await pages.get(byTitle.get("Loose")!.id, db);
		expect(loose.blocks.map((block) => block.type)).toEqual(["check", "check"]);
		expect(blocksText(loose.blocks)).toBe("Chisels Glue");
		const onProject = await pages.get(byTitle.get("On a project")!.id, db);
		expect(blocksText(onProject.blocks)).toBe("Oak arrives");

		expect(db.select().from(notes).all().every((note) => note.deletedAt !== null)).toBe(true);
		expect(pageRows.some((row) => row.title === "Gone")).toBe(false);

		const before = db.select().from(documents).all().length;
		expect(await convertNotesToPages(db)).toEqual({ converted: 0 });
		expect(db.select().from(documents).all()).toHaveLength(before);
	});

	it("names an untitled note and keeps two with one title apart", async () => {
		const db = freshDb();
		addNote(db, { title: "", body: "words" }, "2026-02-01T08:00:00.000Z");
		addNote(db, { title: "Same", body: "one" }, "2026-02-02T08:00:00.000Z");
		addNote(db, { title: "Same", body: "two" }, "2026-02-03T08:00:00.000Z");
		await convertNotesToPages(db);
		const titles = db.select().from(documents).where(eq(documents.sourceKind, "page")).all().map((row) => row.title).sort();
		expect(titles).toEqual(["Same", "Same (2)", "Untitled note"]);
	});

	it("keeps a note whose client has gone, in Files", async () => {
		const db = freshDb();
		const client = await clients.create({ name: "Gone Ltd" }, db);
		addNote(db, { title: "Orphan", body: "kept", clientId: client.id }, "2026-02-01T08:00:00.000Z");
		await clients.remove(client.id, db);
		await convertNotesToPages(db);
		const page = db.select().from(documents).where(eq(documents.sourceKind, "page")).get();
		expect(page).toMatchObject({ title: "Orphan", clientId: null, projectId: null });
	});
});
