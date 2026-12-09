import { describe, expect, it } from "vitest";
import { jpegHead, packBits } from "./picture-fixtures";
import { jpegInfo } from "./raw-preview";
import { decodePsd, psdThumbnail } from "./psd-read";

interface PsdOptions {
	width: number;
	height: number;
	channels: number;
	depth?: number;
	mode?: number;
	/** One plane per channel, row after row. */
	planes: Uint8Array[];
	rle?: boolean;
	resources?: Uint8Array;
}

function u32(value: number): number[] {
	return [(value >>> 24) & 0xff, (value >>> 16) & 0xff, (value >>> 8) & 0xff, value & 0xff];
}

function buildPsd(o: PsdOptions): Uint8Array {
	const depth = o.depth ?? 8;
	const head = [0x38, 0x42, 0x50, 0x53, 0, 1, 0, 0, 0, 0, 0, 0, 0, o.channels, ...u32(o.height), ...u32(o.width), 0, depth, 0, o.mode ?? 3];
	const resources = o.resources ?? new Uint8Array(0);
	const body: number[] = [...u32(0), ...u32(resources.length), ...resources, ...u32(0)];
	if (!o.rle) {
		body.push(0, 0);
		for (const plane of o.planes) body.push(...plane);
	} else {
		body.push(0, 1);
		const rowBytes = (o.width * depth) / 8;
		const rows: Uint8Array[] = [];
		for (const plane of o.planes) for (let y = 0; y < o.height; y += 1) rows.push(packBits(plane.subarray(y * rowBytes, (y + 1) * rowBytes)));
		for (const row of rows) body.push((row.length >> 8) & 0xff, row.length & 0xff);
		for (const row of rows) body.push(...row);
	}
	return new Uint8Array([...head, ...body]);
}

const red = new Uint8Array([255, 0, 10, 20, 30, 40]);
const green = new Uint8Array([0, 255, 11, 21, 31, 41]);
const blue = new Uint8Array([0, 0, 12, 22, 32, 42]);

describe("decodePsd", () => {
	for (const rle of [false, true]) {
		it(`reads an 8-bit RGB composite stored ${rle ? "as RLE" : "raw"}`, () => {
			const psd = buildPsd({ width: 3, height: 2, channels: 3, planes: [red, green, blue], rle });
			const decoded = decodePsd(psd)!;
			expect([decoded.width, decoded.height]).toEqual([3, 2]);
			expect([...decoded.rgba.subarray(0, 8)]).toEqual([255, 0, 0, 255, 0, 255, 0, 255]);
			expect([...decoded.rgba.subarray(20, 24)]).toEqual([40, 41, 42, 255]);
		});
	}

	it("skips an alpha channel and reads greyscale and 16-bit", () => {
		const alpha = new Uint8Array(6).fill(7);
		const withAlpha = decodePsd(buildPsd({ width: 3, height: 2, channels: 4, planes: [red, green, blue, alpha], rle: true }))!;
		expect(withAlpha.rgba[3]).toBe(255);
		expect(withAlpha.rgba[4]).toBe(0);
		const grey = decodePsd(buildPsd({ width: 3, height: 2, channels: 1, mode: 1, planes: [red] }))!;
		expect([...grey.rgba.subarray(0, 4)]).toEqual([255, 255, 255, 255]);
		const wide = (plane: Uint8Array) => Uint8Array.from([...plane].flatMap((value) => [value, 0x80]));
		const sixteen = decodePsd(buildPsd({ width: 3, height: 2, channels: 3, depth: 16, planes: [wide(red), wide(green), wide(blue)], rle: true }))!;
		expect([...sixteen.rgba.subarray(20, 24)]).toEqual([40, 41, 42, 255]);
	});

	it("answers null for CMYK, a PSB and a truncated file", () => {
		expect(decodePsd(buildPsd({ width: 3, height: 2, channels: 4, mode: 4, planes: [red, green, blue, red] }))).toBeNull();
		const psb = buildPsd({ width: 3, height: 2, channels: 3, planes: [red, green, blue] });
		psb[5] = 2;
		expect(decodePsd(psb)).toBeNull();
		const psd = buildPsd({ width: 3, height: 2, channels: 3, planes: [red, green, blue] });
		expect(decodePsd(psd.subarray(0, psd.length - 4))).toBeNull();
		expect(decodePsd(new Uint8Array(10))).toBeNull();
	});

	it("refuses a size past the pixel limit", () => {
		const psd = buildPsd({ width: 3, height: 2, channels: 3, planes: [red, green, blue] });
		new DataView(psd.buffer).setUint32(18, 400_000, false);
		expect(decodePsd(psd)).toBeNull();
	});
});

describe("psdThumbnail", () => {
	it("finds the JPEG in resource 1036, after a named resource that needs padding", () => {
		const jpeg = jpegHead(160, 120);
		const other = [0x38, 0x42, 0x49, 0x4d, 0x03, 0xed, 2, 0x61, 0x62, 0, ...u32(3), 1, 2, 3, 0];
		const thumb = [0x38, 0x42, 0x49, 0x4d, 0x04, 0x0c, 0, 0, ...u32(28 + jpeg.length), ...new Array<number>(28).fill(0), ...jpeg];
		const resources = new Uint8Array([...other, ...thumb]);
		const psd = buildPsd({ width: 3, height: 2, channels: 4, mode: 4, planes: [red, green, blue, red], resources });
		expect(decodePsd(psd)).toBeNull();
		expect(jpegInfo(psdThumbnail(psd)!)).toEqual({ width: 160, height: 120 });
	});

	it("answers null when there is none", () => {
		expect(psdThumbnail(buildPsd({ width: 3, height: 2, channels: 3, planes: [red, green, blue] }))).toBeNull();
	});
});
