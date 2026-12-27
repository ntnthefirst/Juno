/**
 * Copying a page (decision 104): its pictures come along as files of its own,
 * neither page can change the other afterwards, and a copy that fails leaves
 * no row and no file.
 */
import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { Block, ImageBlock } from "../../shared/blocks";
import { documents, referenceItems } from "../db/schema";
import * as clients from "./clients";
import * as clipboard from "./clipboard";
import * as organise from "./document-organise";
import * as docs from "./documents";
import { freshConnection, PNG_BYTES } from "./file-fixtures";
import * as pageImages from "./page-images";
import * as pages from "./pages";
import * as projects from "./projects";
import { ensureSeeded } from "./seed";
import { configureSettings } from "./settings";

let db: ReturnType<typeof freshConnection>["db"];
let connection: ReturnType<typeof freshConnection>["connection"];
let dir: string;

/** The same picture with a byte after its end, so two files can be told apart. */
const OTHER_PNG = new Uint8Array([...PNG_BYTES, 7]);

beforeEach(() => {
	({ db, connection } = freshConnection());
	dir = mkdtempSync(join(tmpdir(), "juno-page-copy-"));
	docs.configureDocumentStorage(dir);
});

afterEach(() => {
	rmSync(dir, { recursive: true, force: true });
});

const picturesOf = (blocks: Block[]) => blocks.filter((block): block is ImageBlock => block.type === "image");
const folders = () => (existsSync(join(dir, "pages")) ? readdirSync(join(dir, "pages")).sort() : []);
const rows = () => db.select({ id: documents.id }).from(documents).all().length;

/** A page with a line, a picture, a checked line and a second picture. */
async function illustrated(place: { clientId?: string; projectId?: string } = {}) {
	const page = await pages.create({ title: "Offerte tafel", ...place }, db);
	const id = page.document.id;
	const first = pageImages.store(id, { fileName: "tafel.png", data: PNG_BYTES }, db);
	const second = pageImages.store(id, { fileName: "stoel.png", data: OTHER_PNG }, db);
	return pages.update(
		id,
		{
			blocks: [
				{ id: "a", type: "text", text: "Een eiken tafel, <b>200 cm</b>." },
				first,
				{ id: "b", type: "check", text: "Opmeten", done: true },
				second,
			],
		},
		db,
	);
}

describe("a copied page", () => {
	it("has every block in order, and each picture in its own folder with the same bytes and caption", async () => {
		const source = await illustrated();
		const copy = await pages.get((await organise.duplicate(source.document.id, db)).id, db);

		expect(copy.blocks.map((block) => block.type)).toEqual(["text", "image", "check", "image"]);
		expect(copy.blocks[0]).toEqual(source.blocks[0]);
		expect(copy.blocks[2]).toEqual(source.blocks[2]);
		expect(copy.document.bodyHtml).toBe(source.document.bodyHtml);
		const [first, second] = picturesOf(copy.blocks);
		expect([first!.alt, second!.alt]).toEqual(["tafel", "stoel"]);
		expect(pageImages.read(first!.path)).toEqual(PNG_BYTES);
		expect(pageImages.read(second!.path)).toEqual(OTHER_PNG);
		for (const picture of [first!, second!]) {
			expect(picture.path.startsWith(`pages/${copy.document.id}/`)).toBe(true);
			expect(pageImages.absolutePath(picture.path).startsWith(join(dir, "pages", copy.document.id))).toBe(true);
		}
		// It is saved like any page, so its pictures are ones it may hold.
		expect((await pages.update(copy.document.id, { blocks: copy.blocks }, db)).blocks).toEqual(copy.blocks);
	});

	it("keeps the status and the date the original has, as a copied file does", async () => {
		const source = await illustrated();
		configureSettings(dir);
		await ensureSeeded(db);
		const statusId = db.select({ id: referenceItems.id }).from(referenceItems).limit(1).get()!.id;
		db.update(documents)
			.set({ issuedOn: "2026-12-01", statusId })
			.where(eq(documents.id, source.document.id))
			.run();
		expect(await organise.duplicate(source.document.id, db)).toMatchObject({ issuedOn: "2026-12-01", statusId });
	});

	it("lands under the client, the project or in Files it is copied to, and leaves the original where it was", async () => {
		const acme = await clients.create({ name: "Acme" }, db);
		const noord = await clients.create({ name: "Brouwerij Noord" }, db);
		const site = await projects.create({ name: "Website" }, db);
		const source = await illustrated({ clientId: acme.id });
		const id = source.document.id;

		expect(await organise.copyTo(id, { clientId: noord.id }, db)).toMatchObject({ title: "Offerte tafel", clientId: noord.id, projectId: null });
		expect(await organise.copyTo(id, { projectId: site.id }, db)).toMatchObject({ title: "Offerte tafel", clientId: null, projectId: site.id });
		const filed = await organise.copyTo(id, { clientId: null, projectId: null }, db);
		expect(filed).toMatchObject({ title: "Offerte tafel", clientId: null, projectId: null });
		for (const picture of picturesOf((await pages.get(filed.id, db)).blocks)) expect(pageImages.exists(picture.path)).toBe(true);
		expect((await pages.get(id, db)).document.clientId).toBe(acme.id);
	});

	it("pastes with its pictures after a copy in Juno", async () => {
		clipboard.configureClipboard(clipboard.memoryClipboard(), join(dir, "clipboard"));
		const source = await illustrated();
		await clipboard.copy([source.document.id], "copy", db);
		const pasted = await clipboard.paste({ clientId: null, projectId: null }, db);
		if (pasted.kind !== "documents") throw new Error("not pasted as a document");
		expect(pasted.documents[0]!.title).toBe("Offerte tafel (copy)");
		const pictures = picturesOf((await pages.get(pasted.documents[0]!.id, db)).blocks);
		expect(pictures.map((picture) => pageImages.exists(picture.path))).toEqual([true, true]);
	});

	it("can be made from a title as long as a page may have", async () => {
		const long = await pages.create({ title: "T".repeat(300) }, db);
		const one = await organise.duplicate(long.document.id, db);
		const two = await organise.duplicate(long.document.id, db);
		expect(one.title.endsWith(" (copy)")).toBe(true);
		expect(two.title.endsWith(" (copy 2)")).toBe(true);
		expect((await pages.update(two.id, { title: two.title }, db)).document.title).toBe(two.title);
	});
});

describe("the original and the copy", () => {
	it("do not change each other when either is edited, a picture taken out included", async () => {
		const source = await illustrated();
		const copyId = (await organise.duplicate(source.document.id, db)).id;
		const before = await pages.get(copyId, db);

		await pages.update(source.document.id, { title: "Anders", blocks: [{ id: "x", type: "text", text: "Leeg" }] }, db);
		for (const picture of picturesOf(source.blocks)) rmSync(pageImages.absolutePath(picture.path));
		expect(await pages.get(copyId, db)).toEqual(before);
		expect(picturesOf(before.blocks).map((picture) => pageImages.exists(picture.path))).toEqual([true, true]);

		await pages.update(copyId, { blocks: [] }, db);
		expect((await pages.get(source.document.id, db)).blocks).toEqual([{ id: "x", type: "text", text: "Leeg" }]);
	});

	it("do not change each other when either is deleted, its folder included", async () => {
		const source = await illustrated();
		const one = (await organise.duplicate(source.document.id, db)).id;
		const two = (await organise.duplicate(source.document.id, db)).id;

		await docs.remove(one, db);
		rmSync(join(dir, "pages", one), { recursive: true });
		expect(picturesOf((await pages.get(source.document.id, db)).blocks).every((picture) => pageImages.exists(picture.path))).toBe(true);

		await docs.remove(source.document.id, db);
		rmSync(join(dir, "pages", source.document.id), { recursive: true });
		expect(picturesOf((await pages.get(two, db)).blocks).every((picture) => pageImages.exists(picture.path))).toBe(true);
	});
});

describe("a copy that cannot be whole", () => {
	it("shows the same gap when a picture's file has gone, and never points at the original's folder", async () => {
		const source = await illustrated();
		const [gone] = picturesOf(source.blocks);
		rmSync(pageImages.absolutePath(gone!.path));

		const copy = await pages.get((await organise.duplicate(source.document.id, db)).id, db);
		const [first, second] = picturesOf(copy.blocks);
		expect(first).toMatchObject({ alt: "tafel" });
		expect(first!.path.startsWith(`pages/${copy.document.id}/`)).toBe(true);
		expect(pageImages.exists(first!.path)).toBe(false);
		expect(pageImages.read(second!.path)).toEqual(OTHER_PNG);
		// The file coming back for the original does not reach the copy.
		writeFileSync(pageImages.absolutePath(gone!.path), PNG_BYTES);
		expect(pageImages.exists(first!.path)).toBe(false);
	});

	it("leaves no row and no file when a picture fails halfway", async () => {
		const source = await illustrated();
		const last = pageImages.absolutePath(picturesOf(source.blocks)[1]!.path);
		// A folder where the second file was: it is there, and it cannot be copied.
		rmSync(last);
		mkdirSync(last);

		await expect(organise.duplicate(source.document.id, db)).rejects.toThrow();
		expect(rows()).toBe(1);
		expect(folders()).toEqual([source.document.id]);
		expect(pageImages.read(picturesOf(source.blocks)[0]!.path)).toEqual(PNG_BYTES);
	});

	it("leaves no row and no file when the row cannot be written", async () => {
		const source = await illustrated();
		connection.exec("CREATE TRIGGER no_more BEFORE INSERT ON documents BEGIN SELECT RAISE(ABORT, 'disk full'); END");
		await expect(organise.duplicate(source.document.id, db)).rejects.toThrow();
		expect(rows()).toBe(1);
		expect(folders()).toEqual([source.document.id]);
	});
});
