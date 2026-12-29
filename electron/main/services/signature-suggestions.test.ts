import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { beforeEach, describe, expect, it } from "vitest";
import type { Db } from "../db";
import { signatures } from "./document-actions";
import { importFile } from "./document-import";
import * as versions from "./document-versions";
import { configureDocumentStorage } from "./documents";
import { freshDb, textPdf } from "./file-fixtures";
import * as pages from "./pages";
import { openForSigning, reviewSignature } from "./signature-suggestions";

let db: Db;

beforeEach(() => {
	db = freshDb();
	configureDocumentStorage(mkdtempSync(join(tmpdir(), "juno-suggest-")));
});

async function contract() {
	return importFile({ source: { kind: "bytes", fileName: "Contract.pdf", data: new Uint8Array(await textPdf(["Contract"])) } }, db);
}

describe("suggesting a signature", () => {
	it("signs nothing and writes nothing", async () => {
		const record = await contract();
		const done = await openForSigning({ documentId: record.id, note: "Voor vrijdag", page: 1 }, db);

		expect(done).toMatchObject({ id: record.id, signed: false });
		expect(await signatures(record.id, db)).toEqual([]);
		expect(versions.list(record.id, db)).toHaveLength(1);
	});

	it("says what will happen before it is accepted", async () => {
		const record = await contract();
		expect(await reviewSignature({ documentId: record.id }, db)).toMatchObject({ summary: 'Sign "Contract"' });
	});

	it("refuses what could never be signed", async () => {
		const record = await contract();
		await expect(reviewSignature({ documentId: record.id, page: 0 }, db)).rejects.toThrow(/page/);
		await expect(reviewSignature({ documentId: "nope" }, db)).rejects.toThrow(/no longer exists/);
		const page = await pages.create({ title: "Afspraken" }, db);
		await expect(reviewSignature({ documentId: page.document.id }, db)).rejects.toThrow(/cannot be signed/);
		const zip = await importFile(
			{ source: { kind: "bytes", fileName: "Alles.zip", data: new Uint8Array(Buffer.from("PK nothing")) } },
			db,
		);
		await expect(reviewSignature({ documentId: zip.id }, db)).rejects.toThrow(/cannot be signed/);
	});
});
