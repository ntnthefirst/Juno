/**
 * Filling in Word files. A real database, a temporary documents folder and
 * real zip packages, so what is checked is the file Word would be handed.
 */
import JSZip from "jszip";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { beforeEach, describe, expect, it } from "vitest";
import type { Db } from "../db";
import { DocumentFillError, fillDocument, listPlaceholders, reviewFill, verifyFill } from "./document-fill";
import { addVersionFromContent, importFile } from "./document-import";
import * as versions from "./document-versions";
import { configureDocumentStorage } from "./documents";
import { docxBytes, freshDb } from "./file-fixtures";

let db: Db;

beforeEach(() => {
	db = freshDb();
	configureDocumentStorage(mkdtempSync(join(tmpdir(), "juno-fill-")));
});

async function keep(fileName: string, data: Uint8Array) {
	return importFile({ source: { kind: "bytes", fileName, data: new Uint8Array(data) } }, db);
}

/** A package whose body and header are given as raw WordprocessingML. */
async function rawDocx(body: string, header?: string): Promise<Uint8Array> {
	const zip = await JSZip.loadAsync(await docxBytes(["x"]));
	const open = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"';
	zip.file("word/document.xml", `<w:document ${open}><w:body>${body}</w:body></w:document>`);
	if (header) zip.file("word/header1.xml", `<w:hdr ${open}>${header}</w:hdr>`);
	return zip.generateAsync({ type: "uint8array" });
}

async function partOfNewest(documentId: string, part = "word/document.xml"): Promise<string> {
	const zip = await JSZip.loadAsync(readFileSync(versions.latestFileOf(documentId, db).path));
	return zip.file(part)!.async("string");
}

describe("documents.fill", () => {
	it("fills a placeholder split across runs, in the body and the header, and keeps the old file", async () => {
		const split =
			"<w:p><w:r><w:rPr><w:b/></w:rPr><w:t>Klant: {{cli</w:t></w:r><w:proofErr w:type=\"spellStart\"/>" +
			'<w:r><w:t>ent_na</w:t></w:r><w:r><w:t xml:space="preserve">me}} uit {{city}}.</w:t></w:r></w:p>';
		const record = await keep("Offerte.docx", await rawDocx(split, "<w:p><w:r><w:t>{{client_name}}</w:t></w:r></w:p>"));
		const before = versions.latestFileOf(record.id, db);
		const original = readFileSync(before.path);

		const done = await fillDocument(record.id, { client_name: "Noir & <Co>" }, db);

		expect(done.filled).toEqual(["client_name"]);
		expect(done.unfilled).toEqual(["city"]);
		expect(done.version.number).toBe(2);
		expect(done.version.isLatest).toBe(true);
		expect(done.document.versionCount).toBe(2);
		expect(readFileSync(before.path)).toEqual(original);

		const body = await partOfNewest(record.id);
		expect(body).toContain('<w:t xml:space="preserve">Klant: Noir &amp; &lt;Co&gt;</w:t>');
		expect(body).toContain('<w:t xml:space="preserve"> uit {{city}}.</w:t>');
		expect(body).not.toContain("ent_na");
		expect(body).toContain("<w:b/>");
		expect(await partOfNewest(record.id, "word/header1.xml")).toContain("Noir &amp; &lt;Co&gt;");
	});

	it("turns a new line in a value into a line break", async () => {
		const record = await keep("Brief.docx", await docxBytes(["{{address}}"]));
		await fillDocument(record.id, { address: "Kerkstraat 1\n9000 Gent" }, db);
		expect(await partOfNewest(record.id)).toContain('Kerkstraat 1</w:t><w:br/><w:t xml:space="preserve">9000 Gent');
	});

	it("lists the places, each once", async () => {
		const record = await keep("Contract.docx", await docxBytes(["{{a}} {{b}}", "{{ a }} en {{datum}}"]));
		expect((await listPlaceholders(record.id, db)).placeholders).toEqual(["a", "b", "datum"]);
		expect(versions.list(record.id, db)).toHaveLength(1);
	});

	it("refuses a file that is not a .docx, with what to do", async () => {
		const record = await keep("Notes.txt", new Uint8Array(Buffer.from("{{a}}")));
		const error = await fillDocument(record.id, { a: "b" }, db).catch((cause: unknown) => cause);
		expect(error).toBeInstanceOf(DocumentFillError);
		expect((error as DocumentFillError).code).toBe("NOT_DOCX");
		expect((error as DocumentFillError).message).toMatch(/not a Word \.docx/);
		await expect(listPlaceholders(record.id, db)).rejects.toThrow(/not a Word \.docx/);
	});

	it("writes nothing when no name matches, and names the places the file has", async () => {
		const record = await keep("Brief.docx", await docxBytes(["{{naam}}"]));
		await expect(fillDocument(record.id, { name: "x" }, db)).rejects.toThrow(/Its places are: naam/);
		await expect(fillDocument(record.id, { naam: 3 }, db)).rejects.toThrow(/is not text/);
		const plain = await keep("Leeg.docx", await docxBytes(["Niets."]));
		await expect(fillDocument(plain.id, { a: "b" }, db)).rejects.toThrow(/nothing to fill/);
		expect(versions.list(record.id, db)).toHaveLength(1);
	});

	it("shows what will be written, and refuses once a newer file has arrived", async () => {
		const record = await keep("Brief.docx", await docxBytes(["{{a}} {{b}}"]));
		const review = await reviewFill(record.id, { a: "Een" }, db);
		expect(review.preview).toContain("a: Een");
		expect(review.preview).toContain("Left as they are: b");
		await verifyFill(record.id, review.seal, db);

		await addVersionFromContent({ documentId: record.id, fileName: "Nieuw.txt", text: "anders" }, db);
		await expect(verifyFill(record.id, review.seal, db)).rejects.toThrow(/changed/);
	});
});
