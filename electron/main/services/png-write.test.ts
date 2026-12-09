import { inflateSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import { encodePng, withinLimits } from "./png-write";

describe("encodePng", () => {
	it("writes a PNG whose rows inflate to the pixels given", () => {
		const rgba = new Uint8Array([255, 0, 0, 255, 0, 255, 0, 128]);
		const png = encodePng(2, 1, rgba);
		expect([...png.subarray(0, 8)]).toEqual([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
		expect(png.readUInt32BE(16)).toBe(2);
		expect(png.readUInt32BE(20)).toBe(1);
		const length = png.readUInt32BE(33);
		expect(png.toString("latin1", 37, 41)).toBe("IDAT");
		const raw = inflateSync(png.subarray(41, 41 + length));
		expect([...raw]).toEqual([0, 255, 0, 0, 255, 0, 255, 0, 128]);
		expect(png.toString("latin1", png.length - 8, png.length - 4)).toBe("IEND");
	});

	it("ends with the known CRC of an empty IEND chunk", () => {
		const png = encodePng(1, 1, new Uint8Array(4));
		expect(png.readUInt32BE(png.length - 4)).toBe(0xae426082);
	});

	it("refuses a size past the limits or a wrong buffer", () => {
		expect(withinLimits(10_001, 10_000)).toBe(false);
		expect(withinLimits(10_000, 10_000)).toBe(true);
		expect(() => encodePng(2, 2, new Uint8Array(4))).toThrow();
	});
});
