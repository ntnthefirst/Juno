import { describe, expect, it } from "vitest";
import { luminance, parseHex } from "./theme-colour";

describe("a token's colour", () => {
	it("is read from both ways of writing it", () => {
		expect(parseHex(" #ff0080 ")).toEqual([1, 0, 128 / 255]);
		expect(parseHex("#fff")).toEqual([1, 1, 1]);
		expect(parseHex("rgb(1 2 3)")).toBeNull();
		expect(parseHex("")).toBeNull();
	});

	it("is told light from dark", () => {
		expect(luminance([1, 1, 1])).toBeCloseTo(1);
		expect(luminance([0, 1, 0])).toBeGreaterThan(luminance([0, 0, 1]));
	});
});
