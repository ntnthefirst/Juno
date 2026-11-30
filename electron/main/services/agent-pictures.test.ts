/**
 * What an agent is shown of a file (decision 87), with a rasteriser that is
 * not one: the drawing needs a window, and the rules about what may be drawn,
 * how much of it and what may come back do not.
 */
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { isAgentContent } from "../../shared/agent-content";
import type { Db } from "../db";
import { configureAgentPictures, PICTURE_LIMITS, view, type RasterJob, type RasterResult } from "./agent-pictures";
import { importFile } from "./document-import";
import { configureDocumentStorage, remove as removeDocument } from "./documents";
import { freshDb, JPEG_BYTES, PNG_BYTES, textPdf } from "./file-fixtures";

const JPEG = Buffer.from(JPEG_BYTES);
const PNG = Buffer.from(PNG_BYTES);

let db: Db;
let jobs: RasterJob[];

/** Stands in for the window: a JPEG per page asked for, or one PNG for a picture. */
function drawing(pages = 5): (asked: RasterJob[]) => Promise<RasterResult[]> {
	return async (asked) => {
		jobs.push(...asked);
		return asked.map((job): RasterResult => {
			if (job.kind === "image") {
				return { totalPages: null, pictures: [{ mimeType: "image/png", data: PNG, width: 1, height: 1, page: null }] };
			}
			const last = Math.min(pages, job.firstPage + job.pageCount - 1);
			const pictures = [];
			for (let page = job.firstPage; page <= last; page += 1) {
				pictures.push({ mimeType: "image/jpeg" as const, data: JPEG, width: 1109, height: 1568, page });
			}
			return { totalPages: pages, pictures };
		});
	};
}

async function kept(fileName: string, data: Uint8Array): Promise<string> {
	const record = await importFile({ source: { kind: "bytes", fileName, data }, clientId: null }, db);
	return record.id;
}

beforeEach(() => {
	db = freshDb();
	jobs = [];
	configureDocumentStorage(mkdtempSync(join(tmpdir(), "juno-pictures-")));
	configureAgentPictures({ rasterise: drawing() });
});

afterEach(() => configureAgentPictures(null));

describe("looking at a file", () => {
	it("hands back a picture as marked content: words about it, then the picture", async () => {
		const id = await kept("foto.png", PNG_BYTES);
		const result = await view({ source: { kind: "document", documentId: id } }, db);

		expect(isAgentContent(result)).toBe(true);
		expect(result.pictures).toEqual([{ mimeType: "image/png", data: PNG.toString("base64") }]);
		expect(result.value.files).toEqual([
			{
				name: "foto.png",
				mediaType: "image/png",
				size: PNG.length,
				kind: "image",
				totalPages: null,
				shown: [{ page: null, width: 1, height: 1, mimeType: "image/png", bytes: PNG.length }],
			},
		]);
		expect(jobs).toMatchObject([{ kind: "image", mediaType: "image/png", maxEdge: 1568 }]);
		// Not a path and not an address: an agent is given the drawing and nothing that leads to the file.
		expect(JSON.stringify(result.value)).not.toMatch(/[A-Za-z]:\\|app:\/\//);
	});

	it("draws pages of a PDF from the page asked, three at most, and shares the bytes between them", async () => {
		const id = await kept("scan.pdf", await textPdf(["Bladzijde"]));
		const result = await view({ source: { kind: "document", documentId: id }, page: 2, pages: 9 }, db);

		expect(jobs).toHaveLength(1);
		expect(jobs[0]).toMatchObject({
			kind: "pdf",
			firstPage: 2,
			pageCount: PICTURE_LIMITS.maxPages,
			maxBytesEach: Math.floor(PICTURE_LIMITS.maxBytes / PICTURE_LIMITS.maxPages),
		});
		expect(result.value.files[0]).toMatchObject({ kind: "pdf", totalPages: 5 });
		expect(result.value.files[0]!.shown.map((entry) => entry.page)).toEqual([2, 3, 4]);
		expect(result.pictures).toHaveLength(3);
	});

	it("gives one picture each for a list of files, and keeps going past one that cannot be shown", async () => {
		const picture = await kept("foto.png", PNG_BYTES);
		const scan = await kept("scan.pdf", await textPdf(["Bladzijde"]));
		const notes = await kept("notities.txt", new Uint8Array(Buffer.from("alleen woorden")));
		const result = await view(
			{
				sources: [
					{ kind: "document", documentId: picture },
					{ kind: "document", documentId: notes },
					{ kind: "document", documentId: scan },
				],
				pages: 3,
			},
			db,
		);
		expect(result.pictures).toHaveLength(2);
		expect(result.value.files.map((file) => [file.name, file.shown.length])).toEqual([
			["foto.png", 1],
			[null, 0],
			["scan.pdf", 1],
		]);
		expect(result.value.files[1]!.error).toMatch(/has no picture of "notities.txt".*documents\.preview/);
		// Three files, so each PDF gives its one page and the bytes are split three ways.
		expect(jobs.find((job) => job.kind === "pdf")).toMatchObject({ pageCount: 1 });
		expect(jobs.every((job) => job.maxBytesEach === Math.floor(PICTURE_LIMITS.maxBytes / 3))).toBe(true);
	});

	it("draws an SVG as a picture and sends the drawing, never the SVG", async () => {
		const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"><script>alert(1)</script></svg>';
		const id = await kept("logo.svg", new Uint8Array(Buffer.from(svg)));
		const result = await view({ source: { kind: "document", documentId: id } }, db);
		expect(jobs[0]).toMatchObject({ kind: "image", mediaType: "image/svg+xml" });
		expect(result.pictures[0]!.mimeType).toBe("image/png");
		expect(JSON.stringify(result)).not.toContain("script");
	});

	it("refuses a file that is not a picture, a page the PDF does not have, and one that was deleted", async () => {
		const notes = await kept("notities.txt", new Uint8Array(Buffer.from("alleen woorden")));
		await expect(view({ source: { kind: "document", documentId: notes } }, db)).rejects.toThrow(/documents\.preview/);

		const scan = await kept("scan.pdf", await textPdf(["Bladzijde"]));
		await expect(view({ source: { kind: "document", documentId: scan }, page: 9 }, db)).rejects.toThrow(/has 5 pages/);

		await removeDocument(scan, db);
		await expect(view({ source: { kind: "document", documentId: scan } }, db)).rejects.toThrow(/no longer exists/);
		expect(jobs.filter((job) => job.kind === "image")).toHaveLength(0);
	});

	it("refuses nothing named, a file and a list together, more than three files, and bytes handed in", async () => {
		const id = await kept("foto.png", PNG_BYTES);
		const source = { kind: "document" as const, documentId: id };
		await expect(view({ source: null, sources: [] }, db)).rejects.toThrow(/Name one of/);
		await expect(view({ source, sources: [source] }, db)).rejects.toThrow(/not both/);
		await expect(view({ sources: [source, source, source, source] }, db)).rejects.toThrow(/At most 3 files/);
		await expect(view({ source: { kind: "bytes", fileName: "x.png", data: PNG_BYTES } }, db)).rejects.toThrow(/by its id/);
		expect(jobs).toHaveLength(0);
	});

	it("drops what a rasteriser returns that is not a small JPEG or PNG", async () => {
		const id = await kept("foto.png", PNG_BYTES);
		const source = { kind: "document" as const, documentId: id };
		const returning = (picture: { mimeType: "image/jpeg" | "image/png"; data: Buffer; width?: number }) =>
			configureAgentPictures({
				rasterise: async () => [
					{ totalPages: null, pictures: [{ width: 1, height: 1, page: null, ...picture }] },
				],
			});

		// The file's own bytes with a picture's label on them.
		returning({ mimeType: "image/jpeg", data: Buffer.from("%PDF-1.7 not a picture") });
		await expect(view({ source }, db)).rejects.toThrow(/could not be drawn/);
		// Past the ceiling for one picture.
		returning({ mimeType: "image/png", data: Buffer.concat([PNG, Buffer.alloc(PICTURE_LIMITS.maxBytes)]) });
		await expect(view({ source }, db)).rejects.toThrow(/could not be drawn/);
		// Larger than it was asked to be.
		returning({ mimeType: "image/png", data: PNG, width: 4000 });
		await expect(view({ source }, db)).rejects.toThrow(/could not be drawn/);
	});

	it("says a failed drawing in its own words, not the page's", async () => {
		const id = await kept("foto.png", PNG_BYTES);
		configureAgentPictures({
			rasterise: async () => {
				throw new Error("Script failed to execute: C:\\Users\\someone\\secret at <anonymous>:1:1");
			},
		});
		await expect(view({ source: { kind: "document", documentId: id } }, db)).rejects.toThrow(
			/^This file could not be drawn as a picture\. It may be damaged/,
		);
	});

	it("says so when nothing can draw", async () => {
		configureAgentPictures(null);
		await expect(view({ source: { kind: "document", documentId: "x" } }, db)).rejects.toThrow(/cannot draw pictures/);
	});
});
