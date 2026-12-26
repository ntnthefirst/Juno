import { describe, expect, it } from "vitest";
import { fileTypeIconKey } from "./file-type-icon";

describe("fileTypeIconKey", () => {
	it("goes by the extension first", () => {
		expect(fileTypeIconKey("Contract.docx", "application/octet-stream")).toBe("docx");
		expect(fileTypeIconKey("budget.xlsx", "")).toBe("xlsx");
		expect(fileTypeIconKey("deck.key", "")).toBe("key");
	});

	it("ignores the case of the extension", () => {
		expect(fileTypeIconKey("SCAN.PDF", "")).toBe("pdf");
		expect(fileTypeIconKey("Photo.JPG", "")).toBe("jpg");
	});

	it("sends a type without its own icon to its family", () => {
		expect(fileTypeIconKey("sheet.numbers", "")).toBe("ods");
		expect(fileTypeIconKey("backup.tar", "")).toBe("zip");
		expect(fileTypeIconKey("scan.tiff", "")).toBe("image");
	});

	it("has an icon for fonts, messages, contacts, e-books and models", () => {
		const names = ["a.ttf", "a.otf", "a.woff", "a.woff2", "a.eml", "a.msg", "a.vcf", "a.epub", "a.mobi", "a.azw"];
		const models = ["a.stl", "a.obj", "a.ply", "a.3mf", "a.gltf", "a.glb", "a.dxf"];
		for (const name of [...names, ...models]) expect(fileTypeIconKey(name, "")).toBe(name.slice(2));
	});

	it("takes the picture icon for HEIC and HEIF", () => {
		expect(fileTypeIconKey("photo.heic", "")).toBe("heic");
		expect(fileTypeIconKey("photo.heif", "")).toBe("heic");
	});

	it("falls back to the media type when the name says nothing", () => {
		expect(fileTypeIconKey("download", "application/pdf")).toBe("pdf");
		expect(fileTypeIconKey("picture", "image/avif")).toBe("image");
		expect(fileTypeIconKey("logo", "image/svg+xml")).toBe("svg");
		expect(fileTypeIconKey("clip", "video/x-unknown")).toBe("mp4");
		expect(fileTypeIconKey("notes", "text/plain")).toBe("txt");
		expect(fileTypeIconKey("message", "message/rfc822")).toBe("eml");
		expect(fileTypeIconKey("card", "text/vcard")).toBe("vcf");
	});

	it("takes the blank page for anything else", () => {
		expect(fileTypeIconKey("mystery.bin", "application/octet-stream")).toBe("blank");
		expect(fileTypeIconKey(null, "")).toBe("blank");
		expect(fileTypeIconKey(".hidden", "")).toBe("blank");
	});
});
