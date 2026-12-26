/**
 * TIFF, Photoshop, HEIC and camera files as pictures the window draws: decoded in
 * the file worker, served as an image with the same policy as any picture,
 * and handed to an agent and to copy as the decoded picture.
 */
import { afterEach, describe, expect, it } from "vitest";
import type { FilePreview } from "../../shared/types";
import { freshDb } from "./file-fixtures";
import { familyOf, mediaTypeFor, unshownReason } from "./file-kind";
import { configurePreview, fileForView, pictureOf, preview as previewIn, servePreview } from "./file-preview";
import { buildHeic, buildTiff, jpegHead } from "./picture-fixtures";

const db = freshDb();
const preview = (source: Parameters<typeof previewIn>[0]) => previewIn(source, db);

afterEach(() => configurePreview(null));

function bytes(fileName: string, data: Uint8Array) {
	return { kind: "bytes" as const, fileName, data };
}

function served(result: FilePreview) {
	if (!("url" in result)) throw new Error(`No address for a ${result.kind} preview.`);
	const answer = servePreview(result.url.replace("app://preview/", ""));
	if (!answer) throw new Error("The address answered nothing.");
	return answer;
}

const PIXELS = new Uint8Array(4 * 2 * 3).map((_, i) => i * 9);
const tiff = () => buildTiff({ width: 4, height: 2, photometric: 2, samples: 3, pixels: PIXELS, compression: 5 });

describe("pictures that need decoding", () => {
	it("knows which files they are", () => {
		for (const name of ["a.tif", "a.TIFF", "a.psd", "a.dng", "a.cr2", "a.cr3", "a.heic", "a.heif", "a.nef", "a.arw", "a.orf", "a.rw2"]) {
			expect(familyOf(name)).toBe("picture");
		}
		expect(unshownReason("a.heic")).toBe("Juno could not draw this picture. Open it in its app to see it.");
		expect(unshownReason("a.tif")).toBe("Juno could not draw this picture. Open it in its app to see it.");
		expect(mediaTypeFor("a.tif")).toBe("image/tiff");
	});

	it("shows a TIFF as a PNG, served with the policy that runs nothing", async () => {
		const shown = await preview(bytes("scan.tif", tiff()));
		expect(shown.kind).toBe("image");
		const answer = served(shown);
		expect(answer.contentType).toBe("image/png");
		expect(answer.csp).toBe("default-src 'none'; sandbox");
		expect([...answer.body.subarray(1, 4)]).toEqual([0x50, 0x4e, 0x47]);
		expect(answer.body.readUInt32BE(16)).toBe(4);
	});

	it("shows a HEIC photo as a PNG, and copies it as one", async () => {
		const answer = served(await preview(bytes("IMG_2041.HEIC", buildHeic())));
		expect(answer.contentType).toBe("image/png");
		expect(answer.body.readUInt32BE(16)).toBe(64);
		const copy = await pictureOf(bytes("IMG_2041.HEIC", buildHeic()), db);
		expect(copy.bytes.subarray(1, 4).toString("latin1")).toBe("PNG");
		expect(await preview(bytes("broken.heic", buildHeic().subarray(0, 40)))).toMatchObject({ kind: "none" });
	});

	it("shows a camera file as the JPEG it carries, as it is", async () => {
		const jpeg = jpegHead(1620, 1080);
		const raw = new Uint8Array(1200);
		raw.set([0x49, 0x49, 42, 0, 8, 0, 0, 0]);
		const view = new DataView(raw.buffer);
		view.setUint16(8, 2, true);
		for (const [i, [tag, value]] of [[513, 600], [514, jpeg.length]].entries()) {
			view.setUint16(10 + i * 12, tag!, true);
			view.setUint16(12 + i * 12, 4, true);
			view.setUint32(14 + i * 12, 1, true);
			view.setUint32(18 + i * 12, value!, true);
		}
		raw.set(jpeg, 600);
		const answer = served(await preview(bytes("IMG_0001.CR2", raw)));
		expect(answer.contentType).toBe("image/jpeg");
		expect([...answer.body]).toEqual([...jpeg]);
	});

	it("falls back to the sentence for a file it cannot read, without throwing", async () => {
		const damaged = tiff().subarray(0, 40);
		expect(await preview(bytes("broken.tif", damaged))).toMatchObject({ kind: "none", reason: unshownReason("broken.tif") });
		expect(await preview(bytes("empty.psd", new Uint8Array(0)))).toMatchObject({ kind: "none" });
		expect(await preview(bytes("none.nef", new Uint8Array(300)))).toMatchObject({ kind: "none" });
	});

	it("gives an agent and a copy the decoded picture", async () => {
		// Looked at by id, so these go through a stored project file in the app; here the bytes path is refused as it always is.
		await expect(fileForView(bytes("scan.tif", tiff()), db)).rejects.toThrow("looked at by its id");
		const copy = await pictureOf(bytes("scan.tif", tiff()), db);
		expect(copy.name).toBe("scan.tif");
		expect(copy.bytes.subarray(1, 4).toString("latin1")).toBe("PNG");
		await expect(pictureOf(bytes("broken.tif", new Uint8Array(30)), db)).rejects.toThrow("not a picture Juno can copy");
	});
});
