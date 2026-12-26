/**
 * HEIC photos, decoded by the real libheif: the primary image, turned as the
 * file says, and null or a sentence for anything that cannot be drawn.
 */
import { inflateSync } from "node:zlib";
import libheif from "libheif-js/wasm-bundle";
import { afterEach, describe, expect, it, vi } from "vitest";
import { sourceWorker } from "../workers/file-worker-fixtures";
import { decodePicture, pictureFormatOf } from "./picture-decode";
import { familyOf } from "./file-kind";
import { configureFileReader, readInWorker } from "./file-reader";
import { buildHeic } from "./picture-fixtures";

/** The width, height and one pixel of a PNG the writer made: one IDAT chunk of unfiltered rows. */
function readPng(bytes: Uint8Array) {
	const png = Buffer.from(bytes);
	const width = png.readUInt32BE(16);
	const height = png.readUInt32BE(20);
	const rows = inflateSync(png.subarray(41, 41 + png.readUInt32BE(33)));
	const pixel = (x: number, y: number) => [...rows.subarray(y * (width * 4 + 1) + 1 + x * 4).subarray(0, 4)];
	return { width, height, pixel };
}

async function drawn(bytes: Uint8Array) {
	const picture = await decodePicture("heic", bytes);
	expect(picture?.mime).toBe("image/png");
	return readPng(picture!.bytes);
}

function expectColour(pixel: number[], colour: "red" | "blue") {
	const [r, g, b, a] = pixel as [number, number, number, number];
	expect(a).toBe(255);
	expect(g).toBeLessThan(60);
	expect(colour === "red" ? r : b).toBeGreaterThan(200);
	expect(colour === "red" ? b : r).toBeLessThan(60);
}

afterEach(() => configureFileReader({ source: sourceWorker() }));

describe("HEIC photos", () => {
	it("knows them by name", () => {
		for (const name of ["a.heic", "a.HEIF"]) {
			expect(pictureFormatOf(name)).toBe("heic");
			expect(familyOf(name)).toBe("picture");
		}
	});

	it("decodes the picture to the pixels it holds", async () => {
		const picture = await drawn(buildHeic());
		expect([picture.width, picture.height]).toEqual([64, 48]);
		expectColour(picture.pixel(8, 24), "red");
		expectColour(picture.pixel(56, 24), "blue");
	});

	it("turns the picture as the file says", async () => {
		const picture = await drawn(buildHeic([{ turns: 1 }]));
		expect([picture.width, picture.height]).toEqual([48, 64]);
		// A quarter turn anticlockwise puts the right half on top.
		expectColour(picture.pixel(24, 8), "blue");
		expectColour(picture.pixel(24, 56), "red");
	});

	it("reads the primary image, not the first one listed", async () => {
		const picture = await drawn(buildHeic([{}, { turns: 1 }], 1));
		expect([picture.width, picture.height]).toEqual([48, 64]);
	});

	it("refuses a picture past the pixel limits before decoding it", async () => {
		const huge = buildHeic([{ width: 20_000, height: 20_000 }]);
		const [image] = new libheif.HeifDecoder().decode(huge);
		expect(image!.get_width()).toBe(20_000);
		const display = vi.spyOn(Object.getPrototypeOf(image) as { display: () => void }, "display");
		expect(await decodePicture("heic", huge)).toBeNull();
		expect(display).not.toHaveBeenCalled();
		// The same spy does see a picture that is decoded.
		await decodePicture("heic", buildHeic());
		expect(display).toHaveBeenCalled();
		display.mockRestore();
		image!.free();
	});

	it("answers null for an empty, foreign, cut off or damaged file", async () => {
		const whole = buildHeic();
		const damaged = whole.slice();
		damaged.fill(0xff, damaged.length - 30);
		expect(await decodePicture("heic", new Uint8Array(0))).toBeNull();
		expect(await decodePicture("heic", new Uint8Array(Buffer.from("this is not a photo at all")))).toBeNull();
		expect(await decodePicture("heic", whole.slice(0, 40))).toBeNull();
		expect(await decodePicture("heic", whole.slice(0, whole.length - 20))).toBeNull();
		expect(await decodePicture("heic", damaged)).toBeNull();
	});

	it("is decoded in the file worker", { timeout: 60_000 }, async () => {
		const picture = await readInWorker({ kind: "picture", format: "heic" }, buildHeic());
		expect(picture?.mime).toBe("image/png");
	});
});
