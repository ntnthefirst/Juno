import { describe, expect, it } from "vitest";
import { decodeLzma, decodeLzma2, LzmaError } from "./lzma-decode";

// The streams below were written once with a standard LZMA encoder and are
// kept as bytes, so the decoder is checked against output it did not make.
const SAMPLE = Buffer.from(
	"Juno lists what is inside an archive. ".repeat(30) +
		Array.from({ length: 400 }, (_, i) => String.fromCharCode(97 + ((i * 7) % 26))).join("") +
		"end of the sample. ".repeat(20),
);

// lc 3, lp 0, pb 2.
const LZMA = Buffer.from(
	"00251d49c71e06305f108e914f71aec5e9f0ec4b6726727d886eedbde94ea8164cfc646d334ef6e0b50c160c4bf1d94b4664161c72307b8fb514bade9c7bb4a3e65f519aedf795147eac43f3b9d206b8f7ca6eba6bbae6037c10cfebbfc25ee3e6ce80ffc66f3000",
	"hex",
);

// lc 1, lp 2, pb 0, in one LZMA2 chunk that sets the properties.
const LZMA2 = Buffer.from(
	"e0077f00661300251e35159e24ecf4d535559173568e07aa64afa9306edf68a94f39f14e2051aac89d87d4874423b5fd1680e9113a2d7aec01fca4fbd7eeff5ada1c39da4c7b7ba849fe5a8e4aaffe060978ed279af4a7f3bab0dc40e94f1b62420c2c46b018190a129a86c00000",
	"hex",
);

describe("lzma", () => {
	it("decodes an LZMA stream to the bytes that were compressed", () => {
		const out = decodeLzma(Uint8Array.from([0x5d, 0, 0, 1, 0]), LZMA, SAMPLE.length);
		expect(Buffer.from(out).equals(SAMPLE)).toBe(true);
	});

	it("decodes an LZMA2 stream with its own properties", () => {
		const out = decodeLzma2(LZMA2, SAMPLE.length);
		expect(Buffer.from(out).equals(SAMPLE)).toBe(true);
	});

	it("copies stored LZMA2 chunks", () => {
		const stored = Uint8Array.from([0x01, 0x00, 0x02, 1, 2, 3, 0x02, 0x00, 0x01, 4, 5, 0x00]);
		expect(Array.from(decodeLzma2(stored, 5))).toEqual([1, 2, 3, 4, 5]);
	});

	it("throws on a stream that is cut short", () => {
		expect(() => decodeLzma(Uint8Array.from([0x5d, 0, 0, 1, 0]), LZMA.subarray(0, 40), SAMPLE.length)).toThrow(LzmaError);
		expect(() => decodeLzma2(LZMA2.subarray(0, 40), SAMPLE.length)).toThrow(LzmaError);
	});

	it("throws on noise instead of running on", () => {
		const noise = Uint8Array.from({ length: 200 }, (_, i) => (i * 131 + 17) & 0xff);
		noise[0] = 0;
		expect(() => decodeLzma(Uint8Array.from([0x5d, 0, 0, 1, 0]), noise, 5000)).toThrow(LzmaError);
	});

	it("throws on properties it cannot use", () => {
		expect(() => decodeLzma(Uint8Array.from([0xff, 0, 0, 1, 0]), LZMA, 10)).toThrow(LzmaError);
		expect(() => decodeLzma(Uint8Array.from([0x5d]), LZMA, 10)).toThrow(LzmaError);
	});
});
