import { describe, expect, it } from "vitest";
import { buildTiff, lzwEncode, packBits } from "./picture-fixtures";
import { decodeTiff, unpackBits, unpackLzw } from "./tiff-read";

/** A 5 by 3 picture whose pixels differ, so a row or channel mixed up shows. */
function rgbPixels(width: number, height: number, samples = 3): Uint8Array {
	const out = new Uint8Array(width * height * samples);
	for (let i = 0; i < out.length; i += 1) out[i] = (i * 37 + (i >> 2) * 11) & 0xff;
	return out;
}

describe("the decompressors", () => {
	it("round-trips PackBits, with runs and literals", () => {
		const data = new Uint8Array([1, 1, 1, 1, 1, 2, 3, 4, 5, 5, 5, 9]);
		expect([...unpackBits(packBits(data), data.length)]).toEqual([...data]);
	});

	it("round-trips LZW across a table that fills and is cleared", () => {
		const data = new Uint8Array(20_000);
		for (let i = 0; i < data.length; i += 1) data[i] = (i * 7 + (i >> 5)) & 0xff;
		expect([...unpackLzw(lzwEncode(data), data.length)]).toEqual([...data]);
	});

	it("stops at the size asked for, whatever the input says", () => {
		const bomb = packBits(new Uint8Array(100_000));
		expect(unpackBits(bomb, 10)).toHaveLength(10);
		expect(unpackLzw(lzwEncode(new Uint8Array(5000)), 10)).toHaveLength(10);
	});
});

describe("decodeTiff", () => {
	const width = 5;
	const height = 3;

	for (const compression of [1, 5, 8, 32773] as const) {
		it(`reads RGB stored with compression ${compression}`, () => {
			const pixels = rgbPixels(width, height);
			const tiff = buildTiff({ width, height, photometric: 2, samples: 3, pixels, compression, rowsPerStrip: 2 });
			const decoded = decodeTiff(tiff)!;
			expect(decoded.width).toBe(5);
			expect(decoded.height).toBe(3);
			for (let p = 0; p < width * height; p += 1) {
				expect([...decoded.rgba.subarray(p * 4, p * 4 + 4)]).toEqual([pixels[p * 3], pixels[p * 3 + 1], pixels[p * 3 + 2], 255]);
			}
		});
	}

	it("reads big-endian files, the horizontal predictor and an alpha sample", () => {
		const pixels = rgbPixels(width, height, 4);
		const tiff = buildTiff({ width, height, photometric: 2, samples: 4, pixels, compression: 5, predictor: 2, little: false, extra: [[338, 3, [2]]] });
		const decoded = decodeTiff(tiff)!;
		expect([...decoded.rgba.subarray(0, 4)]).toEqual([...pixels.subarray(0, 4)]);
		expect([...decoded.rgba.subarray(7 * 4, 7 * 4 + 4)]).toEqual([...pixels.subarray(7 * 4, 7 * 4 + 4)]);
	});

	it("reads greyscale in both polarities and a palette", () => {
		const grey = new Uint8Array([0, 100, 255, 7, 8, 9]);
		const dark = decodeTiff(buildTiff({ width: 3, height: 2, photometric: 1, samples: 1, pixels: grey }))!;
		expect([...dark.rgba.subarray(4, 8)]).toEqual([100, 100, 100, 255]);
		const light = decodeTiff(buildTiff({ width: 3, height: 2, photometric: 0, samples: 1, pixels: grey }))!;
		expect([...light.rgba.subarray(4, 8)]).toEqual([155, 155, 155, 255]);
		const palette = new Array<number>(768).fill(0);
		palette[1] = 0xff00;
		palette[256 + 1] = 0x8000;
		palette[512 + 1] = 0x0100;
		const indexed = decodeTiff(buildTiff({ width: 2, height: 1, photometric: 3, samples: 1, pixels: new Uint8Array([1, 0]), palette }))!;
		expect([...indexed.rgba]).toEqual([255, 128, 1, 255, 0, 0, 0, 255]);
	});

	it("answers null for what it does not read", () => {
		const pixels = rgbPixels(width, height);
		const base = { width, height, photometric: 2, samples: 3, pixels };
		// Tiled, JPEG compression, CMYK and not-a-TIFF.
		expect(decodeTiff(buildTiff({ ...base, extra: [[322, 4, [16]]] }))).toBeNull();
		expect(decodeTiff(buildTiff({ ...base, compression: 1, extra: [[259, 3, [7]]] }))).toBeNull();
		expect(decodeTiff(buildTiff({ ...base, photometric: 5 }))).toBeNull();
		expect(decodeTiff(new Uint8Array(64))).toBeNull();
	});

	it("refuses a picture past the pixel limit before allocating it", () => {
		const tiff = buildTiff({ width: 5, height: 3, photometric: 2, samples: 3, pixels: rgbPixels(5, 3) });
		const view = new DataView(tiff.buffer);
		// Patch the width entry (the first one, tag 256) to a size no limit allows.
		view.setUint32(10 + 8, 200_000, true);
		expect(decodeTiff(tiff)).toBeNull();
	});

	it("answers null for strips that run past the file and for a truncated file", () => {
		const pixels = rgbPixels(width, height);
		const lying = buildTiff({ width, height, photometric: 2, samples: 3, pixels, strips: [{ offset: 100, length: 4_000_000 }] });
		expect(decodeTiff(lying)).toBeNull();
		const tiff = buildTiff({ width, height, photometric: 2, samples: 3, pixels, compression: 8 });
		expect(decodeTiff(tiff.subarray(0, tiff.length - 6))).toBeNull();
		expect(decodeTiff(tiff.subarray(0, 20))).toBeNull();
	});

	it("does not hang or throw on garbage after a valid header", () => {
		const bytes = new Uint8Array(4096);
		bytes.set([0x49, 0x49, 42, 0, 8, 0, 0, 0]);
		for (let i = 8; i < bytes.length; i += 1) bytes[i] = (i * 131) & 0xff;
		expect(() => decodeTiff(bytes)).not.toThrow();
	});
});
