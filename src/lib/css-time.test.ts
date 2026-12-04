import { describe, expect, it } from "vitest";
import { cssTimeMs } from "./css-time";

describe("cssTimeMs", () => {
	it("reads milliseconds as they are", () => {
		expect(cssTimeMs("360ms", 1)).toBe(360);
		expect(cssTimeMs(" 120ms ", 1)).toBe(120);
	});

	it("reads seconds, which is what a build turns a token into", () => {
		expect(cssTimeMs(".36s", 1)).toBeCloseTo(360);
		expect(cssTimeMs("0.36s", 1)).toBeCloseTo(360);
		expect(cssTimeMs("1s", 1)).toBe(1000);
		expect(cssTimeMs("0.4S", 1)).toBeCloseTo(400);
	});

	it("falls back on anything that is not a time", () => {
		expect(cssTimeMs("", 360)).toBe(360);
		expect(cssTimeMs("360", 360)).toBe(360);
		expect(cssTimeMs("var(--duration-slow)", 360)).toBe(360);
		expect(cssTimeMs("-2s", 360)).toBe(360);
		expect(cssTimeMs("fast", 360)).toBe(360);
	});
});
